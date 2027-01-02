/** Filling in forms, and turning forms and comments into plain page content. */
import {
  PDFArray,
  PDFBool,
  PDFCheckBox,
  PDFDict,
  type PDFDocument,
  PDFDropdown,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFOptionList,
  type PDFPage,
  PDFRadioGroup,
  PDFRef,
  PDFSignature,
  PDFStream,
  PDFTextField,
} from "@cantoo/pdf-lib";
import { mapRect, mul } from "../model/geometry";
import type { FieldValue, Matrix, Rect } from "../model/types";
import { type FontBook, hasChar, textFace } from "./fontFiles";
import { nameOf } from "./fonts";
import { drawOnTop, matrixText } from "./writer";

const N = PDFName.of;
export const hasForm = (pdf: PDFDocument) => pdf.catalog.lookup(N("AcroForm")) instanceof PDFDict;

export const setFields = async (
  pdf: PDFDocument,
  values: Record<string, FieldValue>,
  book: FontBook,
) => {
  const names = Object.keys(values);
  if (!names.length || !hasForm(pdf)) return;
  const form = pdf.getForm(),
    font = await book.get("sans", false, false),
    face = textFace("sans", false, false);
  // Letters that the font lacks would stop the save, and show as boxes at best.
  const clean = (s: string) =>
    [...s].map((c) => (c === "\n" || hasChar(face, c) ? c : "?")).join("");
  for (const field of form.getFields()) {
    const name = field.getName();
    const v = values[name];
    if (v === undefined) continue;
    const acro = field.acroField;
    if (field instanceof PDFTextField) {
      const text = String(v);
      const limit = field.getMaxLength();
      if (field.isRichFormatted()) field.disableRichFormatting();
      acro.dict.delete(N("RV"));
      field.setText(limit === undefined ? text : text.slice(0, limit));
      field.updateAppearances(font);
      if (clean(text) !== text) acro.dict.set(N("V"), PDFHexString.fromText(text));
    } else if (field instanceof PDFCheckBox || field instanceof PDFRadioGroup) {
      const on = typeof v === "string" && v ? v : null;
      for (const w of field.acroField.getWidgets()) {
        const state = w.getOnValue()?.decodeText();
        w.setAppearanceState(on !== null && state === on ? N(on) : N("Off"));
      }
      acro.dict.set(N("V"), N(on ?? "Off"));
    } else if (field instanceof PDFDropdown || field instanceof PDFOptionList) {
      const picked = (Array.isArray(v) ? v : [String(v)]).filter(Boolean);
      if (!picked.length) field.clear();
      else if (field instanceof PDFDropdown) {
        if (!field.getOptions().includes(picked[0]) && !field.isEditable()) continue;
        field.select(picked[0]);
      } else field.select(picked);
      field.updateAppearances(font);
    }
  }
  pdf.catalog.lookup(N("AcroForm"), PDFDict).set(N("NeedAppearances"), PDFBool.False);
};

const rectOf = (a: unknown): Rect | null => {
  if (!(a instanceof PDFArray) || a.size() < 4) return null;
  const n = Array.from({ length: 4 }, (_, i) => {
    const v = a.lookup(i);
    return v instanceof PDFNumber ? v.asNumber() : 0;
  });
  return {
    x: Math.min(n[0], n[2]),
    y: Math.min(n[1], n[3]),
    w: Math.abs(n[2] - n[0]),
    h: Math.abs(n[3] - n[1]),
  };
};
export const annotRect = (d: PDFDict) => rectOf(d.lookup(N("Rect")));
export const annotKind = (d: PDFDict) => nameOf(d.lookup(N("Subtype")));

/** The picture of an annotation in its current state. */
const appearance = (d: PDFDict): PDFRef | null => {
  const ap = d.lookup(N("AP"));
  if (!(ap instanceof PDFDict)) return null;
  let n = ap.get(N("N"));
  const value = d.context.lookup(n);
  if (value instanceof PDFDict && !(value instanceof PDFStream)) {
    const state = d.lookup(N("AS"));
    n = state instanceof PDFName ? value.get(state) : undefined;
  }
  return n instanceof PDFRef && d.context.lookup(n) instanceof PDFStream ? n : null;
};
const INVISIBLE = 2 | 32;

/** Keeps the annotations that `keep` says yes to. Gives back the others. */
export const filterAnnots = (page: PDFPage, keep: (d: PDFDict, ref: PDFRef | null) => boolean) => {
  const old = page.node.Annots(),
    gone: PDFDict[] = [];
  if (!old) return gone;
  const list = PDFArray.withContext(page.doc.context);
  for (let i = 0; i < old.size(); i++) {
    const item = old.get(i),
      d = old.lookup(i);
    if (!(d instanceof PDFDict)) continue;
    if (keep(d, item instanceof PDFRef ? item : null)) list.push(item);
    else gone.push(d);
  }
  if (gone.length) page.node.set(N("Annots"), list);
  return gone;
};

/** Draws annotations into the page, so that they cannot be changed or filled in any more. */
export const flatten = (page: PDFPage, which: (d: PDFDict) => boolean) => {
  const gone = filterAnnots(page, (d) => !which(d));
  drawOnTop(page, (pen) => {
    for (const d of gone) {
      const flags = d.lookup(N("F"));
      if (flags instanceof PDFNumber && flags.asNumber() & INVISIBLE) continue;
      const ref = appearance(d),
        rect = annotRect(d);
      if (!ref || !rect) continue;
      const form = d.context.lookup(ref) as PDFStream;
      const box = rectOf(form.dict.lookup(N("BBox")));
      if (!box) continue;
      const m = form.dict.lookup(N("Matrix"));
      const matrix: Matrix =
        m instanceof PDFArray && m.size() >= 6
          ? (Array.from({ length: 6 }, (_, i) => {
              const v = m.lookup(i);
              return v instanceof PDFNumber ? v.asNumber() : 0;
            }) as Matrix)
          : [1, 0, 0, 1, 0, 0];
      const shown = mapRect(matrix, box);
      if (!shown.w || !shown.h) continue;
      const fit = mul(
        [1, 0, 0, 1, -shown.x, -shown.y],
        [rect.w / shown.w, 0, 0, rect.h / shown.h, rect.x, rect.y],
      );
      form.dict.set(N("Subtype"), N("Form"));
      pen.write(`q ${matrixText(fit)} cm ${pen.image(ref)} Do Q`);
    }
  });
  return gone;
};

/** Takes the questions on a removed page out of the form, with their answers. */
export const dropWidgets = (pdf: PDFDocument, widgets: PDFDict[]) => {
  const form = pdf.catalog.lookup(N("AcroForm"));
  if (!(form instanceof PDFDict) || !widgets.length) return;
  const gone = new Set<PDFDict>(widgets);
  const prune = (list: unknown): PDFArray | null => {
    if (!(list instanceof PDFArray)) return null;
    const out = PDFArray.withContext(pdf.context);
    for (let i = 0; i < list.size(); i++) {
      const d = list.lookup(i);
      if (!(d instanceof PDFDict) || gone.has(d)) continue;
      const kids = d.lookup(N("Kids"));
      if (kids instanceof PDFArray) {
        const left = prune(kids);
        if (!left?.size()) continue;
        d.set(N("Kids"), left);
      }
      out.push(list.get(i));
    }
    return out;
  };
  const fields = prune(form.lookup(N("Fields")));
  if (fields) form.set(N("Fields"), fields);
  // Calculation order may still point at fields that are gone.
  form.delete(N("CO"));
};

/** A rewritten file cannot keep its digital signatures, so what they look like stays and the rest goes. */
export const dropSignatures = (pdf: PDFDocument) => {
  pdf.catalog.delete(N("Perms"));
  if (!hasForm(pdf)) return 0;
  const form = pdf.catalog.lookup(N("AcroForm"), PDFDict);
  form.delete(N("SigFlags"));
  const dicts = new Set<PDFDict>();
  let signed = 0;
  for (const f of pdf.getForm().getFields()) {
    if (!(f instanceof PDFSignature) || !f.acroField.V()) continue;
    signed++;
    dicts.add(f.acroField.dict);
    for (const w of f.acroField.getWidgets()) dicts.add(w.dict);
  }
  if (!signed) return 0;
  const widgets = pdf.getPages().flatMap((p) => flatten(p, (d) => dicts.has(d)));
  dropWidgets(pdf, [...widgets, ...dicts]);
  return signed;
};
