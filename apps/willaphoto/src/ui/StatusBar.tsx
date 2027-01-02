import { Button } from "@willasuite/ui";
import { host } from "../host";
import { set, useApp } from "../state/store";

/** Work that takes a while. Gone when there is none. */
export function StatusBar() {
  const works = useApp((s) => s.works),
    exporting = useApp((s) => s.exporting),
    lines = [
      ...works.map((w) => ({
        key: `w${w.id}`,
        label: w.label,
        done: w.done,
        total: w.total,
        stop: () => void host.stopWork(),
      })),
      ...(exporting
        ? [
            {
              key: "export",
              label: exporting.stop ? "Stopping after this photo" : "Exporting",
              done: exporting.done,
              total: exporting.total,
              stop: () => set({ exporting: { ...exporting, stop: true } }),
            },
          ]
        : []),
    ];
  if (!lines.length) return null;
  return (
    <footer className="status" role="status">
      {lines.map((l) => (
        <div key={l.key}>
          <span>{l.label}</span>
          <progress max={l.total || 1} value={l.done} aria-label={l.label} />
          <span>
            {l.done} of {l.total}
          </span>
          <Button variant="plain" onClick={l.stop}>
            Stop
          </Button>
        </div>
      ))}
    </footer>
  );
}
