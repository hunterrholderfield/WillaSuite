import { useEffect, useMemo, useState } from "react";
import { loadFonts } from "../../engine/compositor";
import { addAdjustment, addSolid, addTitle } from "../../state/actions";
import { useSequence } from "../../state/store";
import { ColorField, Icon } from "../controls";
import { grab } from "./parts";
import { Sample } from "./Sample";
import { placeTitle, titleSample } from "./samples";
import { READY_TITLES, type ReadyTitle, sizeTitle } from "./titles";

function TitleCard({ ready, version }: { ready: ReadyTitle; version: number }) {
  const seq = useSequence();
  // Text is measured again once fonts load.
  const sample = useMemo(() => titleSample(ready.title, ready.spot), [ready, version]);
  const title = sizeTitle(ready.title, seq);
  const { x, y } = placeTitle(seq, title, ready.spot);
  const item = { type: "title" as const, name: ready.name, title, place: { x, y } };
  return (
    <button
      type="button"
      className="card"
      {...grab(item, ready.name, () => addTitle(title, ready.name, { x, y }))}
    >
      <Sample seq={sample.seq} part={sample.part} still={45} play={[0, 45]} version={version} />
      <span>{ready.name}</span>
    </button>
  );
}

export function TitlesPanel() {
  const [version, setVersion] = useState(0);
  const [color, setColor] = useState("#4A2B5C");
  useEffect(() => {
    let live = true;
    const all = titleSample(READY_TITLES[0].title, {}).seq;
    all.video[1].clips = READY_TITLES.flatMap(
      (r) => titleSample(r.title, r.spot).seq.video[1].clips,
    );
    loadFonts(all).then(() => live && setVersion(1));
    return () => {
      live = false;
    };
  }, []);

  return (
    <div className="scroll">
      <p className="note hint">Click to add at the playhead, or drag to the timeline.</p>
      <div className="cards">
        {READY_TITLES.map((r) => (
          <TitleCard key={r.name} ready={r} version={version} />
        ))}
      </div>
      <h3 className="group">Fills</h3>
      <div className="line-item">
        <button
          type="button"
          className="fill-item"
          {...grab({ type: "solid", color }, "Solid color", () => addSolid(color))}
        >
          <i className="swatch" style={{ background: color }} />
          <span>
            <b>Solid color</b>
            <small>A flat color that fills the picture</small>
          </span>
        </button>
        <ColorField value={color} onChange={setColor} label="Solid color" />
      </div>
      <button
        type="button"
        className="fill-item"
        {...grab({ type: "adjust" }, "Adjustment layer", addAdjustment)}
      >
        <i className="swatch">
          <Icon name="adjust" />
        </i>
        <span>
          <b>Adjustment layer</b>
          <small>Its effects change every track below it</small>
        </span>
      </button>
    </div>
  );
}
