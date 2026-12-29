import { Button, Dialog } from "@willasuite/ui";
import { useState } from "react";
import { saveFile, stem } from "../io/files";
import { exportPdf } from "../io/pdf";
import { exportPng } from "../io/png";
import { pageLabel } from "../model/doc";
import type { ProfileId } from "../model/types";
import { get, set, toast, useStore } from "../state/store";
import { ensureFonts } from "../text/fonts";
import { Check, Kinds, Num, Select } from "./controls";
import { Icon } from "./icons";
import { setLocal, useLocal } from "./local";
import { PrintingOn, profileName } from "./PrintingOn";
import { parseRange } from "./pageRange";
import { sizeLabel } from "./units";
import { zip } from "./zip";

type Format = "print" | "screen" | "png";
interface Options {
  format: Format;
  which: "all" | "this" | "some";
  range: string;
  spreads: boolean;
  bleed: boolean;
  marks: boolean;
  color: "cmyk" | "rgb";
  x4: boolean;
  /** What a document made for screens is printed on. */
  profile: ProfileId;
  /** 0 keeps pictures as they are. */
  imageDpi: number;
  bookmarks: boolean;
  dpi: number;
  transparent: boolean;
}
const START: Options = {
  format: "print",
  which: "all",
  range: "",
  spreads: false,
  bleed: true,
  marks: true,
  color: "cmyk",
  x4: true,
  profile: "coated-eu",
  imageDpi: 300,
  bookmarks: false,
  dpi: 144,
  transparent: false,
};
/** What was used last, for as long as the app is open. */
let last = START;
const MAX_PNG = 16384;

const close = () => set({ dialog: null });
export const ExportDialog = () => {
  const doc = useStore((s) => s.doc),
    page = useStore((s) => s.page),
    issues = useLocal((s) => s.issues);
  const [o, setO] = useState(last),
    [busy, setBusy] = useState<string | null>(null),
    [error, setError] = useState<string | null>(null);
  const put = (p: Partial<Options>) => {
    last = { ...o, ...p };
    setO(last);
    setError(null);
  };
  const { setup } = doc,
    labels = doc.pages.map((p) => pageLabel(doc, p.id));
  const here = Math.max(
    0,
    doc.pages.findIndex((p) => p.id === page),
  );
  const pages =
    o.which === "all"
      ? doc.pages.map((_, i) => i)
      : o.which === "this"
        ? [here]
        : parseRange(o.range, labels);
  const errors = issues.filter((i) => i.level === "error").length;
  const px = [setup.w, setup.h].map((v) => Math.round((v * o.dpi) / 72));

  const go = async () => {
    if (!pages) {
      setError(`Type pages such as "1-4, 8". This document has ${labels.length}.`);
      return;
    }
    const name = stem(get().file.name);
    setError(null);
    try {
      setBusy("Getting the fonts ready…");
      const missing = await ensureFonts(doc);
      let done: unknown;
      if (o.format === "png") {
        const files: { name: string; bytes: Uint8Array }[] = [];
        for (const [n, i] of pages.entries()) {
          setBusy(`Page ${n + 1} of ${pages.length}…`);
          const blob = await exportPng(doc, doc.pages[i].id, o.dpi, o.transparent);
          files.push({
            name:
              pages.length > 1 ? `${name}-${String(i + 1).padStart(3, "0")}.png` : `${name}.png`,
            bytes: new Uint8Array(await blob.arrayBuffer()),
          });
        }
        done =
          files.length === 1
            ? await saveFile(files[0].name, files[0].bytes, {
                name: "PNG picture",
                extensions: ["png"],
              })
            : await saveFile(`${name}.zip`, zip(files), {
                name: "ZIP of PNG pictures",
                extensions: ["zip"],
              });
      } else {
        setBusy("Making the PDF…");
        // Lets the button say so before the work starts.
        await new Promise((r) => setTimeout(r, 30));
        const print = o.format === "print";
        const bytes = await exportPdf(doc, {
          pages: o.which === "all" ? null : pages,
          spreads: o.spreads,
          bleed: print && o.bleed,
          marks: print && o.marks,
          color: print ? o.color : "rgb",
          imageDpi: o.imageDpi || null,
          title: name,
          bookmarks: !print && o.bookmarks,
          standard: print && o.color === "cmyk" && o.x4 ? "x4" : null,
          ...(print && !setup.profile ? { profile: o.profile } : {}),
        });
        done = await saveFile(`${name}.pdf`, bytes, { name: "PDF", extensions: ["pdf"] });
      }
      setBusy(null);
      if (!done) return;
      close();
      if (missing.length)
        toast(
          `Exported, but ${missing.join(", ")} ${missing.length > 1 ? "are" : "is"} not on this computer. Another font was used.`,
          true,
        );
      else toast("Exported.");
    } catch (e) {
      setBusy(null);
      setError(
        e instanceof Error ? e.message : typeof e === "string" ? e : "The export did not work.",
      );
    }
  };

  return (
    <Dialog
      open
      title="Export"
      onClose={() => !busy && close()}
      footer={
        <Button variant="primary" disabled={!!busy} onClick={() => void go()}>
          {busy ?? "Export"}
        </Button>
      }
    >
      <Kinds
        label="Format"
        value={o.format}
        options={[
          ["print", "PDF for print"],
          ["screen", "PDF for screen"],
          ["png", "PNG pictures"],
        ]}
        onChange={(format) =>
          put({
            format,
            imageDpi: format === "screen" ? 150 : 300,
            bookmarks: format === "screen",
          })
        }
      />
      <div className="export-fields">
        <Select
          label="Pages"
          value={o.which}
          options={[
            ["all", labels.length > 1 ? `All ${labels.length} pages` : "The page"],
            ["this", `Page ${labels[here]}`],
            ["some", "Some pages…"],
          ]}
          onChange={(which) => put({ which })}
        />
        {o.which === "some" && (
          <label className="field wide">
            <span>Which pages</span>
            <input
              type="text"
              placeholder="1-4, 8"
              value={o.range}
              onChange={(e) => put({ range: e.target.value })}
            />
          </label>
        )}
        {o.format === "png" ? (
          <>
            <Num
              label="Resolution"
              after="dpi"
              min={18}
              max={Math.max(18, Math.floor((MAX_PNG * 72) / Math.max(setup.w, setup.h)))}
              step={24}
              value={o.dpi}
              onChange={(v) => put({ dpi: Math.round(v) })}
            />
            <Check
              label="Leave out the paper, so that empty areas are transparent"
              checked={o.transparent}
              onChange={(transparent) => put({ transparent })}
            />
          </>
        ) : (
          <>
            {o.format === "print" && (
              <>
                <Select
                  label="Colors"
                  value={o.color}
                  options={[
                    ["cmyk", "CMYK inks"],
                    ["rgb", "RGB, converted by the printer"],
                  ]}
                  onChange={(color) => put({ color })}
                />
                {o.color === "cmyk" &&
                  (setup.profile ? (
                    <div className="field">
                      <span>Printing on</span>
                      <span>
                        {profileName({ profile: setup.profile, customProfile: doc.customProfile })}
                      </span>
                    </div>
                  ) : (
                    <PrintingOn
                      value={{ profile: o.profile, customProfile: null }}
                      screen={false}
                      open={false}
                      onChange={(profile) => profile && put({ profile })}
                    />
                  ))}
              </>
            )}
            <Select
              label="Pictures"
              value={o.imageDpi}
              options={[
                [0, "Keep full size"],
                [300, "Up to 300 ppi"],
                [150, "Up to 150 ppi"],
                [96, "Up to 96 ppi"],
              ]}
              onChange={(imageDpi) => put({ imageDpi })}
            />
            {o.format === "print" && (
              <>
                <Check
                  label={
                    setup.bleed
                      ? `Include the bleed of ${sizeLabel(setup.bleed, setup.bleed, setup.unit).split(" ×")[0]} ${setup.unit}`
                      : "Include the bleed (this document has none)"
                  }
                  checked={o.bleed}
                  onChange={(bleed) => put({ bleed })}
                />
                <Check label="Crop marks" checked={o.marks} onChange={(marks) => put({ marks })} />
                {o.color === "cmyk" && (
                  <>
                    <Check label="PDF/X-4" checked={o.x4} onChange={(x4) => put({ x4 })} />
                    <p className="note">
                      A standard for files that go to print. It tells the print shop which paper and
                      inks the colors were made for. Leave it on unless they ask for something else.
                    </p>
                  </>
                )}
              </>
            )}
            {setup.facing && (
              <Check
                label="Facing pages side by side on one sheet"
                checked={o.spreads}
                onChange={(spreads) => put({ spreads })}
              />
            )}
            {o.format === "screen" && (
              <Check
                label="Bookmarks from headings"
                checked={o.bookmarks}
                onChange={(bookmarks) => put({ bookmarks })}
              />
            )}
          </>
        )}
      </div>
      <p className="note">
        {o.format === "print"
          ? o.color === "rgb"
            ? "Fonts are included. Colors and photos stay as they are on screen, and the print shop turns them into inks."
            : "Ready for a print shop. Fonts are included, your CMYK colors keep their exact inks, and photos and RGB colors are turned into inks for this paper."
          : o.format === "screen"
            ? "For reading and sending. Links can be clicked and the file stays small."
            : `Each picture is ${px[0]} × ${px[1]} pixels.${(pages?.length ?? 0) > 1 ? " Several pages come together in one ZIP file." : ""}`}
      </p>
      {errors > 0 && (
        <button
          type="button"
          className="export-issues"
          onClick={() => {
            close();
            setLocal({ tab: "checks" });
          }}
        >
          <Icon name="error" />
          {errors === 1 ? "1 problem was found." : `${errors} problems were found.`} See the checks
        </button>
      )}
      {error && (
        <p className="note low" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
};
