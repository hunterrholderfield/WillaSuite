import { Check, Star, X } from "lucide-react";
import { labels } from "../model/library";
import type { Photo } from "../model/types";
import { mark } from "../state/actions";

export const rate = (n: number) => mark({ rating: n }, n ? `Rate ${n}` : "Clear rating");
export const flag = (n: Photo["flag"]) =>
  mark({ flag: n }, n > 0 ? "Pick" : n < 0 ? "Reject" : "Clear flag");
export const tag = (n: number) => mark({ label: n }, n ? `Label ${labels[n].name}` : "Clear label");

export function Stars({ value }: { value: number }) {
  return (
    <fieldset className="stars" aria-label="Rating">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          aria-label={n === 1 ? "1 star" : `${n} stars`}
          aria-pressed={value === n}
          className={n <= value ? "is-on" : ""}
          onClick={() => rate(value === n ? 0 : n)}
        >
          <Star aria-hidden="true" />
        </button>
      ))}
    </fieldset>
  );
}

export function Flags({ value }: { value: number }) {
  return (
    <fieldset className="flags" aria-label="Flag">
      <button
        type="button"
        className="pick"
        title="Pick (P)"
        aria-label="Pick"
        aria-pressed={value === 1}
        onClick={() => flag(value === 1 ? 0 : 1)}
      >
        <Check aria-hidden="true" />
      </button>
      <button
        type="button"
        className="reject"
        title="Reject (X)"
        aria-label="Reject"
        aria-pressed={value === -1}
        onClick={() => flag(value === -1 ? 0 : -1)}
      >
        <X aria-hidden="true" />
      </button>
    </fieldset>
  );
}

export function Labels({ value }: { value: number }) {
  return (
    <fieldset className="labels" aria-label="Color label">
      {labels.slice(1).map((l, i) => (
        <button
          key={l.name}
          type="button"
          title={`${l.name}${i < 4 ? ` (${i + 6})` : ""}`}
          aria-label={l.name}
          aria-pressed={value === i + 1}
          style={{ "--c": l.show } as React.CSSProperties}
          onClick={() => tag(value === i + 1 ? 0 : i + 1)}
        />
      ))}
    </fieldset>
  );
}
