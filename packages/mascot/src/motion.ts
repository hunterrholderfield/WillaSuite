import type { WillaVariantName } from "./variants";

/**
 * All motion is CSS inside the SVG, so the same art moves in React and in a
 * plain <img src="….svg">. Every keyframe starts and ends at the resting pose,
 * which keeps the static artwork and the first frame identical.
 */
const on = (part: string) =>
  [
    `.willa--idle .willa-${part}`,
    `.willa--hover:hover .willa-${part}`,
    `[data-willa-hover]:is(:hover,:focus-visible) .willa--hover .willa-${part}`,
  ].join(",");

export const willaCss = `
@media (prefers-reduced-motion:no-preference){
${on("head")}{animation:willa-head 6s ease-in-out infinite;transform-origin:256px 330px}
${on("ear-l")}{animation:willa-ear 3s ease-in-out infinite;transform-origin:172px 118px}
${on("ear-r")}{animation:willa-ear 3s ease-in-out -.4s infinite reverse;transform-origin:340px 118px}
${on("eyes")}{animation:willa-blink 6s linear infinite;transform-origin:256px 204px}
${on("tail")}{animation:willa-tail .75s ease-in-out infinite;transform-origin:120px 470px}
${on("tag")}{animation:willa-tag 3s ease-in-out infinite;transform-origin:256px 388px}
${on("wave")}{animation:willa-wave 3s ease-in-out infinite;transform-origin:420px 520px}
${on("tool")}{animation:willa-tool 3s ease-in-out infinite;transform-origin:420px 520px}
${on("trace")}{animation:willa-trace 6s ease-in-out infinite}
${on("clap")}{animation:willa-clap 3s linear infinite;transform-origin:150px 398px}
${on("snip-l")}{animation:willa-snip-l 3s ease-in-out infinite;transform-origin:0 0}
${on("snip-r")}{animation:willa-snip-r 3s ease-in-out infinite;transform-origin:0 0}
${on("key")}{animation:willa-key 3s ease-in-out infinite;transform-box:fill-box;transform-origin:center}
}
@keyframes willa-head{0%,100%{transform:none}25%{transform:rotate(-3deg)}50%{transform:translateY(3px)}75%{transform:rotate(4deg)}}
@keyframes willa-ear{0%,100%{transform:none}50%{transform:rotate(4deg)}}
@keyframes willa-blink{0%,94%,100%{transform:none}97%{transform:scaleY(.1)}}
@keyframes willa-tail{0%,100%{transform:none}50%{transform:rotate(-16deg)}}
@keyframes willa-tag{0%,100%{transform:none}30%{transform:rotate(7deg)}70%{transform:rotate(-7deg)}}
@keyframes willa-wave{0%,50%,100%{transform:none}10%,30%{transform:rotate(9deg)}20%,40%{transform:rotate(-5deg)}}
@keyframes willa-tool{0%,100%{transform:none}30%{transform:rotate(-6deg)}65%{transform:rotate(5deg)}}
@keyframes willa-trace{0%,60%,100%{stroke-dashoffset:0;opacity:1}61%{stroke-dashoffset:1;opacity:0}63%{stroke-dashoffset:1;opacity:1}95%{stroke-dashoffset:0}}
@keyframes willa-clap{0%,40%,58%,100%{transform:none}52%{transform:rotate(-14deg)}55%{transform:rotate(10deg)}}
@keyframes willa-snip-l{0%,40%,60%,100%{transform:none}50%{transform:rotate(-14deg)}}
@keyframes willa-snip-r{0%,40%,60%,100%{transform:none}50%{transform:rotate(14deg)}}
@keyframes willa-key{0%,55%,85%,100%{transform:none}65%{transform:scale(1.45)}}
`.trim();

/** Motion only one app needs. Kept apart so it never changes the other apps' SVGs. */
export const willaVariantCss: Partial<Record<WillaVariantName, string>> = {
  willasound: `
@media (prefers-reduced-motion:no-preference){
${on("level")}{animation:willa-level 1.5s ease-in-out infinite;transform-box:fill-box;transform-origin:center}
}
@keyframes willa-level{0%,100%{transform:none}25%{transform:scaleY(.6)}50%{transform:scaleY(1.15)}75%{transform:scaleY(.75)}}`,
};
