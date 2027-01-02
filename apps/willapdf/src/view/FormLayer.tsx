/** The questions of a form, as fields to fill in. */
import { memo, useEffect, useState } from "react";
import { boxFrom } from "../model/geometry";
import { boxToView } from "../model/marks";
import type { FieldValue, Matrix, Page } from "../model/types";
import { edit, useStore } from "../state/store";
import { originalPage } from "./sources";

interface Widget {
  id: string;
  subtype: string;
  rect: number[];
  rotation?: number;
  fieldName?: string;
  fieldType?: string;
  fieldValue?: unknown;
  alternativeText?: string;
  checkBox?: boolean;
  radioButton?: boolean;
  pushButton?: boolean;
  buttonValue?: string;
  exportValue?: string;
  options?: { exportValue: string; displayValue: string }[];
  combo?: boolean;
  multiSelect?: boolean;
  multiLine?: boolean;
  comb?: boolean;
  maxLen?: number;
  password?: boolean;
  readOnly?: boolean;
  required?: boolean;
  hidden?: boolean;
  noView?: boolean;
  textAlignment?: number | null;
  defaultAppearanceData?: { fontSize?: number };
}
const answer = (src: string, name: string, value: FieldValue) =>
  edit(
    (d) => ({ ...d, fields: { ...d.fields, [src]: { ...d.fields[src], [name]: value } } }),
    `field-${src}-${name}`,
  );
const Question = ({ w, src, view }: { w: Widget; src: string; view: Matrix }) => {
  const name = w.fieldName ?? "";
  const given = useStore((s) => s.doc.fields[src]?.[name]);
  const [x0, y0, x1, y1] = w.rect;
  const box = boxFrom({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, w.rotation ?? 0);
  const label = w.alternativeText || name;
  const size =
    w.defaultAppearanceData?.fontSize ||
    (w.multiLine ? 12 : Math.max(5, Math.min(12, box.h * 0.66)));
  const style = {
    width: box.w,
    height: box.h,
    transform: `matrix(${boxToView(box, view).join()})`,
    fontSize: size,
    textAlign: (["left", "center", "right"] as const)[w.textAlignment ?? 0],
  };
  const common = {
    className: "question",
    "aria-label": label,
    title: label,
    disabled: w.readOnly,
    required: w.required,
    style,
  };
  if (w.checkBox || w.radioButton) {
    const on = (w.radioButton ? w.buttonValue : w.exportValue) ?? "Yes";
    const value = given ?? (typeof w.fieldValue === "string" ? w.fieldValue : "");
    const checked = value === on;
    return (
      <input
        {...common}
        type={w.checkBox ? "checkbox" : "radio"}
        className={`question tick${w.radioButton ? " round" : ""}`}
        name={w.radioButton ? `${src}/${name}` : undefined}
        checked={checked}
        onChange={() => answer(src, name, checked && w.checkBox ? "" : on)}
      />
    );
  }
  if (w.fieldType === "Ch") {
    const old = Array.isArray(w.fieldValue)
      ? (w.fieldValue as string[])
      : w.fieldValue
        ? [String(w.fieldValue)]
        : [];
    const value = given === undefined ? old : Array.isArray(given) ? given : [String(given)];
    return (
      <select
        {...common}
        multiple={w.multiSelect}
        size={w.combo ? undefined : 2}
        value={w.multiSelect ? value : (value[0] ?? "")}
        onChange={(e) => {
          const picked = [...e.target.selectedOptions].map((o) => o.value);
          answer(src, name, w.multiSelect ? picked : picked[0]);
        }}
      >
        {!w.multiSelect && <option value="" />}
        {w.options?.map((o) => (
          <option key={o.exportValue} value={o.displayValue}>
            {o.displayValue}
          </option>
        ))}
      </select>
    );
  }
  const value = String(
    given ?? (Array.isArray(w.fieldValue) ? w.fieldValue.join("\n") : (w.fieldValue ?? "")),
  );
  const text = {
    ...common,
    value,
    maxLength: w.maxLen || undefined,
    onChange: (e: { target: { value: string } }) => answer(src, name, e.target.value),
  };
  if (w.multiLine) return <textarea {...text} />;
  // Forms with one little box per letter spread the letters out.
  const spread = w.comb && w.maxLen ? box.w / w.maxLen : 0;
  return (
    <input
      {...text}
      type={w.password ? "password" : "text"}
      style={
        spread
          ? {
              ...style,
              fontFamily: '"WillaPDF Mono"',
              letterSpacing: spread - size * 0.6,
              paddingLeft: (spread - size * 0.6) / 2,
            }
          : style
      }
    />
  );
};
export const FormLayer = memo(
  ({ page, view, active }: { page: Page; view: Matrix; active: boolean }) => {
    const [widgets, setWidgets] = useState<Widget[]>([]);
    useEffect(() => {
      let off = false;
      void originalPage(page)
        .then((p) => p?.getAnnotations({ intent: "display" }))
        .then((list) => {
          if (off || !list) return;
          setWidgets(
            (list as Widget[]).filter(
              (w) =>
                w.subtype === "Widget" &&
                w.fieldName &&
                !w.hidden &&
                !w.noView &&
                !w.pushButton &&
                w.fieldType !== "Sig",
            ),
          );
        })
        .catch(() => {});
      return () => {
        off = true;
      };
    }, [page.src, page.index]);
    const { src } = page;
    if (!src || !widgets.length) return null;
    return (
      <div className={`form${active ? "" : " still"}`}>
        {widgets.map((w) => (
          <Question key={w.id} w={w} src={src} view={view} />
        ))}
      </div>
    );
  },
);
