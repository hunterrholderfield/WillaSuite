/** Makes sure that what was taken out of a document is really gone from the file. */
import {
  PDFArray,
  PDFDict,
  type PDFDocument,
  PDFName,
  PDFNull,
  PDFNumber,
  type PDFObject,
  PDFObjectCopier,
  type PDFPage,
  PDFPageLeaf,
  PDFRef,
  PDFStream,
} from "@cantoo/pdf-lib";
import { nameOf } from "./fonts";
import { annotKind } from "./forms";

const N = PDFName.of;

/** Deletes every object that nothing points to, such as the text of a removed page. */
export const dropUnused = (pdf: PDFDocument) => {
  const { context: ctx } = pdf,
    seen = new Set<PDFRef>();
  const todo: (PDFObject | undefined)[] = [
    ctx.trailerInfo.Root,
    ctx.trailerInfo.Info,
    ctx.trailerInfo.ID,
  ];
  while (todo.length) {
    let o = todo.pop();
    if (o instanceof PDFRef) {
      if (seen.has(o)) continue;
      seen.add(o);
      o = ctx.lookup(o);
    }
    if (o instanceof PDFStream) o = o.dict;
    if (o instanceof PDFDict) for (const v of o.values()) todo.push(v);
    else if (o instanceof PDFArray) for (let i = 0; i < o.size(); i++) todo.push(o.get(i));
  }
  for (const [ref] of ctx.enumerateIndirectObjects()) if (!seen.has(ref)) ctx.delete(ref);
};

const HIDDEN = ["ActualText", "Alt", "E", "T"];
/**
 * The tags for screen readers repeat words of the page. Tags of removed pages go,
 * and tags of pages with blacked-out parts lose their words.
 */
export const cleanTags = (pdf: PDFDocument, removed: Set<PDFRef>, blacked: Set<PDFRef>) => {
  const root = pdf.catalog.lookup(N("StructTreeRoot"));
  if (!(root instanceof PDFDict) || !(removed.size || blacked.size)) return;
  const dropped: PDFRef[] = [],
    done = new Set<PDFDict>();
  const pageOf = (d: PDFDict, from: PDFRef | null) => {
    const p = d.get(N("Pg"));
    return p instanceof PDFRef ? p : from;
  };
  /** False when nothing of it is left. */
  const visit = (o: PDFObject | undefined, from: PDFRef | null): boolean => {
    const d = pdf.context.lookup(o);
    if (d instanceof PDFNumber) return !(from && removed.has(from));
    if (!(d instanceof PDFDict) || done.has(d)) return true;
    done.add(d);
    const page = pageOf(d, from);
    const kids = d.get(N("K")),
      list = pdf.context.lookup(kids);
    let left = true;
    if (list instanceof PDFArray) {
      const keep = PDFArray.withContext(pdf.context);
      for (let i = 0; i < list.size(); i++) if (visit(list.get(i), page)) keep.push(list.get(i));
      left = keep.size() > 0 || list.size() === 0;
      d.set(N("K"), keep);
    } else if (kids) left = visit(kids, page);
    else left = !(page && removed.has(page));
    if (left && page && blacked.has(page)) for (const k of HIDDEN) d.delete(N(k));
    if (!left && o instanceof PDFRef) dropped.push(o);
    return left;
  };
  if (!visit(root, null)) pdf.catalog.delete(N("StructTreeRoot"));
  // Emptied rather than deleted, because tables elsewhere still list them.
  for (const ref of dropped) pdf.context.assign(ref, PDFNull);
};

const INHERITED = ["Resources", "MediaBox", "CropBox", "Rotate"];
/** Writes what a page takes from its group into the page itself. */
export const ownAttributes = (leaf: PDFPageLeaf) => {
  for (const k of INHERITED) {
    const key = N(k);
    if (leaf.get(key)) continue;
    const v = leaf.getInheritableAttribute(key);
    if (v) leaf.set(key, v);
  }
};

const isInternalLink = (d: PDFDict) => {
  if (d.has(N("Dest"))) return true;
  const a = d.lookup(N("A"));
  return a instanceof PDFDict && nameOf(a.lookup(N("S"))) === "GoTo";
};
/**
 * A copy of a page for another document, or for a second time in the same one. Links within the
 * old document are left out: they would bring the pages they point to along.
 */
export const copyPage = (
  page: PDFPage,
  to: PDFDocument,
  copier: PDFObjectCopier | null,
  skip: (ref: PDFRef) => boolean = () => false,
): { leaf: PDFPageLeaf; ref: PDFRef } => {
  const leaf = page.node.clone() as PDFPageLeaf;
  ownAttributes(leaf);
  const annots = page.node.Annots();
  for (const k of ["Parent", "Annots", "B", "StructParents", "AA", "PieceInfo", "Thumb"])
    leaf.delete(N(k));
  if (annots) {
    const list = PDFArray.withContext(page.doc.context);
    for (let i = 0; i < annots.size(); i++) {
      const ref = annots.get(i),
        d = annots.lookup(i);
      if (!(d instanceof PDFDict) || (ref instanceof PDFRef && skip(ref))) continue;
      if (annotKind(d) === "Popup" || (annotKind(d) === "Link" && isInternalLink(d))) continue;
      const own = d.clone();
      for (const k of ["P", "Parent", "Popup", "IRT", "StructParent", "AA"])
        if (k !== "Parent" || annotKind(d) !== "Widget" || copier) own.delete(N(k));
      list.push(own);
    }
    if (list.size()) leaf.set(N("Annots"), list);
  }
  const copy = (copier ? copier.copy(leaf) : leaf) as PDFPageLeaf;
  const own = copy instanceof PDFPageLeaf ? copy : leaf;
  // Annotations need to be objects of their own for other apps to find them.
  const list = own.lookup(N("Annots"));
  if (list instanceof PDFArray)
    for (let i = 0; i < list.size(); i++) {
      const item = list.get(i);
      if (item instanceof PDFDict) list.set(i, to.context.register(item));
    }
  return { leaf: own, ref: to.context.register(own) };
};
export const copierFor = (from: PDFDocument, to: PDFDocument) =>
  PDFObjectCopier.for(from.context, to.context);
