/** Line breaks in text that was added to a page. The screen and the saved file share them. */
import { charWidth, type Face, textFace } from "../pdf/fontFiles";
import type { TextLook } from "./types";

export const LINE = 1.25;
/** From the top of a line to its baseline, for a size of 1. */
export const BASE = 0.98;

export const textWidth = (text: string, face: Face, size: number) => {
  let w = 0;
  for (const ch of text) w += charWidth(face, ch);
  return w * size;
};
export const wrapText = (text: string, look: TextLook, width: number): string[] => {
  const face = textFace(look.family, look.bold, look.italic),
    out: string[] = [];
  for (const paragraph of text.replace(/\t/g, "    ").split("\n")) {
    let line = "";
    for (const word of paragraph.split(/(?<= )/)) {
      if (line && textWidth(line + word.trimEnd(), face, look.size) > width + 0.01) {
        out.push(line.trimEnd());
        line = "";
      }
      // A word longer than the box is split.
      let rest = word;
      while (textWidth(rest.trimEnd(), face, look.size) > width + 0.01 && [...rest].length > 1) {
        const letters = [...rest];
        let n = 1;
        while (
          n < letters.length &&
          textWidth(letters.slice(0, n + 1).join(""), face, look.size) <= width
        )
          n++;
        out.push(letters.slice(0, n).join(""));
        rest = letters.slice(n).join("");
      }
      line += rest;
    }
    out.push(line.trimEnd());
  }
  return out;
};
