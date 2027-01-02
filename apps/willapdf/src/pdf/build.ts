/** Makes the PDF file out of the document as it stands in the editor. */
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNull,
  PDFNumber,
  PDFPage,
  PDFPageLeaf,
  type PDFRef,
} from "@cantoo/pdf-lib";
import { overlaps } from "../model/geometry";
import type { Doc, Page, Rect } from "../model/types";
import { cleanTags, copierFor, copyPage, dropUnused, ownAttributes } from "./clean";
import { applyEdits, hasEdits } from "./edits";
import { FontBook, loadTextFaces } from "./fontFiles";
import {
  annotKind,
  dropSignatures,
  dropWidgets,
  filterAnnots,
  flatten,
  hasForm,
  setFields,
} from "./forms";
import { type Asset, addFields, addMarks } from "./marks";
import { becomePicture, redactAnnots, redactContent } from "./redact";

const N = PDFName.of;
export interface SourceFile {
  bytes: Uint8Array;
  password?: string;
}
export interface PageImage {
  /** A picture of the page without turning it, and without comments. */
  jpeg: Uint8Array;
}
export interface BuildOptions {
  source: (id: string) => SourceFile;
  asset: (id: string) => Asset | undefined;
  /** Draws page 1 of a small PDF, for pages that have to become pictures. */
  picture: (pdf: Uint8Array) => Promise<Uint8Array>;
  /** Words found in page 1 of a small PDF, with where they are. Checks that blacked-out text is gone. */
  words: (pdf: Uint8Array) => Promise<{ text: string; rect: Rect }[]>;
  /** Only these pages. */
  only?: Set<string>;
  /** Comments and form answers become part of the page. */
  flat?: boolean;
}
export interface Built {
  bytes: Uint8Array<ArrayBuffer>;
  /** Page numbers that had to become pictures to black out a part of them. */
  pictures: number[];
}

export const openPdf = (f: SourceFile) =>
  PDFDocument.load(f.bytes, {
    // A file that only its owner locked opens with an empty password.
    password: f.password ?? "",
    updateMetadata: false,
    // Each pause lets the window draw.
    parseSpeed: 1500,
  });

/** One page on its own, with its changes, for showing it or looking into it. */
export const singlePage = async (
  from: PDFDocument,
  page: Pick<Page, "index" | "blocks" | "images" | "gone" | "view">,
) => {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  const gone = new Set(page.gone);
  const { leaf, ref } = copyPage(from.getPage(page.index), pdf, copierFor(from, pdf), (r) =>
    gone.has(`${r.objectNumber}R`),
  );
  pdf.addPage(PDFPage.of(leaf, ref, pdf));
  if (hasEdits(page)) {
    await loadTextFaces();
    await applyEdits(pdf.getPage(0), page, new FontBook(pdf), page.view);
  }
  return pdf;
};
const SAVE = { addDefaultPage: false, updateFieldAppearances: false } as const;
export const toBytes = (pdf: PDFDocument) => pdf.save(SAVE);

export const build = async (doc: Doc, o: BuildOptions): Promise<Built> => {
  await loadTextFaces();
  const pages = o.only ? doc.pages.filter((p) => o.only?.has(p.id)) : doc.pages;
  const pdf = doc.main
    ? await openPdf(o.source(doc.main))
    : await PDFDocument.create({ updateMetadata: false });
  const book = new FontBook(pdf);
  const own = pdf.getPages();
  const before = own.map((p) => p.ref);

  if (doc.main) {
    await setFields(pdf, doc.fields[doc.main] ?? {}, book);
    dropSignatures(pdf);
  }
  for (const p of own) ownAttributes(p.node);

  /* Pages in their new order, out of this file and others. */
  const copiers = new Map<string, { from: PDFDocument; copier: ReturnType<typeof copierFor> }>();
  const used = new Set<string>();
  const out: { page: Page; node: PDFPage }[] = [];
  for (const page of pages) {
    if (!page.src) {
      const leaf = PDFPageLeaf.withContextAndParent(pdf.context, pdf.context.nextRef());
      leaf.set(N("MediaBox"), pdf.context.obj([0, 0, page.view.w, page.view.h]));
      out.push({ page, node: PDFPage.of(leaf, pdf.context.register(leaf), pdf) });
      continue;
    }
    const key = `${page.src}/${page.index}`;
    if (page.src === doc.main && !used.has(key)) {
      out.push({ page, node: own[page.index] });
      used.add(key);
      continue;
    }
    let leaf: PDFPageLeaf, ref: PDFRef;
    if (page.src === doc.main) ({ leaf, ref } = copyPage(own[page.index], pdf, null));
    else {
      let c = copiers.get(page.src);
      if (!c) {
        const from = await openPdf(o.source(page.src));
        const fonts = new FontBook(from);
        await setFields(from, doc.fields[page.src] ?? {}, fonts);
        await from.flush();
        for (const p of from.getPages()) flatten(p, (d) => annotKind(d) === "Widget");
        c = { from, copier: copierFor(from, pdf) };
        copiers.set(page.src, c);
      }
      ({ leaf, ref } = copyPage(c.from.getPage(page.index), pdf, c.copier));
    }
    const node = PDFPage.of(leaf, ref, pdf);
    // A second copy of a page cannot hold the same form fields again.
    flatten(node, (d) => annotKind(d) === "Widget");
    out.push({ page, node });
  }

  /* Changes on each page. */
  const pictures: number[] = [],
    blacked = new Set<PDFRef>();
  for (const [i, { page, node }] of out.entries()) {
    const gone = new Set(page.gone);
    if (gone.size && page.src === doc.main) {
      const parents = filterAnnots(node, (_, ref) => !(ref && gone.has(`${ref.objectNumber}R`)));
      filterAnnots(node, (d) => {
        const p = annotKind(d) === "Popup" && d.lookup(N("Parent"));
        return !(p instanceof PDFDict && parents.includes(p));
      });
    }
    await applyEdits(node, page, book, page.view);
    await addMarks(node, page.marks, book, o.asset);
    const boxes = page.marks.flatMap((m) => (m.kind === "redact" ? [m.rect] : []));
    if (boxes.length) {
      blacked.add(node.ref);
      await pdf.flush();
      redactAnnots(node, boxes);
      if (await blackOut(pdf, node, page.view, boxes, o)) pictures.push(i + 1);
    }
    await addFields(pdf, node, page.marks, book);
    if (page.turn) node.node.set(N("Rotate"), PDFNumber.of(page.turn));
    else node.node.delete(N("Rotate"));
  }
  if (o.flat)
    for (const { node } of out) {
      const gone = flatten(node, (d) => annotKind(d) !== "Link");
      dropWidgets(
        pdf,
        gone.filter((d) => annotKind(d) === "Widget"),
      );
    }

  /* A fresh list of pages, and nothing left of the removed ones. */
  const { context: ctx } = pdf;
  const root = ctx.nextRef();
  const kids = PDFArray.withContext(ctx);
  for (const { node } of out) {
    node.node.set(N("Parent"), root);
    kids.push(node.ref);
  }
  ctx.assign(root, ctx.obj({ Type: "Pages", Count: out.length }));
  ctx.lookup(root, PDFDict).set(N("Kids"), kids);
  const kept = new Set(out.map((x) => x.node.ref)),
    removed = new Set(before.filter((r) => !kept.has(r)));
  dropWidgets(
    pdf,
    own
      .filter((p) => removed.has(p.ref))
      .flatMap((p) => filterAnnots(p, (d) => annotKind(d) !== "Widget")),
  );
  cleanTags(pdf, removed, blacked);
  for (const r of removed) ctx.assign(r, PDFNull);
  pdf.catalog.set(N("Pages"), root);
  const order = out.map((x) => x.node.ref);
  if (order.length !== before.length || order.some((r, i) => r !== before[i]))
    pdf.catalog.delete(N("PageLabels"));
  if (blacked.size) for (const k of ["Metadata", "PieceInfo"]) pdf.catalog.delete(N(k));

  /* Details of the document. */
  const { title, author, subject, keywords } = doc.info;
  const now = { t: pdf.getTitle(), a: pdf.getAuthor(), s: pdf.getSubject(), k: pdf.getKeywords() };
  if (title !== (now.t ?? "")) pdf.setTitle(title);
  if (author !== (now.a ?? "")) pdf.setAuthor(author);
  if (subject !== (now.s ?? "")) pdf.setSubject(subject);
  if (keywords !== (now.k ?? "")) pdf.setKeywords([keywords]);
  if (
    title !== (now.t ?? "") ||
    author !== (now.a ?? "") ||
    subject !== (now.s ?? "") ||
    keywords !== (now.k ?? "")
  )
    pdf.catalog.delete(N("Metadata"));
  pdf.setModificationDate(new Date());
  if (!doc.main) {
    pdf.setCreator("WillaPDF");
    pdf.setCreationDate(new Date());
  }
  if (hasForm(pdf) && o.flat) pdf.catalog.delete(N("AcroForm"));

  await pdf.flush();
  dropUnused(pdf);
  if (doc.lock)
    pdf.encrypt({
      userPassword: doc.lock,
      ownerPassword: doc.lock,
      // Whoever has the password may do everything. Without this, other apps would refuse to print.
      permissions: {
        printing: "highResolution",
        modifying: true,
        copying: true,
        annotating: true,
        fillingForms: true,
        contentAccessibility: true,
        documentAssembly: true,
      },
    });
  return { bytes: await pdf.save(SAVE), pictures };
};

/** True when the page became a picture. */
const blackOut = async (
  pdf: PDFDocument,
  node: PDFPage,
  view: Rect,
  boxes: Rect[],
  o: BuildOptions,
): Promise<boolean> => {
  const alone = async () => {
    const one = await PDFDocument.create({ updateMetadata: false });
    const { leaf, ref } = copyPage(node, one, copierFor(pdf, one));
    leaf.delete(N("Annots"));
    leaf.delete(N("Rotate"));
    one.addPage(PDFPage.of(leaf, ref, one));
    return one.save(SAVE);
  };
  const original = await alone();
  if (redactContent(node, boxes)) {
    await pdf.flush();
    const left = await o.words(await alone());
    const found = left.some(
      (w) =>
        w.text.trim() &&
        boxes.some((b) =>
          overlaps(b, {
            x: w.rect.x + w.rect.w * 0.3,
            y: w.rect.y + w.rect.h * 0.3,
            w: w.rect.w * 0.4,
            h: w.rect.h * 0.4,
          }),
        ),
    );
    if (!found) return false;
  }
  await becomePicture(node, await o.picture(original), view, boxes);
  return true;
};
