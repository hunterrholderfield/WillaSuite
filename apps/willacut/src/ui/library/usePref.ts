import { useState } from "react";

/** A choice about the interface that is remembered on this computer. */
export function usePref<T extends string>(name: string, first: T): [T, (v: T) => void] {
  const key = `willacut.${name}`;
  const [value, setValue] = useState<T>(() => (localStorage.getItem(key) as T | null) ?? first);
  return [
    value,
    (v) => {
      localStorage.setItem(key, v);
      setValue(v);
    },
  ];
}
