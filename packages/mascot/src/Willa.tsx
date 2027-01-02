import { type ReactNode, type SVGProps, useId } from "react";
import { willaCss, willaVariantCss } from "./motion";
import { fur, type WillaVariant, type WillaVariantName, willaVariants } from "./variants";

export interface WillaProps extends Omit<SVGProps<SVGSVGElement>, "children" | "ref"> {
  /** Which app's Willa to draw. Defaults to the WillaSuite hub. */
  variant?: WillaVariantName;
  /** Width and height in px, or any CSS length. */
  size?: number | string;
  /** `true` loops, `"hover"` moves under the pointer or inside a hovered or focused `[data-willa-hover]`. */
  animated?: boolean | "hover";
  /** Accessible label. Without one the art is decorative and hidden from screen readers. */
  title?: string;
  /** Draw the app-colored badge behind Willa. Off by default, so the background is transparent. */
  badge?: boolean;
  /** `scene` shows Willa with the app's prop. `head` is a close-up for sizes below 64px. */
  crop?: "scene" | "head";
}

const BADGE = "M256 0C448 0 512 64 512 256S448 512 256 512 0 448 0 256 64 0 256 0Z";

export function Willa({
  variant = "willasuite",
  size = 256,
  animated = false,
  title,
  badge = false,
  crop = "scene",
  className,
  ...rest
}: WillaProps) {
  const id = `willa${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const v = willaVariants[variant];
  const motion = animated === "hover" ? "willa--hover" : animated && "willa--idle";

  return (
    // biome-ignore lint/a11y/noSvgWithoutTitle: labelled below when it has a title, decorative otherwise
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 512 512"
      width={size}
      height={size}
      className={["willa", motion, className].filter(Boolean).join(" ")}
      {...(title ? { role: "img", "aria-label": title } : { "aria-hidden": true })}
      {...rest}
    >
      {motion && <style>{willaCss + (willaVariantCss[variant] ?? "")}</style>}
      <clipPath id={id}>
        <path d={BADGE} />
      </clipPath>
      <g clipPath={`url(#${id})`}>
        {badge && (
          <>
            <path d={BADGE} fill={v.color} />
            <circle cx="256" cy="262" r="206" fill={v.glow} />
          </>
        )}
        {crop === "head" ? (
          <g transform="translate(-71 -26) scale(1.28)">
            <Body v={v} />
            <Head>{worn[variant]}</Head>
          </g>
        ) : (
          <Scene variant={variant} v={v} />
        )}
      </g>
    </svg>
  );
}

/** Things on Willa's head. They move with it and show in both crops. */
const worn: Partial<Record<WillaVariantName, ReactNode>> = {
  willasound: <Headphones />,
};

function Scene({ variant, v }: { variant: WillaVariantName; v: WillaVariant }) {
  const place =
    variant === "willaeffects" ||
    variant === "willapages" ||
    variant === "willapdf" ||
    variant === "willatoon" ||
    variant === "willaphoto"
      ? "translate(30 -10) scale(.88)"
      : "translate(-2 34) scale(.92)";
  const prop: Record<WillaVariantName, { behind?: ReactNode; front: ReactNode }> = {
    willasuite: { front: <Wave /> },
    willashop: { behind: <PaintStroke />, front: <Brush /> },
    willadraw: { behind: <Curve />, front: <Pen /> },
    willaeffects: { behind: <Keyframes />, front: <Clapper /> },
    willacut: { behind: <Film />, front: <Scissors /> },
    willasound: { behind: <LevelBars />, front: <Microphone /> },
    willapages: { behind: <Sheets />, front: <Magazine /> },
    willapdf: { behind: <Documents />, front: <PawStamp /> },
    willatoon: { behind: <Bounce />, front: <Flipbook /> },
    willaphoto: { behind: <Prints />, front: <Camera /> },
  };
  return (
    <>
      {prop[variant].behind}
      <g transform={place}>
        <Tail />
        <Body v={v} />
        <Head>{worn[variant]}</Head>
      </g>
      {prop[variant].front}
    </>
  );
}

/* ---------- Willa ---------- */

function Tail() {
  return (
    <g className="willa-tail">
      <path
        d="M150 500C96 500 44 470 30 420C22 392 28 366 44 350C46 364 52 372 60 376C60 364 66 354 76 348C76 372 88 392 108 410C126 426 150 440 170 446Z"
        fill={fur.shade}
      />
      <path d="M150 486C108 480 66 452 52 404C74 436 112 456 160 462Z" fill={fur.base} />
    </g>
  );
}

function Body({ v }: { v: WillaVariant }) {
  return (
    <g>
      <path
        d="M196 290C150 350 112 400 102 460C98 490 98 530 98 580H414C414 530 414 490 410 460C400 400 362 350 316 290Z"
        fill={fur.shade}
      />
      <path
        d="M200 290C168 364 146 410 134 456C126 500 118 540 116 580H396C394 540 386 500 378 456C366 410 344 364 312 290Z"
        fill={fur.base}
      />
      {/* chest ruff */}
      <path
        d="M184 372C174 404 172 434 180 462C188 460 194 456 199 450C200 470 206 486 216 498C224 494 230 488 234 480C238 498 246 510 256 518C266 510 274 498 278 480C282 488 288 494 296 498C306 486 312 470 313 450C318 456 324 460 332 462C340 434 338 404 328 372Z"
        fill={fur.cream}
      />
      <path d="M172 344C196 384 316 384 340 344L347 366C318 410 194 410 165 366Z" fill={v.collar} />
      <path
        d="M165 366C194 410 318 410 347 366L344 357C316 398 196 398 168 357Z"
        fill={v.collarShade}
      />
      <g className="willa-tag">
        <circle cx="256" cy="396" r="8" fill="none" stroke={fur.tagRim} strokeWidth="5" />
        <ellipse cx="256" cy="424" rx="32" ry="24" fill={fur.tagRim} />
        <ellipse cx="256" cy="423" rx="26" ry="18" fill={fur.tag} />
        <path
          d="M242 416L249 431L256 419L263 431L270 416"
          fill="none"
          stroke={fur.cream}
          strokeWidth="5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
    </g>
  );
}

const EAR =
  "M192 104C150 92 114 118 102 162C90 206 88 246 102 274C107 285 116 292 127 295C130 290 132 285 133 280C139 286 147 288 156 286C171 262 166 228 173 200C179 172 202 144 192 104Z";
const EAR_FOLD =
  "M173 200C166 228 171 262 156 286C147 288 139 286 133 280C142 250 142 220 153 188C161 164 180 146 189 120C194 150 179 172 173 200Z";

function Ear() {
  return (
    <>
      <path d={EAR} fill={fur.ear} />
      <path d={EAR_FOLD} fill={fur.earShade} />
    </>
  );
}

function Eye({ x }: { x: number }) {
  return (
    <g transform={`translate(${x} 204)`}>
      <ellipse rx="23" ry="25" fill={fur.eye} />
      {/* the pale crescent under Willa's upturned eyes */}
      <path d="M-19 8A20 21 0 0 0 19 8A24 20 0 0 1 -19 8Z" fill={fur.cream} />
      <circle cy="-3" r="16" fill={fur.iris} />
      <circle cy="-4" r="11" fill={fur.eye} />
      <circle cx="6" cy="-10" r="6.5" fill="#fff" />
      <circle cx="-7" cy="3" r="3" fill="#fff" opacity=".7" />
    </g>
  );
}

function Head({ children }: { children?: ReactNode }) {
  return (
    <g className="willa-head">
      <g transform="rotate(-4 256 330)">
        <path
          d="M256 78C318 78 364 116 368 178C370 220 352 248 340 276C330 318 300 346 256 346C212 346 182 318 172 276C160 248 142 220 144 178C148 116 194 78 256 78Z"
          fill={fur.base}
        />
        {/* pale blaze and muzzle */}
        <path
          d="M256 160C276 160 280 184 288 206C298 230 330 246 330 286C330 324 298 341 256 341C214 341 182 324 182 286C182 246 214 230 224 206C232 184 236 160 256 160Z"
          fill={fur.light}
        />
        <path
          d="M256 196C274 212 292 226 296 250H216C220 226 238 212 256 196Z"
          fill={fur.bridge}
          opacity=".55"
        />
        {/* mouth */}
        <path
          d="M228 304C232 334 280 334 284 304C274 311 264 310 256 303C248 310 238 311 228 304Z"
          fill={fur.mouth}
        />
        <path d="M238 317C244 309 268 309 274 317C270 331 242 331 238 317Z" fill={fur.tongue} />
        <path
          d="M208 296C222 314 248 312 256 296C264 312 290 314 304 296"
          fill="none"
          stroke={fur.nose}
          strokeWidth="6"
          strokeLinecap="round"
        />
        <path d="M256 276V298" stroke={fur.nose} strokeWidth="6" />
        <path
          d="M256 232C282 232 298 240 298 254C298 270 276 286 256 286C236 286 214 270 214 254C214 240 230 232 256 232Z"
          fill={fur.nose}
        />
        <path d="M238 243C248 239 264 239 274 243C268 250 244 250 238 243Z" fill={fur.noseShine} />
        <g className="willa-eyes">
          <Eye x={200} />
          <Eye x={312} />
        </g>
        {/* soft, slightly worried brows */}
        <path
          d="M178 170C184 158 198 152 212 156"
          fill="none"
          stroke={fur.shade}
          strokeWidth="9"
          strokeLinecap="round"
        />
        <path
          d="M334 170C328 158 314 152 300 156"
          fill="none"
          stroke={fur.shade}
          strokeWidth="9"
          strokeLinecap="round"
        />
        <g className="willa-ear-l">
          <Ear />
        </g>
        <g className="willa-ear-r">
          <g transform="matrix(-1 0 0 1 512 0)">
            <Ear />
          </g>
        </g>
        {children}
      </g>
    </g>
  );
}

/* ---------- paws and props ---------- */

function Arm() {
  return (
    <path d="M372 540C366 480 372 440 384 404L446 412C450 452 450 494 458 540Z" fill={fur.base} />
  );
}

/** Fingers wrap over whatever is drawn before it. */
function Grip() {
  return (
    <g>
      <path
        d="M376 398C374 374 390 362 414 362C440 362 456 376 454 400C452 424 434 434 412 432C390 430 378 420 376 398Z"
        fill={fur.light}
      />
      <path
        d="M398 366V386M416 364V386M434 368V386"
        stroke={fur.shade}
        strokeWidth="6"
        strokeLinecap="round"
      />
    </g>
  );
}

function Wave() {
  return (
    <g className="willa-wave">
      <Arm />
      <path
        d="M372 396C366 372 370 350 384 346C390 334 404 332 411 340C420 330 436 334 440 346C454 350 460 372 454 396C450 422 434 432 413 432C392 432 376 422 372 396Z"
        fill={fur.light}
      />
      <path
        d="M392 398C392 384 402 378 413 378C424 378 434 384 434 398C434 410 424 414 413 414C402 414 392 410 392 398Z"
        fill={fur.tag}
      />
      <circle cx="390" cy="369" r="7.5" fill={fur.tag} />
      <circle cx="413" cy="360" r="8" fill={fur.tag} />
      <circle cx="436" cy="369" r="7.5" fill={fur.tag} />
    </g>
  );
}

function PaintStroke() {
  const arc = {
    fill: "none",
    strokeLinecap: "round",
    strokeWidth: 30,
    pathLength: 1,
    strokeDasharray: 1,
  } as const;
  return (
    <g>
      <path
        className="willa-trace"
        d="M46 250C60 110 160 40 262 42C350 44 410 90 436 166"
        stroke="#FFD25E"
        {...arc}
      />
      <path
        className="willa-trace"
        d="M78 262C92 142 172 74 262 74C338 76 388 114 410 178"
        stroke="#7FD6C6"
        {...arc}
      />
    </g>
  );
}

function Brush() {
  return (
    <g className="willa-tool">
      <Arm />
      <g transform="rotate(8 414 398)">
        <rect x="405" y="278" width="18" height="196" rx="9" fill="#7A4A2B" />
        <rect x="396" y="238" width="36" height="48" rx="5" fill="#D9DEE6" />
        <rect x="396" y="256" width="36" height="8" fill="#A9B2C0" />
        <path d="M394 240C391 228 391 218 395 208H433C437 218 437 228 434 240Z" fill="#7A4A2B" />
        <path
          d="M391 216C396 194 408 178 416 158C424 178 434 196 437 216C428 224 422 212 414 220C406 228 400 212 391 216Z"
          fill="#FFD25E"
        />
      </g>
      <Grip />
    </g>
  );
}

function Curve() {
  return (
    <g>
      <path d="M58 262L74 92M256 44H404" stroke="#BFEBD8" strokeWidth="5" />
      <path
        className="willa-trace"
        d="M58 262C74 110 130 44 256 44C360 44 414 90 428 176"
        pathLength={1}
        strokeDasharray={1}
        fill="none"
        stroke="#fff"
        strokeWidth="12"
        strokeLinecap="round"
      />
      <g fill="#fff" stroke="#14533D" strokeWidth="6">
        <rect className="willa-key" x="42" y="246" width="32" height="32" rx="4" />
        <rect className="willa-key" x="240" y="28" width="32" height="32" rx="4" />
      </g>
      <circle cx="75" cy="92" r="11" fill="#FFD25E" />
      <circle cx="404" cy="44" r="11" fill="#FFD25E" />
    </g>
  );
}

function Pen() {
  return (
    <g className="willa-tool">
      <Arm />
      <g transform="rotate(8 414 398)">
        <rect x="400" y="282" width="30" height="196" rx="13" fill="#FFD25E" />
        <rect x="396" y="266" width="38" height="24" rx="6" fill="#23343A" />
        <path d="M398 268C388 236 402 208 415 172C428 208 442 236 432 268Z" fill="#EDF1F5" />
        <path d="M415 172V226" stroke="#23343A" strokeWidth="5" />
        <circle cx="415" cy="232" r="8" fill="#23343A" />
      </g>
      <Grip />
    </g>
  );
}

function Film() {
  const arc = "M44 262C62 104 156 48 262 48C344 48 392 82 418 138";
  return (
    <g fill="none">
      <path d={arc} stroke="#2A1830" strokeWidth="62" />
      <path
        d={arc}
        stroke="#FFF3DC"
        strokeWidth="50"
        strokeDasharray="9 14"
        strokeDashoffset="-8"
      />
      <path d={arc} stroke="#2A1830" strokeWidth="40" />
      <path d={arc} stroke="#7FD6C6" strokeWidth="32" />
      <path d={arc} stroke="#2A1830" strokeWidth="42" strokeDasharray="7 86" />
    </g>
  );
}

function Scissors() {
  const blade = "M-9 34C-13 -20 -8 -84 4 -128C15 -84 15 -20 9 34Z";
  const handle = "M0 30V62";
  return (
    <g className="willa-tool">
      <Arm />
      <g transform="translate(415 300) rotate(4)">
        <g className="willa-snip-l">
          <g transform="rotate(16)">
            <path d={blade} fill="#D9DEE6" />
            <path d={handle} stroke="#FFD25E" strokeWidth="18" />
            <ellipse cy="100" rx="25" ry="34" fill="none" stroke="#FFD25E" strokeWidth="16" />
          </g>
        </g>
        <g className="willa-snip-r">
          <g transform="rotate(-16) scale(-1 1)">
            <path d={blade} fill="#F4F6F9" />
            <path d={handle} stroke="#FFD25E" strokeWidth="18" />
            <ellipse cy="100" rx="25" ry="34" fill="none" stroke="#FFD25E" strokeWidth="16" />
          </g>
        </g>
        <circle r="8" fill="#2A1830" />
      </g>
      <Grip />
    </g>
  );
}

function Keyframes() {
  const keys = [
    [52, 262, "#FFD25E"],
    [77, 159, "#7FD6C6"],
    [435, 159, "#F05D8E"],
    [460, 262, "#FFD25E"],
  ] as const;
  return (
    <g>
      <path
        className="willa-trace"
        d="M52 262C52 -8 460 -8 460 262"
        pathLength={1}
        strokeDasharray={1}
        fill="none"
        stroke="#9FB4FF"
        strokeWidth="8"
        strokeLinecap="round"
      />
      {keys.map(([x, y, fill], i) => (
        <path
          key={x}
          className="willa-key"
          style={{ animationDelay: `${i * 0.15}s` }}
          d={`M${x} ${y - 24}L${x + 24} ${y}L${x} ${y + 24}L${x - 24} ${y}Z`}
          fill={fill}
        />
      ))}
    </g>
  );
}

function Clapper() {
  return (
    <g transform="translate(0 30)">
      <rect x="138" y="394" width="236" height="140" rx="12" fill="#1D2233" />
      <path d="M160 444H352M160 474H352" stroke="#59617D" strokeWidth="6" strokeLinecap="round" />
      <Bar y={394} />
      <g className="willa-clap">
        <g transform="rotate(-10 150 398)">
          <Bar y={362} />
        </g>
      </g>
      <Paw x={138} />
      <Paw x={374} />
    </g>
  );
}

function Bar({ y }: { y: number }) {
  return (
    <g>
      <rect x="138" y={y} width="236" height="32" rx="8" fill="#1D2233" />
      {[160, 214, 268, 322].map((x) => (
        <path
          key={x}
          d={`M${x} ${y + 32}L${x + 16} ${y}H${x + 40}L${x + 24} ${y + 32}Z`}
          fill="#fff"
        />
      ))}
    </g>
  );
}

/** Loose pages with a layout on them. */
function Sheets() {
  return (
    <g>
      <g transform="rotate(-14 74 170)">
        <g className="willa-key">
          <rect x="30" y="112" width="88" height="116" rx="6" fill="#fff" />
          <rect x="42" y="124" width="64" height="40" rx="3" fill="#F2A65A" />
          <path
            d="M44 178H104M44 192H104M44 206H82"
            stroke="#9CC9CC"
            strokeWidth="6"
            strokeLinecap="round"
          />
        </g>
      </g>
      <g transform="rotate(14 438 170)">
        <g className="willa-key" style={{ animationDelay: ".4s" }}>
          <rect x="394" y="112" width="88" height="116" rx="6" fill="#fff" />
          <path
            d="M406 128H452M406 146H432M406 160H432M406 174H432M406 188H432M406 202H432M444 146H470M444 160H470"
            stroke="#9CC9CC"
            strokeWidth="6"
            strokeLinecap="round"
          />
          <rect x="442" y="172" width="30" height="34" rx="3" fill="#E9685A" />
        </g>
      </g>
    </g>
  );
}

function Magazine() {
  return (
    <g>
      <g className="willa-tool" style={{ transformOrigin: "256px 520px" }}>
        <path d="M256 414C222 394 176 392 132 402V540H256Z" fill="#fff" />
        <path d="M256 414C290 394 336 392 380 402V540H256Z" fill="#EAF3F3" />
        <path d="M256 414V540" stroke="#8FB9BC" strokeWidth="5" />
        <path d="M154 420C184 414 212 416 236 424V478C212 470 184 468 154 474Z" fill="#F2A65A" />
        <circle cx="180" cy="438" r="9" fill="#FFF3DC" />
        <path
          d="M154 474V462L186 446L206 460L220 452L236 464V478C212 470 184 468 154 474Z"
          fill="#1F6F78"
        />
        <path
          d="M276 428C296 420 326 416 358 420"
          fill="none"
          stroke="#E9685A"
          strokeWidth="11"
          strokeLinecap="round"
        />
        <path
          d="M276 452C286 448 298 446 308 445M276 470C286 466 298 464 308 463M276 488C286 484 298 482 308 481M326 443C338 442 348 442 358 443M326 461C338 460 348 460 358 461M326 479C338 478 348 478 358 479M154 494C184 488 212 490 236 498"
          fill="none"
          stroke="#7FA9AD"
          strokeWidth="6"
          strokeLinecap="round"
        />
      </g>
      <Paw x={128} />
      <Paw x={384} />
    </g>
  );
}

/** One page signed, one with a tick. */
function Documents() {
  const line = { fill: "none", strokeWidth: 6, strokeLinecap: "round" } as const;
  return (
    <g>
      <g transform="rotate(-14 74 170)">
        <g className="willa-key">
          <rect x="30" y="112" width="88" height="116" rx="6" fill="#fff" />
          <path d="M44 130H104M44 146H104M44 162H84" stroke="#A9AEE6" {...line} />
          <path
            d="M44 208C54 186 66 178 64 192C62 206 56 212 66 204C74 196 76 196 78 204C82 208 88 198 104 200"
            stroke="#2B2F7E"
            {...line}
          />
        </g>
      </g>
      <g transform="rotate(14 438 170)">
        <g className="willa-key" style={{ animationDelay: ".4s" }}>
          <rect x="394" y="112" width="88" height="116" rx="6" fill="#fff" />
          <rect x="406" y="126" width="64" height="16" rx="3" fill="#FFD25E" />
          <path d="M408 158H468M408 174H468M408 190H436" stroke="#A9AEE6" {...line} />
          <path d="M446 202L454 211L470 190" stroke="#2F9468" {...line} strokeWidth={9} />
        </g>
      </g>
    </g>
  );
}

/** A ball bouncing over Willa, drawn once for every frame. */
function Bounce() {
  const balls = [
    [50, 262, 0.35],
    [66, 176, 0.5],
    [112, 104, 0.7],
    [184, 58, 0.85],
    [330, 58, 0.85],
    [402, 104, 0.7],
    [448, 176, 0.5],
    [462, 262, 1],
  ] as const;
  return (
    <g>
      {balls.map(([x, y, opacity], i) => (
        <g key={x} opacity={opacity}>
          <g className="willa-key" style={{ animationDelay: `${i * 0.12}s` }}>
            <circle cx={x} cy={y} r="25" fill={i === 7 ? "#E4573D" : "#FFF9E8"} />
            <path
              d={`M${x - 13} ${y - 8}A17 17 0 0 1 ${x - 2} ${y - 16}`}
              fill="none"
              stroke={i === 7 ? "#FFC9B8" : "#62C4A4"}
              strokeWidth="5"
              strokeLinecap="round"
            />
          </g>
        </g>
      ))}
    </g>
  );
}

/** A page with a fresh paw print, and the stamp that made it. */
function PawStamp() {
  return (
    <g>
      <rect x="116" y="404" width="284" height="140" rx="10" fill="#fff" />
      <path
        d="M262 428H336M262 448H320M262 468H300M262 488H300"
        stroke="#A9AEE6"
        strokeWidth="8"
        strokeLinecap="round"
      />
      <g transform="rotate(-12 200 458)" fill="#E2503F">
        <path d="M200 454C216 454 228 468 226 482C224 494 210 492 200 492C190 492 176 494 174 482C172 468 184 454 200 454Z" />
        <ellipse cx="170" cy="450" rx="9" ry="12" transform="rotate(-24 170 450)" />
        <ellipse cx="189" cy="435" rx="9" ry="13" transform="rotate(-8 189 435)" />
        <ellipse cx="211" cy="435" rx="9" ry="13" transform="rotate(8 211 435)" />
        <ellipse cx="230" cy="450" rx="9" ry="12" transform="rotate(24 230 450)" />
      </g>
      <Paw x={122} />
      <g className="willa-tool">
        <path
          d="M420 560C424 500 426 440 412 392L462 380C486 440 492 500 496 560Z"
          fill={fur.base}
        />
        <g transform="rotate(8 396 400)">
          <path d="M384 352H412L418 420H378Z" fill="#8A4B2A" />
          <circle cx="398" cy="338" r="30" fill="#A65C34" />
          <path
            d="M346 438C346 424 356 414 370 414H426C440 414 450 424 450 438V456H346Z"
            fill="#8A4B2A"
          />
          <rect x="340" y="452" width="116" height="18" rx="6" fill="#E2503F" />
          <path
            d="M366 392C362 368 378 354 402 352C430 350 448 364 448 388C448 412 430 422 408 422C384 422 370 414 366 392Z"
            fill={fur.light}
          />
          <path
            d="M370 378H388M368 393H388M374 408H391"
            stroke={fur.shade}
            strokeWidth="6"
            strokeLinecap="round"
          />
        </g>
      </g>
    </g>
  );
}

/** A pad of drawings with the top sheets lifting, as when flipping through it. */
function Flipbook() {
  return (
    <g>
      <g className="willa-tool" style={{ transformOrigin: "256px 520px" }}>
        <rect x="136" y="404" width="240" height="140" rx="8" fill="#22505A" />
        <path d="M144 398H368V540H144Z" fill="#D9EFE6" />
        <path d="M144 390H368V540H144Z" fill="#fff" />
        <path
          d="M176 500C196 440 222 440 240 500C252 462 272 462 284 500C292 480 304 480 312 500"
          fill="none"
          stroke="#B9DDD0"
          strokeWidth="7"
          strokeLinecap="round"
        />
        <circle cx="318" cy="470" r="19" fill="#E4573D" />
        <path d="M144 390H368L362 412C300 400 214 402 150 424Z" fill="#F2A65A" />
        <path d="M144 390H368L364 400C300 390 210 390 148 406Z" fill="#FFD25E" />
        <rect x="136" y="380" width="240" height="18" rx="9" fill="#22505A" />
      </g>
      <Paw x={130} />
      <Paw x={382} />
    </g>
  );
}

/** Photos drying on a string. */
function Prints() {
  return (
    <g>
      <path
        d="M-10 96C120 20 392 20 522 96"
        fill="none"
        stroke="#DDE3EA"
        strokeWidth="6"
        strokeLinecap="round"
      />
      <Print x={66} y={64} turn={-9} sky="#F2A65A" land="#B5452A" />
      <Print x={446} y={64} turn={9} delay=".5s" sky="#7FD6C6" land="#2F7D74" />
    </g>
  );
}

function Print({
  x,
  y,
  turn,
  sky,
  land,
  delay,
}: {
  x: number;
  y: number;
  turn: number;
  sky: string;
  land: string;
  delay?: string;
}) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${turn})`}>
      <g className="willa-key" style={{ animationDelay: delay }}>
        <rect x="-50" y="0" width="100" height="120" rx="6" fill="#fff" />
        <rect x="-39" y="12" width="78" height="78" rx="3" fill={sky} />
        <circle cx="17" cy="34" r="10" fill="#FFF3DC" />
        <path d="M-39 90V66L-14 46L8 66L20 57L39 73V90Z" fill={land} />
        <rect x="-8" y="-14" width="16" height="30" rx="4" fill="#FFD25E" />
      </g>
    </g>
  );
}

function Camera() {
  return (
    <g>
      <g className="willa-tool" style={{ transformOrigin: "256px 520px" }}>
        <path
          d="M206 404L218 384C220 380 224 378 228 378H284C288 378 292 380 294 384L306 404Z"
          fill="#3A424D"
        />
        <rect x="156" y="388" width="34" height="18" rx="6" fill="#E2603F" />
        <rect x="134" y="400" width="244" height="140" rx="20" fill="#23282F" />
        <rect x="134" y="428" width="244" height="58" fill="#8C96A3" />
        <rect x="324" y="410" width="34" height="13" rx="5" fill="#FFD25E" />
        <circle cx="256" cy="460" r="54" fill="#EDF1F5" />
        <circle cx="256" cy="460" r="44" fill="#23282F" />
        <circle cx="256" cy="460" r="31" fill="#3F6E8C" />
        <circle cx="256" cy="460" r="16" fill="#1B3545" />
        <circle cx="243" cy="446" r="9" fill="#fff" opacity=".85" />
      </g>
      <Paw x={136} />
      <Paw x={376} />
    </g>
  );
}

function Paw({ x }: { x: number }) {
  return (
    <g transform={`translate(${x} 470)`}>
      <path
        d="M-40 4C-40 -22 -22 -34 0 -34C22 -34 40 -22 40 4C40 24 34 60 34 60H-34C-34 60 -40 24 -40 4Z"
        fill={fur.light}
      />
      <path
        d="M-15 -26V-6M0 -28V-6M15 -26V-6"
        stroke={fur.shade}
        strokeWidth="6"
        strokeLinecap="round"
      />
    </g>
  );
}

function Headphones() {
  return (
    <g>
      <path
        d="M120 146C120 40 392 40 392 146"
        fill="none"
        stroke="#23343A"
        strokeWidth="20"
        strokeLinecap="round"
      />
      <path
        d="M196 77C234 64 278 64 316 77"
        fill="none"
        stroke="#7FD6C6"
        strokeWidth="8"
        strokeLinecap="round"
      />
      <EarCup />
      <g transform="matrix(-1 0 0 1 512 0)">
        <EarCup />
      </g>
    </g>
  );
}

function EarCup() {
  return (
    <g transform="rotate(5 120 172)">
      <rect x="126" y="130" width="28" height="84" rx="13" fill="#4C626A" />
      <rect x="82" y="122" width="56" height="100" rx="26" fill="#23343A" />
      <rect x="94" y="142" width="22" height="60" rx="11" fill="#FFD25E" />
    </g>
  );
}

/** A sound wave bent around Willa, one level bar every 9 degrees. */
function LevelBars() {
  const lengths = [28, 42, 30, 50, 36, 58, 42, 58, 36, 50, 30, 42, 28];
  // teal at the ends, then yellow, pink in the middle
  const fill = (fromTop: number) => (fromTop > 3 ? "#7FD6C6" : fromTop > 1 ? "#FFD25E" : "#F05D8E");
  return (
    <g>
      {lengths.map((length, i) => (
        <g key={(i - 6) * 9} transform={`rotate(${(i - 6) * 9} 256 262)`}>
          <rect
            className="willa-level"
            style={{ animationDelay: `${i * 0.1}s` }}
            x="246"
            y={42 - length / 2}
            width="20"
            height={length}
            rx="10"
            fill={fill(Math.abs(i - 6))}
          />
        </g>
      ))}
    </g>
  );
}

function Microphone() {
  return (
    <g className="willa-tool">
      <Arm />
      <g transform="rotate(8 414 398)">
        <path d="M400 292H430L425 470C425 482 405 482 405 470Z" fill="#23343A" />
        <rect x="385" y="208" width="60" height="80" rx="30" fill="#EDF1F5" />
        <path
          d="M394 227H436M387 244H443M402 213V264M415 210V264M428 213V264"
          stroke="#A9B2C0"
          strokeWidth="4"
        />
        <path d="M385 260H445C445 282 433 298 415 298C397 298 385 282 385 260Z" fill="#23343A" />
        <rect x="381" y="254" width="68" height="14" rx="7" fill="#FFD25E" />
      </g>
      <Grip />
    </g>
  );
}
