import { memo, useEffect, useRef, useState } from "react";
import {
  type CaptionFormat,
  parseCaptions,
  splitCaption,
  writeCaptions,
} from "../../core/captions";
import { FONTS } from "../../core/factory";
import type { Caption, CaptionStyle, Rate } from "../../core/types";
import { confirmBox, pickFiles, pickSavePath, writeWhole } from "../../engine/files";
import { addCaption, patchCaption, removeCaption } from "../../state/actions";
import {
  activeSequence,
  edit,
  endGesture,
  get,
  notify,
  setFrame,
  useSequence,
  useStore,
} from "../../state/store";
import {
  Check,
  ColorField,
  Icon,
  IconButton,
  NumberField,
  Section,
  Select,
  TimeField,
} from "../controls";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function importCaptions() {
  try {
    const [file] = await pickFiles([{ name: "Captions", extensions: ["srt", "vtt"] }], false);
    if (!file) return;
    const bytes = await file.read(0, file.size);
    // Old subtitle files are often saved in the Windows Western encoding.
    let text = new TextDecoder(
      bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : "utf-8",
    ).decode(bytes);
    if (text.includes("\uFFFD")) text = new TextDecoder("windows-1252").decode(bytes);
    const seq = activeSequence(get().project);
    const list = parseCaptions(text, seq.rate);
    const old = seq.captions.length;
    if (
      old &&
      !(await confirmBox(
        `Replace the ${old === 1 ? "caption" : `${old} captions`} in this sequence with the ones from ${file.name}?`,
      ))
    )
      return;
    edit((_p, s) => {
      s.captions = list;
    });
    notify(`Added ${list.length === 1 ? "1 caption" : `${list.length} captions`}.`);
  } catch (e) {
    notify(message(e), true);
  }
}

async function exportCaptions(format: CaptionFormat) {
  const seq = activeSequence(get().project);
  try {
    const path = await pickSavePath(`${seq.name}.${format}`, {
      name: format === "srt" ? "SRT captions" : "WebVTT captions",
      extensions: [format],
    });
    if (!path) return;
    const text = writeCaptions(seq.captions, seq.rate, format);
    await writeWhole(path, new TextEncoder().encode(text), "text/plain");
    notify("Captions saved.");
  } catch (e) {
    notify(`The captions could not be saved. ${message(e)}`, true);
  }
}

/** Where the text cursor last was, so that a click on Split can use it. */
let caret: { id: string; at: number } | null = null;

function split(c: Caption) {
  const at = caret?.id === c.id ? caret.at : undefined;
  const parts = splitCaption(c, { caret: at, frame: get().frame });
  if (!parts) return notify("This caption is too short to split.", true);
  edit((_p, s) => {
    const i = s.captions.findIndex((x) => x.id === c.id);
    if (i >= 0) s.captions.splice(i, 1, ...parts);
  });
}

function mergeNext(c: Caption) {
  edit((_p, s) => {
    const i = s.captions.findIndex((x) => x.id === c.id);
    const next = s.captions[i + 1];
    if (i < 0 || !next) return;
    s.captions[i].end = Math.max(s.captions[i].end, next.end);
    s.captions[i].text = `${s.captions[i].text}\n${next.text}`.trim();
    s.captions.splice(i + 1, 1);
  });
}

const Row = memo(function Row(p: { c: Caption; rate: Rate; now: boolean; last: boolean }) {
  const { c, rate } = p;
  const row = useRef<HTMLLIElement>(null);
  useEffect(() => {
    // Follows playback, but never moves the list while someone is typing in it.
    if (p.now && !row.current?.parentElement?.contains(document.activeElement))
      row.current?.scrollIntoView({ block: "nearest" });
  }, [p.now]);
  return (
    <li ref={row} className={p.now ? "cap now" : "cap"} aria-current={p.now}>
      <div className="cap-top">
        <button
          type="button"
          className="icon"
          aria-label="Go to caption"
          title="Go to caption"
          onClick={() => setFrame(c.start)}
        >
          <Icon name="play" />
        </button>
        <TimeField
          rate={rate}
          frame={c.start}
          label="Starts"
          onChange={(f) => patchCaption(c.id, { start: Math.max(0, Math.min(f, c.end - 1)) })}
        />
        <TimeField
          rate={rate}
          frame={c.end}
          label="Ends"
          onChange={(f) => patchCaption(c.id, { end: Math.max(f, c.start + 1) })}
        />
        <span className="quiet">
          <IconButton
            icon="split"
            label="Split at the text cursor or playhead"
            onClick={() => split(c)}
          />
          <IconButton
            icon="merge"
            label="Join with the next caption"
            disabled={p.last}
            onClick={() => mergeNext(c)}
          />
          <IconButton icon="trash" label="Delete caption" onClick={() => removeCaption(c.id)} />
        </span>
      </div>
      <textarea
        aria-label="Caption text"
        rows={c.text.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 38)), 0)}
        placeholder="Type the caption"
        value={c.text}
        onFocus={() => {
          if (!p.now) setFrame(c.start);
        }}
        onSelect={(e) => {
          caret = { id: c.id, at: e.currentTarget.selectionStart };
        }}
        onChange={(e) => patchCaption(c.id, { text: e.target.value }, `caption-${c.id}`)}
        onBlur={endGesture}
        onKeyDown={(e) => e.stopPropagation()}
      />
    </li>
  );
});

function Style({ style }: { style: CaptionStyle }) {
  const patch = (p: Partial<CaptionStyle>, merge?: string) =>
    edit((_p, s) => {
      Object.assign(s.captionStyle, p);
    }, merge);
  return (
    <Section title="Caption style">
      <Check checked={style.show} onChange={(show) => patch({ show })}>
        Show on the picture
      </Check>
      <div className="field">
        <span>Font</span>
        <Select
          label="Caption font"
          value={style.font}
          options={FONTS.map((f) => [f.family, f.label])}
          onChange={(font) => patch({ font })}
        />
      </div>
      <div className="field">
        <span>Size</span>
        <NumberField
          label="Caption size"
          value={style.size}
          min={8}
          max={400}
          unit="px"
          onChange={(size) => patch({ size }, "caption-size")}
        />
      </div>
      <div className="field">
        <span>From the bottom</span>
        <NumberField
          label="Distance from the bottom"
          value={style.bottom}
          min={0}
          max={90}
          step={0.5}
          unit="%"
          onChange={(bottom) => patch({ bottom }, "caption-bottom")}
        />
      </div>
      <div className="field">
        <span>Text</span>
        <ColorField
          label="Caption color"
          value={style.color}
          onChange={(color) => patch({ color }, "caption-color")}
        />
      </div>
      <div className="field">
        <span>Background</span>
        <ColorField
          label="Caption background"
          value={style.background}
          onChange={(background) => patch({ background }, "caption-background")}
        />
      </div>
    </Section>
  );
}

export function CaptionsPanel() {
  const seq = useSequence();
  const list = seq.captions;
  const [format, setFormat] = useState<CaptionFormat>("srt");
  // Changes only when another caption is reached, not on every frame.
  const now = useStore(
    (s) =>
      activeSequence(s.project).captions.find((c) => s.frame >= c.start && s.frame < c.end)?.id ??
      null,
  );
  return (
    <>
      <div className="bar">
        <button type="button" className="small-button" onClick={addCaption}>
          <Icon name="plus" />
          Add at playhead
        </button>
        <span className="gap" />
        <IconButton icon="import" label="Import SRT or VTT" onClick={importCaptions} />
        <Select
          label="Format to save captions in"
          value={format}
          options={[
            ["srt", "SRT"],
            ["vtt", "VTT"],
          ]}
          onChange={setFormat}
        />
        <IconButton
          icon="export"
          label={`Save as ${format.toUpperCase()}`}
          disabled={!list.length}
          onClick={() => exportCaptions(format)}
        />
      </div>
      <div className="scroll">
        <Style style={seq.captionStyle} />
        {list.length ? (
          <ol className="caps">
            {list.map((c, i) => (
              <Row
                key={c.id}
                c={c}
                rate={seq.rate}
                now={c.id === now}
                last={i === list.length - 1}
              />
            ))}
          </ol>
        ) : (
          <p className="note empty">
            No captions yet. Add one at the playhead, or import an SRT or VTT file.
          </p>
        )}
      </div>
    </>
  );
}
