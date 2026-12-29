export type ScopeKind = "waveform" | "parade" | "vectorscope" | "histogram";

/** The picture is measured at this width. Pixels are picked, not averaged, to keep their colors. */
const SAMPLE_WIDTH = 384;

/** Scopes stay dark in both themes, because a bright surround changes how a picture is judged. */
const BACKGROUND = "#101012";
const LINE = "#ffffff2e";
const STRONG = "#ffffff66";
const TEXT = "#d4d4d8";

type Rgb = readonly [number, number, number];
const CHANNELS: Rgb[] = [
  [255, 84, 84],
  [72, 224, 110],
  [96, 148, 255],
];
const CHANNEL_TEXT = ["#ff9a9a", "#7be89a", "#a3c2ff"];
const NEUTRAL: Rgb = [214, 232, 220];

let sampler: CanvasRenderingContext2D | null = null;

function measure(picture: HTMLCanvasElement): ImageData | null {
  if (!picture.width || !picture.height) return null;
  sampler ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!sampler) return null;
  const width = Math.min(SAMPLE_WIDTH, picture.width);
  const height = Math.max(1, Math.round((picture.height / picture.width) * width));
  if (sampler.canvas.width !== width || sampler.canvas.height !== height) {
    sampler.canvas.width = width;
    sampler.canvas.height = height;
  }
  sampler.imageSmoothingEnabled = false;
  sampler.drawImage(picture, 0, 0, width, height);
  return sampler.getImageData(0, 0, width, height);
}

const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

let stamp: CanvasRenderingContext2D | null = null;

/**
 * Counts hits per point and turns them into light, so that crowded points glow brighter. It holds
 * no more points than were measured, and is enlarged when drawn, so that there are no gaps.
 */
class Plot {
  private readonly hits: Float32Array;
  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.hits = new Float32Array(width * height);
  }
  add(x: number, y: number) {
    const px = Math.floor(x);
    const py = Math.floor(y);
    if (px >= 0 && py >= 0 && px < this.width && py < this.height)
      this.hits[py * this.width + px]++;
  }
  /** `strength` is how much one hit counts. */
  draw(
    ctx: CanvasRenderingContext2D,
    [x, y, w, h]: [number, number, number, number],
    [r, g, b]: Rgb,
    strength: number,
  ) {
    stamp ??= document.createElement("canvas").getContext("2d");
    if (!stamp) return;
    stamp.canvas.width = this.width;
    stamp.canvas.height = this.height;
    const image = stamp.createImageData(this.width, this.height);
    this.hits.forEach((n, i) => {
      if (n) image.data.set([r, g, b, 255 * (1 - Math.exp(-n * strength))], i * 4);
    });
    stamp.putImageData(image, 0, 0);
    ctx.drawImage(stamp.canvas, x, y, w, h);
  }
}

/** Measures the colors of a picture and draws them. */
export function drawScope(kind: ScopeKind, picture: HTMLCanvasElement, to: HTMLCanvasElement) {
  const ctx = to.getContext("2d");
  const { width, height } = to;
  if (!ctx || width < 40 || height < 40) return;
  ctx.fillStyle = BACKGROUND;
  ctx.fillRect(0, 0, width, height);
  const image = measure(picture);
  if (!image) return;
  // Canvas px per CSS px, so that labels stay the same size on sharp screens.
  const px = to.clientWidth ? width / to.clientWidth : 1;
  ctx.font = `${10 * px}px "Atkinson Hyperlegible Mono Variable", ui-monospace, monospace`;
  ctx.lineWidth = Math.max(1, Math.round(px));
  ctx.textBaseline = "middle";
  if (kind === "vectorscope") vectorscope(ctx, image, px);
  else if (kind === "histogram") histogram(ctx, image, px);
  else waveform(ctx, image, px, kind === "parade");
}

function line(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number) {
  // Half a pixel in, so that the line fills one row instead of two.
  const o = (ctx.lineWidth % 2) / 2;
  ctx.beginPath();
  ctx.moveTo(Math.round(x1) + o, Math.round(y1) + o);
  ctx.lineTo(Math.round(x2) + o, Math.round(y2) + o);
  ctx.stroke();
}

function waveform(ctx: CanvasRenderingContext2D, image: ImageData, px: number, parade: boolean) {
  const { width, height } = ctx.canvas;
  const left = Math.round(28 * px);
  const top = Math.round((parade ? 20 : 9) * px);
  const w = width - left - Math.round(8 * px);
  const h = height - top - Math.round(9 * px);
  if (w < 9 || h < 9) return;

  const gap = parade ? Math.round(6 * px) : 0;
  const parts = parade ? 3 : 1;
  const each = Math.floor((w - gap * (parts - 1)) / parts);
  const { data, width: iw, height: ih } = image;
  const across = Math.min(each, iw);
  const down = Math.min(h, 256);
  const plots = Array.from({ length: parts }, () => new Plot(across, down));
  for (let y = 0, i = 0; y < ih; y++)
    for (let x = 0; x < iw; x++, i += 4) {
      const at = ((x + 0.5) / iw) * across;
      for (let p = 0; p < parts; p++) {
        const v = parade ? data[i + p] : luma(data[i], data[i + 1], data[i + 2]);
        plots[p].add(at, (1 - v / 255) * (down - 1) + 0.5);
      }
    }
  // The same picture looks equally bright in a scope of any size.
  const strength = (across * down) / (iw * ih) / 6;
  plots.forEach((p, i) => {
    const color = parade ? CHANNELS[i] : NEUTRAL;
    p.draw(ctx, [left + i * (each + gap), top, each, h], color, Math.max(0.12, strength));
  });

  ctx.textAlign = "right";
  // Labels need room, so a low scope shows fewer.
  const step = h > 110 * px ? 25 : 50;
  for (let v = 0; v <= 100; v += step) {
    const y = top + (1 - v / 100) * (h - 1);
    ctx.strokeStyle = v === 0 || v === 100 ? STRONG : LINE;
    line(ctx, left, y, left + w, y);
    ctx.fillStyle = TEXT;
    ctx.fillText(String(v), left - 5 * px, y);
  }
  if (!parade) return;
  ctx.textAlign = "center";
  ["Red", "Green", "Blue"].forEach((name, i) => {
    ctx.fillStyle = CHANNEL_TEXT[i];
    ctx.fillText(name, left + i * (each + gap) + each / 2, top / 2);
  });
}

function histogram(ctx: CanvasRenderingContext2D, image: ImageData, px: number) {
  const { width, height } = ctx.canvas;
  const left = Math.round(10 * px);
  const top = Math.round(8 * px);
  const w = width - left * 2;
  const h = height - top - Math.round(18 * px);
  if (w < 9 || h < 9) return;
  const counts = Array.from({ length: 4 }, () => new Float32Array(256));
  const { data } = image;
  for (let i = 0; i < data.length; i += 4) {
    for (let c = 0; c < 3; c++) counts[c][data[i + c]]++;
    counts[3][Math.round(luma(data[i], data[i + 1], data[i + 2]))]++;
  }
  // A large flat area, such as black bars, would flatten the rest, so the tallest few are cut off.
  const sorted = counts.flatMap((c) => [...c]).sort((a, b) => b - a);
  const most = Math.max(1, sorted[12] * 1.15);

  ctx.strokeStyle = LINE;
  for (let i = 0; i <= 4; i++) line(ctx, left + (w * i) / 4, top, left + (w * i) / 4, top + h);
  const trace = (list: Float32Array) => {
    ctx.beginPath();
    ctx.moveTo(left, top + h);
    list.forEach((n, i) => {
      ctx.lineTo(left + (i / 255) * w, top + h - Math.min(1, n / most) * h);
    });
    ctx.lineTo(left + w, top + h);
  };
  ctx.globalCompositeOperation = "lighter";
  counts.slice(0, 3).forEach((list, c) => {
    ctx.fillStyle = `rgb(${CHANNELS[c].join(" ")} / 0.55)`;
    trace(list);
    ctx.fill();
  });
  ctx.globalCompositeOperation = "source-over";
  ctx.strokeStyle = "#ffffffcc";
  trace(counts[3]);
  ctx.stroke();
  ctx.strokeStyle = STRONG;
  line(ctx, left, top + h, left + w, top + h);
  ctx.fillStyle = TEXT;
  for (let v = 0; v <= 100; v += 25) {
    ctx.textAlign = v === 0 ? "left" : v === 100 ? "right" : "center";
    ctx.fillText(String(v), left + (w * v) / 100, top + h + 10 * px);
  }
}

/** Blue and red color difference of BT.709, from -0.5 to 0.5. */
function difference([r, g, b]: Rgb): [number, number] {
  const y = luma(r, g, b);
  return [(b - y) / 1.8556 / 255, (r - y) / 1.5748 / 255];
}

const TARGETS: [string, Rgb][] = [
  ["R", [191, 0, 0]],
  ["Mg", [191, 0, 191]],
  ["B", [0, 0, 191]],
  ["Cy", [0, 191, 191]],
  ["G", [0, 191, 0]],
  ["Yl", [191, 191, 0]],
];

function vectorscope(ctx: CanvasRenderingContext2D, image: ImageData, px: number) {
  const { width, height } = ctx.canvas;
  const size = Math.floor(Math.min(width, height) - 8 * px);
  if (size < 20) return;
  const left = Math.floor((width - size) / 2);
  const top = Math.floor((height - size) / 2);
  const middle = size / 2;
  // The strongest color a screen can show reaches 0.51 from the middle.
  const unit = middle / 0.54;
  const spot = (c: Rgb): [number, number] => {
    const [b, r] = difference(c);
    return [middle + b * unit, middle - r * unit];
  };

  const points = Math.min(size, 220);
  const plot = new Plot(points, points);
  const { data } = image;
  for (let i = 0; i < data.length; i += 4) {
    const [x, y] = spot([data[i], data[i + 1], data[i + 2]]);
    plot.add((x / size) * points, (y / size) * points);
  }
  plot.draw(ctx, [left, top, size, size], NEUTRAL, 0.25);

  ctx.save();
  ctx.translate(left, top);
  ctx.strokeStyle = LINE;
  for (const r of [1, 0.5]) {
    ctx.beginPath();
    ctx.arc(middle, middle, (middle - 1) * r, 0, Math.PI * 2);
    ctx.stroke();
  }
  line(ctx, middle, 0, middle, size);
  line(ctx, 0, middle, size, middle);

  // Skin of every shade falls close to one hue, 123 degrees around from blue.
  const skin = (123 * Math.PI) / 180;
  ctx.strokeStyle = "#ffc08a";
  ctx.beginPath();
  ctx.moveTo(middle, middle);
  ctx.lineTo(middle + Math.cos(skin) * middle, middle - Math.sin(skin) * middle);
  ctx.stroke();
  ctx.fillStyle = "#ffc08a";
  ctx.textAlign = "right";
  ctx.fillText(
    "Skin",
    middle + Math.cos(skin) * middle * 0.76 - 6 * px,
    middle - Math.sin(skin) * middle * 0.76,
  );

  ctx.textAlign = "center";
  const half = 4 * px;
  for (const [name, color] of TARGETS) {
    const [x, y] = spot(color);
    ctx.strokeStyle = `rgb(${color.map((v) => Math.min(255, v + 64)).join(" ")})`;
    ctx.strokeRect(x - half, y - half, half * 2, half * 2);
    const away = 13 * px;
    const d = Math.hypot(x - middle, y - middle);
    ctx.fillStyle = TEXT;
    ctx.fillText(name, x + ((x - middle) / d) * away, y + ((y - middle) / d) * away);
  }
  ctx.restore();
}
