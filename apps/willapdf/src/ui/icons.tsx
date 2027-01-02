import type { ReactNode } from "react";

/** All drawn for WillaSuite on a 20 by 20 grid. Shared styles set the line. */
const ART: Record<string, ReactNode> = {
  select: <path d="M5 3l10.5 7.2-4.9.9L8 15.6z" />,
  text: <path d="M4.5 6V4h11v2M10 4v12M7.5 16h5" />,
  rect: <rect x="3.5" y="5" width="13" height="10" rx=".8" />,
  ellipse: <ellipse cx="10" cy="10" rx="6.8" ry="5.6" />,
  line: <path d="M4 16L16 4" />,
  hand: (
    <path d="M6.5 10.5V5.2a1.2 1.2 0 012.4 0V9V4a1.2 1.2 0 012.4 0v5V5a1.2 1.2 0 012.4 0v6.5c0 3.5-1.7 5.5-4.4 5.5-2.5 0-3.6-1.3-5.8-5a1.2 1.2 0 012-1.3z" />
  ),
  plus: <path d="M10 4v12M4 10h12" />,
  close: <path d="M5.500 5.500l9 9M14.500 5.500l-9 9" />,
  trash: <path d="M4 6h12M8 6V4h4v2M5.500 6l.8 10.500h7.400L14.500 6" />,
  copy: (
    <>
      <rect x="7" y="7" width="9.500" height="9.500" rx="1.500" />
      <path d="M13 7V5a1.500 1.500 0 00-1.500-1.500H5A1.500 1.500 0 003.500 5v6.500A1.500 1.500 0 005 13h2" />
    </>
  ),
  caret: <path d="M7.500 5l5 5-5 5" />,
  back: <path d="M12.500 5l-5 5 5 5" />,
  down: <path d="M6 8l4 4 4-4" />,
  turnLeft: (
    <path
      d="M8 9.500h8.500V17H8zM4 12.500C3 8 6 4.500 11 4.500M8.500 2L11.200 4.500 8.700 7"
      transform="matrix(-1 0 0 1 20 0)"
    />
  ),
  turnRight: (
    <path d="M8 9.500h8.500V17H8zM4 12.500C3 8 6 4.500 11 4.500M8.500 2L11.200 4.500 8.700 7" />
  ),
  alignLeft: <path d="M3.500 5h13M3.500 8.500h8M3.500 12h13M3.500 15.500h6" />,
  alignCenter: <path d="M3.500 5h13M6 8.500h8M3.500 12h13M7 15.500h6" />,
  alignRight: <path d="M3.500 5h13M8.500 8.500h8M3.500 12h13M10.500 15.500h6" />,
  bold: (
    <path
      d="M6.500 4h4.200a2.900 2.900 0 010 5.800H6.500zM6.500 9.800h5a3.100 3.100 0 010 6.200h-5z"
      strokeWidth="2.200"
    />
  ),
  italic: <path d="M8.500 4h5M6.500 16h5M11.500 4l-3 12" />,
  underline: <path d="M6 3.500v6a4 4 0 008 0v-6M5 16.500h10" />,
  strike: (
    <path d="M13.500 6C13 4.700 11.700 4 10 4 8 4 6.500 5 6.500 6.700c0 3 7 2.300 7 6 0 2-1.500 3.300-3.700 3.300-2 0-3.400-1-3.800-2.600M3.500 10.200h13" />
  ),
  warning: <path d="M10 3.500l7 12.500H3zM10 8.500v3.500M10 14h.01" />,
  error: (
    <>
      <circle cx="10" cy="10" r="6.800" />
      <path d="M10 6.500V11M10 13.500h.01" />
    </>
  ),
  ok: <path d="M4 10.500l4 4 8-9" />,
  lock: (
    <>
      <rect x="5" y="9" width="10" height="7.500" rx="1.500" />
      <path d="M7 9V6.500a3 3 0 016 0V9" />
    </>
  ),
  update: (
    <path d="M15.500 7.500A6 6 0 004.300 9M4.500 12.500A6 6 0 0015.700 11M15.800 3.800v3.900H12M4.200 16.200v-3.900H8" />
  ),
  highlight: (
    <>
      <path d="M12.5 3.500l4 4-7 7H5.500v-4z" />
      <path d="M3.500 17h13" strokeWidth="2.600" strokeOpacity="0.45" />
    </>
  ),
  note: (
    <path d="M4.500 3.500h11A1.500 1.500 0 0117 5v7a1.500 1.500 0 01-1.500 1.500H10L6.500 17v-3.500h-2A1.500 1.500 0 013 12V5a1.500 1.500 0 011.500-1.500zM6.500 7h7M6.500 10h4.500" />
  ),
  ink: (
    <path d="M3 13.500c2-6 4.500-9 6-8.200s-2.500 7.600-.8 8.300c1.700.6 2.800-4 4.400-3.700 1.200.3-.5 3.400.8 3.800.9.300 2-.7 3.600-2.200" />
  ),
  arrow: <path d="M4 16L16 4M9 4h7v7" />,
  stamp: (
    <>
      <path d="M8.200 11c.5-2-1.200-3.200-1.200-5a3 3 0 016 0c0 1.800-1.700 3-1.200 5M4 14.500V13a2 2 0 012-2h8a2 2 0 012 2v1.500z" />
      <path d="M4.500 17h11" />
    </>
  ),
  content: (
    <>
      <path d="M3.500 6V4h9v2M8 4v9M6 13h3.500" />
      <path d="M16.800 9.800l-5 5-.6 2.200 2.200-.6 5-5" />
    </>
  ),
  picture: (
    <>
      <rect x="3" y="4" width="14" height="12" rx="1.500" />
      <circle cx="7" cy="8" r="1.200" />
      <path d="M3.500 14.500l4-3.500 2.500 2 3-3.500 3.800 4" />
    </>
  ),
  redact: (
    <>
      <path d="M3.500 5h13M3.500 15h8" />
      <rect x="3.500" y="8" width="13" height="4" rx=".6" fill="currentColor" />
    </>
  ),
  signature: (
    <path d="M3 12.500c3-1 6-5.500 5-8S4.500 6 5.500 10s3 3 4.200.5c.3 2 1 2.500 2.200 1 .5 1.300 1.500 1.500 2.600.3M3 16.500h14" />
  ),
  initials: <path d="M4 13V5M4 13h4M10 13l3-8 3 8M11 10.500h4M3 16.500h14" />,
  tick: <path d="M4 10.500l4 4 8-9" />,
  cross: <path d="M5 5l10 10M15 5L5 15" />,
  dot: <circle cx="10" cy="10" r="3.500" fill="currentColor" />,
  date: (
    <>
      <rect x="3.500" y="4.500" width="13" height="12" rx="1.500" />
      <path d="M3.500 8.500h13M7 3v3M13 3v3" />
    </>
  ),
  seal: (
    <>
      <circle cx="10" cy="8" r="4.500" />
      <path d="M7.200 11.700L6 17l4-2 4 2-1.200-5.300M8 8l1.500 1.500L12 6.800" />
    </>
  ),
  "field-text": (
    <>
      <rect x="3" y="6" width="14" height="8" rx="1" />
      <path d="M6 8.500v3" />
    </>
  ),
  "field-check": (
    <>
      <rect x="4" y="4" width="12" height="12" rx="1.500" />
      <path d="M7 10l2.300 2.300L13.500 7.500" />
    </>
  ),
  "field-choice": (
    <>
      <rect x="3" y="6" width="14" height="8" rx="1" />
      <path d="M11.500 9l1.500 1.700L14.500 9M5.500 10h3.500" />
    </>
  ),
  pages: (
    <>
      <rect x="6.500" y="3" width="10" height="12" rx="1" />
      <path d="M13.500 17h-9a1 1 0 01-1-1V6" />
    </>
  ),
  outline: <path d="M3.500 5h13M7 10h9.500M7 15h9.500M3.500 10h.1M3.500 15h.1" />,
  search: (
    <>
      <circle cx="8.500" cy="8.500" r="5" />
      <path d="M12.300 12.300L17 17" />
    </>
  ),
  insert: <path d="M5 3h6.500L15 6.500V9M5 3v14h5M11.500 3v3.500H15M14.500 12v5M12 14.500h5" />,
  blank: <path d="M5 3h6.500L15 6.500V17H5zM11.500 3v3.500H15" />,
  extract: <path d="M11 3H5v14h10v-5M11.500 8.500L17 3M12.500 3H17v4.500" />,
};
export const Icon = ({ name }: { name: string }) => (
  <svg viewBox="0 0 20 20" className="icon" aria-hidden="true">
    {ART[name]}
  </svg>
);
