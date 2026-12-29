import type { ReactNode } from "react";

/** Drawn for WillaSound on a 20 by 20 grid. */
const ART = {
  plus: <path d="M10 4v12M4 10h12" />,
  minus: <path d="M4 10h12" />,
  close: <path d="M5.5 5.5l9 9M14.5 5.5l-9 9" />,
  power: <path d="M10 3.5v6M6.3 6a5.7 5.7 0 107.4 0" />,
  caret: <path d="M7.5 5l5 5-5 5" />,
  grip: <path d="M7.5 5v.01M12.5 5v.01M7.5 10v.01M12.5 10v.01M7.5 15v.01M12.5 15v.01" />,
  more: <path d="M5 10v.01M10 10v.01M15 10v.01" />,
  taller: <path d="M4 3.5h12M4 16.5h12M10 6v8M7.5 8L10 5.8 12.5 8M7.5 12l2.5 2.2 2.5-2.2" />,
  shorter: <path d="M4 10h12M10 2v5.5M7.8 5.7L10 7.7l2.2-2M10 18v-5.5M7.8 14.3l2.2-2 2.2 2" />,
  bus: (
    <path d="M3.5 4.5c4 0 4 5.5 8 5.5M3.5 15.5c4 0 4-5.5 8-5.5M3.5 10H16M13.5 7.5L16 10l-2.5 2.5" />
  ),
} satisfies Record<string, ReactNode>;

export const Icon = ({ name }: { name: keyof typeof ART }) => (
  <svg className="mx-icon" viewBox="0 0 20 20" aria-hidden="true">
    {ART[name]}
  </svg>
);
