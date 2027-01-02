import { IconButton } from "@willasuite/ui";
import { ArrowDownNarrowWide, ArrowUpNarrowWide, ListFilter, Search, Star, X } from "lucide-react";
import { useMemo, useState } from "react";
import { isOpen, kindsOf, labels, type SortBy } from "../../model/library";
import type { Filter } from "../../model/types";
import { clearFilter, keep, setFilter } from "../../state/actions";
import { everyPhoto, useApp, visible } from "../../state/store";
import { Select } from "../controls";

/** Every way to narrow down photos. Smart albums use it too. */
export function FilterFields({
  filter: f,
  onChange,
}: {
  filter: Filter;
  onChange: (part: Partial<Filter>) => void;
}) {
  const photos = useApp(everyPhoto),
    cameras = useMemo(() => kindsOf(photos, "camera"), [photos]),
    lenses = useMemo(() => kindsOf(photos, "lens"), [photos]),
    any = (word: string, list: string[]) => [
      { value: "", label: word },
      ...list.map((value) => ({ value, label: value })),
    ];
  return (
    <div className="filters">
      <fieldset className="stars small" aria-label="At least this many stars">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            aria-label={`${n} stars or more`}
            aria-pressed={f.rating === n}
            className={n <= f.rating ? "is-on" : ""}
            onClick={() => onChange({ rating: f.rating === n ? 0 : n })}
          >
            <Star aria-hidden="true" />
          </button>
        ))}
      </fieldset>
      <fieldset className="labels" aria-label="Color labels">
        {labels.slice(1).map((l, i) => (
          <button
            key={l.name}
            type="button"
            aria-label={`${l.name} label`}
            aria-pressed={f.labels.includes(i + 1)}
            style={{ "--c": l.show } as React.CSSProperties}
            onClick={() =>
              onChange({
                labels: f.labels.includes(i + 1)
                  ? f.labels.filter((x) => x !== i + 1)
                  : [...f.labels, i + 1],
              })
            }
          />
        ))}
      </fieldset>
      <Select
        hidden
        label="Flag"
        value={f.flag}
        options={[
          { value: "any", label: "Any flag" },
          { value: "picked", label: "Picked" },
          { value: "unmarked", label: "Not decided" },
          { value: "kept", label: "Not rejected" },
          { value: "rejected", label: "Rejected" },
        ]}
        onChange={(flag) => onChange({ flag })}
      />
      <Select
        hidden
        label="Kind of file"
        value={f.kind}
        options={[
          { value: "any", label: "Any file" },
          { value: "raw", label: "RAW" },
          { value: "other", label: "JPEG and others" },
        ]}
        onChange={(kind) => onChange({ kind })}
      />
      <Select
        hidden
        label="Edited"
        value={f.edited}
        options={[
          { value: "any", label: "Edited or not" },
          { value: "yes", label: "Edited" },
          { value: "no", label: "Not edited" },
        ]}
        onChange={(edited) => onChange({ edited })}
      />
      {cameras.length > 0 && (
        <Select
          hidden
          label="Camera"
          value={f.camera}
          options={any("Any camera", cameras)}
          onChange={(camera) => onChange({ camera })}
        />
      )}
      {lenses.length > 0 && (
        <Select
          hidden
          label="Lens"
          value={f.lens}
          options={any("Any lens", lenses)}
          onChange={(lens) => onChange({ lens })}
        />
      )}
      <label className="date">
        From
        <input type="date" value={f.from} onChange={(e) => onChange({ from: e.target.value })} />
      </label>
      <label className="date">
        To
        <input type="date" value={f.to} onChange={(e) => onChange({ to: e.target.value })} />
      </label>
    </div>
  );
}

export function FilterBar() {
  const filter = useApp((s) => s.filter),
    { sort, size } = useApp((s) => s.settings),
    shown = useApp((s) => visible(s).length),
    picked = useApp((s) => s.selected.length),
    open = isOpen(filter),
    [more, setMore] = useState(false),
    wide = more || !isOpen({ ...filter, text: "" });
  return (
    <div className="filterbar">
      <div className="filterbar-main">
        <label className="search">
          <Search aria-hidden="true" />
          <input
            id="search"
            type="text"
            placeholder="Search names, keywords, cameras, dates"
            aria-label="Search"
            value={filter.text}
            onChange={(e) => setFilter({ text: e.target.value })}
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              setFilter({ text: "" });
              e.currentTarget.blur();
            }}
          />
        </label>
        <IconButton label="Filter" pressed={wide} onClick={() => setMore(!wide)}>
          <ListFilter />
        </IconButton>
        {!open && (
          <IconButton
            label="Show everything again"
            onClick={() => {
              clearFilter();
              setMore(false);
            }}
          >
            <X />
          </IconButton>
        )}
        <span className="count">
          {shown === 1 ? "1 photo" : `${shown.toLocaleString()} photos`}
          {picked > 1 && `, ${picked} selected`}
        </span>
        <Select
          hidden
          label="Sort by"
          value={sort.by}
          options={
            [
              { value: "taken", label: "Date taken" },
              { value: "added", label: "Date added" },
              { value: "name", label: "Name" },
              { value: "rating", label: "Stars" },
            ] satisfies { value: SortBy; label: string }[]
          }
          onChange={(by) => keep("sort", { ...sort, by })}
        />
        <IconButton
          label={sort.down ? "Last first" : "First first"}
          onClick={() => keep("sort", { ...sort, down: !sort.down })}
        >
          {sort.down ? <ArrowDownNarrowWide /> : <ArrowUpNarrowWide />}
        </IconButton>
        <input
          type="range"
          className="size"
          aria-label="Size of the photos"
          min={90}
          max={420}
          step={10}
          value={size}
          onChange={(e) => keep("size", Number(e.target.value))}
        />
      </div>
      {wide && <FilterFields filter={filter} onChange={setFilter} />}
    </div>
  );
}
