import { useEffect, useRef } from "react";
import { onPreviewFrame, previewCanvas } from "../../engine/preview";
import { drawScope, type ScopeKind } from "../../engine/scopes";
import { useStore } from "../../state/store";
import { Select } from "../controls";
import { usePref } from "../library/usePref";
import { fitCanvas } from "../viewer/wave";

const KINDS: [ScopeKind, string][] = [
  ["waveform", "Waveform"],
  ["parade", "RGB parade"],
  ["vectorscope", "Vectorscope"],
  ["histogram", "Histogram"],
];

function Scope({ kind }: { kind: ScopeKind }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    let raf = 0;
    const draw = () => {
      // Frames can arrive faster than the screen shows them.
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const picture = previewCanvas();
        fitCanvas(canvas);
        if (picture?.width) drawScope(kind, picture, canvas);
      });
    };
    draw();
    const stop = onPreviewFrame(draw);
    const watch = new ResizeObserver(draw);
    watch.observe(canvas);
    return () => {
      cancelAnimationFrame(raf);
      stop();
      watch.disconnect();
    };
  }, [kind]);
  return (
    <canvas
      ref={ref}
      role="img"
      aria-label={`${KINDS.find(([k]) => k === kind)![1]} of the picture`}
    />
  );
}

export function Scopes() {
  const [first, setFirst] = usePref<ScopeKind>("scope-1", "waveform");
  const [second, setSecond] = usePref<ScopeKind | "none">("scope-2", "none");
  const clip = useStore((s) => s.viewer === "source");
  return (
    <div className="scopes">
      <div className="scope">
        <Select label="First scope" value={first} options={KINDS} onChange={setFirst} />
        <Scope kind={first} />
      </div>
      <div className={second === "none" ? "scope none" : "scope"}>
        <Select
          label="Second scope"
          value={second}
          options={[["none", "No second scope"], ...KINDS]}
          onChange={setSecond}
        />
        {second !== "none" && <Scope kind={second} />}
      </div>
      {clip && <p className="note">Scopes measure the sequence, not the clip viewer.</p>}
    </div>
  );
}
