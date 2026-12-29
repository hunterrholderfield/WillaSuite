/**
 * A small expression language for driving properties.
 *
 * Project files can come from anyone, and this app can touch the file system, so expressions
 * are parsed and interpreted here. They are never handed to `eval` or `Function`.
 */

export interface ExprEnv {
  /** Value of the component being computed, before the expression runs. */
  value: number;
  /** 0 for x or a plain number, 1 for y. */
  axis: number;
  /** Local time in seconds. */
  t: number;
  frame: number;
  fps: number;
  /** Stable per property, so that two properties wiggle differently. */
  seed: number;
  /** The keyframed value of this component at another local frame. */
  sample(frame: number): number;
  /** First and last key frames, or null without at least two keys. */
  keyRange: [number, number] | null;
  /** Reads another layer's property. */
  link(layer: string, prop: string, axis: number): number;
}

type Node = (env: ExprEnv) => number | string;

const num = (v: number | string): number => {
  const n = typeof v === "number" ? v : Number(v);
  if (Number.isNaN(n)) throw new Error(`"${v}" is not a number`);
  return n;
};

export function hash(n: number): number {
  let h = Math.imul(Math.floor(n) ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Smooth 1D value noise in the range -1..1. */
export function noise(x: number, seed: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * f * (f * (f * 6 - 15) + 10);
  const s = Math.floor(seed) * 7919;
  return (hash(i + s) * (1 - u) + hash(i + 1 + s) * u) * 2 - 1;
}

const mod = (a: number, b: number) => (b === 0 ? 0 : ((a % b) + b) % b);

type Fn = { min: number; max: number; run: (env: ExprEnv, a: (number | string)[]) => number };
const math = (min: number, max: number, f: (...a: number[]) => number): Fn => ({
  min,
  max,
  run: (_e, a) => f(...a.map(num)),
});

const FUNCTIONS: Record<string, Fn> = {
  sin: math(1, 1, Math.sin),
  cos: math(1, 1, Math.cos),
  tan: math(1, 1, Math.tan),
  abs: math(1, 1, Math.abs),
  floor: math(1, 1, Math.floor),
  ceil: math(1, 1, Math.ceil),
  round: math(1, 1, Math.round),
  sqrt: math(1, 1, Math.sqrt),
  exp: math(1, 1, Math.exp),
  sign: math(1, 1, Math.sign),
  pow: math(2, 2, Math.pow),
  min: math(1, 16, Math.min),
  max: math(1, 16, Math.max),
  clamp: math(3, 3, (x, a, b) => Math.min(b, Math.max(a, x))),
  mix: math(3, 3, (a, b, x) => a + (b - a) * x),
  smooth: math(3, 3, (a, b, x) => {
    const u = a === b ? (x < a ? 0 : 1) : Math.min(1, Math.max(0, (x - a) / (b - a)));
    return u * u * (3 - 2 * u);
  }),
  wiggle: {
    min: 2,
    max: 3,
    run: (e, a) =>
      e.value +
      noise(e.t * num(a[0]), e.seed + e.axis * 31 + (a.length > 2 ? num(a[2]) : 0)) * num(a[1]),
  },
  random: {
    min: 0,
    max: 1,
    run: (e, a) => hash(e.seed + e.axis * 31 + (a.length ? num(a[0]) : 0)),
  },
  loop: {
    min: 0,
    max: 0,
    run: (e) => {
      if (!e.keyRange) return e.value;
      const [a, b] = e.keyRange;
      return e.frame < a ? e.value : e.sample(a + mod(e.frame - a, b - a));
    },
  },
  pingpong: {
    min: 0,
    max: 0,
    run: (e) => {
      if (!e.keyRange) return e.value;
      const [a, b] = e.keyRange;
      if (e.frame < a) return e.value;
      const m = mod(e.frame - a, (b - a) * 2);
      return e.sample(a + (m > b - a ? (b - a) * 2 - m : m));
    },
  },
  link: {
    min: 2,
    max: 3,
    run: (e, a) => e.link(String(a[0]), String(a[1]), a.length > 2 ? num(a[2]) : e.axis),
  },
};

const VARIABLES: Record<string, (e: ExprEnv) => number> = {
  value: (e) => e.value,
  axis: (e) => e.axis,
  t: (e) => e.t,
  time: (e) => e.t,
  frame: (e) => e.frame,
  fps: (e) => e.fps,
  pi: () => Math.PI,
};

export const EXPRESSION_NAMES = [...Object.keys(VARIABLES), ...Object.keys(FUNCTIONS)];

type Token = { kind: "num" | "str" | "id" | "op" | "end"; text: string };

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  const re =
    /\s*(?:(\d+\.?\d*(?:e[+-]?\d+)?|\.\d+)|"([^"]*)"|'([^']*)'|([A-Za-z_]\w*)|(<=|>=|==|!=|&&|\|\||[-+*/%^(),?:<>!]))/gy;
  let pos = 0;
  while (pos < src.length) {
    if (!src.slice(pos).trim()) break;
    re.lastIndex = pos;
    const m = re.exec(src);
    if (!m) throw new Error(`Unexpected "${src.slice(pos).trim()[0]}"`);
    pos = re.lastIndex;
    if (m[1] !== undefined) out.push({ kind: "num", text: m[1] });
    else if (m[2] !== undefined || m[3] !== undefined)
      out.push({ kind: "str", text: m[2] ?? m[3] });
    else if (m[4] !== undefined) out.push({ kind: "id", text: m[4] });
    else out.push({ kind: "op", text: m[5] });
  }
  out.push({ kind: "end", text: "the end" });
  return out;
}

const BINARY: Record<string, [number, (a: number, b: number) => number]> = {
  "||": [1, (a, b) => (a || b ? 1 : 0)],
  "&&": [2, (a, b) => (a && b ? 1 : 0)],
  "==": [3, (a, b) => (a === b ? 1 : 0)],
  "!=": [3, (a, b) => (a !== b ? 1 : 0)],
  "<": [4, (a, b) => (a < b ? 1 : 0)],
  ">": [4, (a, b) => (a > b ? 1 : 0)],
  "<=": [4, (a, b) => (a <= b ? 1 : 0)],
  ">=": [4, (a, b) => (a >= b ? 1 : 0)],
  "+": [5, (a, b) => a + b],
  "-": [5, (a, b) => a - b],
  "*": [6, (a, b) => a * b],
  "/": [6, (a, b) => (b === 0 ? 0 : a / b)],
  "%": [6, mod],
};

function parse(src: string): Node {
  const tokens = tokenize(src);
  let i = 0;
  let depth = 0;
  const isOp = (text: string) => tokens[i].kind === "op" && tokens[i].text === text;
  const expect = (text: string) => {
    if (!isOp(text)) throw new Error(`Expected "${text}" but found "${tokens[i].text}"`);
    i++;
  };

  function ternary(): Node {
    if (++depth > 100) throw new Error("Expression is nested too deeply");
    const cond = binary(1);
    let node = cond;
    if (isOp("?")) {
      i++;
      const yes = ternary();
      expect(":");
      const no = ternary();
      node = (e) => (num(cond(e)) ? yes(e) : no(e));
    }
    depth--;
    return node;
  }

  function binary(level: number): Node {
    let left = unary();
    for (;;) {
      const op = tokens[i].kind === "op" ? BINARY[tokens[i].text] : undefined;
      if (!op || op[0] < level) return left;
      i++;
      const a = left;
      const b = binary(op[0] + 1);
      left = (e) => op[1](num(a(e)), num(b(e)));
    }
  }

  function unary(): Node {
    let sign = 1;
    let not = false;
    let any = false;
    while (isOp("-") || isOp("+") || isOp("!")) {
      if (isOp("!")) {
        not = !not;
        any = true;
      } else if (isOp("-")) {
        sign = -sign;
        any = true;
      }
      i++;
    }
    const inner = power();
    if (!any) return inner;
    return (e) => {
      const v = num(inner(e));
      return sign * (not ? (v ? 0 : 1) : v);
    };
  }

  function power(): Node {
    const base = atom();
    if (!isOp("^")) return base;
    i++;
    const exp = unary();
    return (e) => num(base(e)) ** num(exp(e));
  }

  function atom(): Node {
    const tok = tokens[i++];
    if (tok.kind === "num") {
      const v = Number(tok.text);
      return () => v;
    }
    if (tok.kind === "str") return () => tok.text;
    if (tok.kind === "op" && tok.text === "(") {
      const inner = ternary();
      expect(")");
      return inner;
    }
    if (tok.kind === "id") {
      if (isOp("(")) {
        const fn = Object.hasOwn(FUNCTIONS, tok.text) ? FUNCTIONS[tok.text] : undefined;
        if (!fn) throw new Error(`Unknown function "${tok.text}"`);
        i++;
        const args: Node[] = [];
        if (!isOp(")")) {
          args.push(ternary());
          while (isOp(",")) {
            i++;
            args.push(ternary());
          }
        }
        expect(")");
        if (args.length < fn.min || args.length > fn.max)
          throw new Error(
            `${tok.text}() takes ${fn.min === fn.max ? fn.min : `${fn.min} to ${fn.max}`} value(s)`,
          );
        return (e) =>
          fn.run(
            e,
            args.map((a) => a(e)),
          );
      }
      const v = Object.hasOwn(VARIABLES, tok.text) ? VARIABLES[tok.text] : undefined;
      if (!v) throw new Error(`Unknown name "${tok.text}"`);
      return v;
    }
    throw new Error(`Unexpected "${tok.text}"`);
  }

  const root = ternary();
  if (tokens[i].kind !== "end") throw new Error(`Unexpected "${tokens[i].text}"`);
  return root;
}

const cache = new Map<string, Node | Error>();

function compile(src: string): Node | Error {
  let hit = cache.get(src);
  if (!hit) {
    try {
      hit = parse(src);
    } catch (e) {
      hit = e as Error;
    }
    if (cache.size > 500) cache.clear();
    cache.set(src, hit);
  }
  return hit;
}

/** Returns a message when the expression cannot be parsed, or null when it is fine. */
export function checkExpression(src: string): string | null {
  const c = compile(src);
  return c instanceof Error ? c.message : null;
}

/** Runs an expression. A broken expression or a non-finite result falls back to `env.value`. */
export function runExpression(src: string, env: ExprEnv): number {
  const c = compile(src);
  if (c instanceof Error) return env.value;
  try {
    const v = num(c(env));
    return Number.isFinite(v) ? v : env.value;
  } catch {
    return env.value;
  }
}
