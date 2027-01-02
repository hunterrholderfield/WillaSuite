import { apply, mul, poseMatrix, strokeRings } from "../core/geom";
import { viewAt } from "../core/tween";
import type { Matrix, Project, Shape } from "../core/types";
import type { MediaStore } from "./media";
import { clipBase, colorOf, throughCamera } from "./render";

const n = (v: number) => String(Math.round(v * 100) / 100);
const attr = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

async function dataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192)
    text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return `data:${blob.type};base64,${btoa(text)}`;
}

const fill = (color: string) =>
  color.length > 7
    ? `fill="${color.slice(0, 7)}" fill-opacity="${n(Number.parseInt(color.slice(7), 16) / 255)}"`
    : `fill="${color}"`;

/** One frame as an SVG file, with a group for each layer. */
export async function frameSvg(
  p: Project,
  frame: number,
  media: MediaStore,
  background: boolean,
): Promise<string> {
  const view = throughCamera(p, frame, [1, 0, 0, 1, 0, 0]);
  const shape = async (s: Shape, m: Matrix): Promise<string> => {
    if (s.kind === "picture") {
      const item = media.get(s.asset);
      if (!item) return "";
      return `<image width="${n(s.width)}" height="${n(s.height)}" preserveAspectRatio="none" transform="matrix(${mul(m, s.m).join(" ")})" href="${await dataUrl(item.blob)}"/>`;
    }
    const rings = s.kind === "stroke" ? strokeRings(s) : s.rings;
    const d = rings
      .map((r) => {
        let out = "";
        for (let i = 0; i < r.length; i += 2) {
          const [x, y] = apply(m, r[i], r[i + 1]);
          out += `${i ? "L" : "M"}${n(x)} ${n(y)}`;
        }
        return `${out}Z`;
      })
      .join("");
    const rule = s.kind === "area" ? ' fill-rule="evenodd"' : "";
    return `<path ${fill(colorOf(p, s.paint))}${rule} d="${d}"/>`;
  };
  const content = async (id: number) => {
    const v = viewAt(p, p.layers[id], frame);
    const m = mul(view, poseMatrix(v.pose));
    return {
      alpha: v.pose.alpha * p.layers[id].alpha,
      body: (await Promise.all((v.drawing?.shapes ?? []).map((s) => shape(s, m)))).join("\n"),
    };
  };
  const out: string[] = [];
  for (let i = p.layers.length - 1; i >= 0; i--) {
    const layer = p.layers[i];
    if (!layer.visible) continue;
    const { alpha, body } = await content(i);
    if (!body) continue;
    const base = layer.clip ? clipBase(p.layers, i) : undefined;
    let mask = "";
    if (base) {
      const inside = base.visible ? (await content(p.layers.indexOf(base))).body : "";
      out.push(`<mask id="clip${i}" style="mask-type:alpha">${inside}</mask>`);
      mask = ` mask="url(#clip${i})"`;
    }
    const opacity = alpha < 1 ? ` opacity="${n(alpha)}"` : "";
    out.push(`<g id="${attr(layer.name)}"${opacity}${mask}>\n${body}\n</g>`);
  }
  const back = background ? `<rect width="100%" height="100%" ${fill(p.background)}/>\n` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${p.width}" height="${p.height}" viewBox="0 0 ${p.width} ${p.height}">\n${back}${out.join("\n")}\n</svg>\n`;
}
