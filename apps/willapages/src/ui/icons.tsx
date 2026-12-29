import type { ReactNode } from "react";

/** All drawn for WillaSuite on a 20 by 20 grid. Shared styles set the line. */
const ART: Record<string, ReactNode> = {
  select: <path d="M5 3l10.5 7.2-4.9.9L8 15.6z" />,
  text: <path d="M4.5 6V4h11v2M10 4v12M7.5 16h5" />,
  image: (
    <>
      <rect x="3" y="4" width="14" height="12" rx="1.500" />
      <path d="M3 13l4-4 4 4 2-2 4 4" />
    </>
  ),
  rect: <rect x="3.5" y="5" width="13" height="10" rx=".8" />,
  ellipse: <ellipse cx="10" cy="10" rx="6.8" ry="5.6" />,
  polygon: <path d="M10 3l6.2 3.500v7L10 17l-6.200-3.500v-7z" />,
  line: <path d="M4 16L16 4" />,
  table: (
    <>
      <rect x="3" y="4" width="14" height="12" rx="1.200" />
      <path d="M3 8h14M3 12h14M8.500 8v8" />
    </>
  ),
  hand: (
    <path d="M6.5 10.5V5.2a1.2 1.2 0 012.4 0V9V4a1.2 1.2 0 012.4 0v5V5a1.2 1.2 0 012.4 0v6.5c0 3.5-1.7 5.5-4.4 5.5-2.5 0-3.6-1.3-5.8-5a1.2 1.2 0 012-1.3z" />
  ),
  zoom: (
    <>
      <circle cx="8.5" cy="8.5" r="5" />
      <path d="M12.3 12.3L17 17" />
    </>
  ),
  eye: (
    <>
      <path d="M2.5 10S5.2 5.2 10 5.2 17.5 10 17.5 10 14.8 14.8 10 14.8 2.5 10 2.5 10z" />
      <circle cx="10" cy="10" r="2.2" />
    </>
  ),
  eyeOff: (
    <path d="M3 8.5c1.8 2.4 4.2 3.7 7 3.7s5.200-1.300 7-3.700M5 11l-1.300 2M10 12.200v2.400M15 11l1.300 2" />
  ),
  lock: (
    <>
      <rect x="5" y="9" width="10" height="7.500" rx="1.500" />
      <path d="M7 9V6.500a3 3 0 016 0V9" />
    </>
  ),
  unlock: (
    <>
      <rect x="5" y="9" width="10" height="7.500" rx="1.500" />
      <path d="M7 9V6.500a3 3 0 015.700-1.300" />
    </>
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
  group: (
    <>
      <rect x="3" y="3" width="8" height="8" rx="1" />
      <rect x="9" y="9" width="8" height="8" rx="1" />
    </>
  ),
  caret: <path d="M7.500 5l5 5-5 5" />,
  back: <path d="M12.500 5l-5 5 5 5" />,
  down: <path d="M6 8l4 4 4-4" />,
  link: (
    <path d="M8 12l4-4M9 6l1.500-1.500a3.200 3.200 0 014.500 4.500L13.500 10.500M11 14l-1.500 1.500A3.200 3.200 0 015 11l1.500-1.500" />
  ),
  number: <path d="M8 3.500L6.500 16.500M13.500 3.500L12 16.500M4 7.500h12.500M3.500 12.500H16" />,
  pages: (
    <>
      <path d="M10 5v11.500" />
      <path d="M10 5C8.500 3.800 6 3.500 3 3.800v11.700c3-.3 5.500 0 7 1 1.500-1 4-1.300 7-1V3.800c-3-.3-5.500 0-7 1.200z" />
    </>
  ),
  toLayer: <path d="M10 3v8M7 8l3 3 3-3M3.500 12.500l6.500 4 6.500-4" />,
  left: <path d="M3.500 3v14M6.500 6h9v3h-9zM6.500 12h5v3h-5z" />,
  center: <path d="M10 3v3M10 9v3M10 15v2M5.500 6h9v3h-9zM7.500 12h5v3h-5z" />,
  right: <path d="M16.500 3v14M4.500 6h9v3h-9zM8.500 12h5v3h-5z" />,
  top: <path d="M3 3.500h14M6 6.500v9h3v-9zM12 6.500v5h3v-5z" />,
  middle: <path d="M3 10h2M9 10h2M15 10h2M5.500 5.500v9h3v-9zM11.500 7.500v5h3v-5z" />,
  bottom: <path d="M3 16.500h14M6 4.500v9h3v-9zM12 8.500v5h3v-5z" />,
  spreadX: <path d="M3.500 3v14M16.500 3v14M8 6h4v8H8z" />,
  spreadY: <path d="M3 3.500h14M3 16.500h14M6 8h8v4H6z" />,
  turnLeft: <path d="M4 8.500h7.500a4 4 0 010 8H8M7 5.500l-3 3 3 3" />,
  turnRight: <path d="M16 8.500H8.500a4 4 0 000 8H12M13 5.500l3 3-3 3" />,
  alignLeft: <path d="M3.500 5h13M3.500 8.500h8M3.500 12h13M3.500 15.500h6" />,
  alignCenter: <path d="M3.500 5h13M6 8.500h8M3.500 12h13M7 15.500h6" />,
  alignRight: <path d="M3.500 5h13M8.500 8.500h8M3.500 12h13M10.500 15.500h6" />,
  alignJustify: <path d="M3.500 5h13M3.500 8.500h13M3.500 12h13M3.500 15.500h7" />,
  alignForce: <path d="M3.500 5h13M3.500 8.500h13M3.500 12h13M3.500 15.500h13" />,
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
  caps: (
    <path d="M2.500 15.500L6 5l3.500 10.500M3.700 12h4.600M11 15.500L14.250 5l3.250 10.500M12 12h4.400" />
  ),
  smallCaps: (
    <path d="M2.500 15.500L6.250 4.500 10 15.500M3.800 12h5M12 15.500l2.500-7 2.500 7M12.800 13.300h3.400" />
  ),
  super: (
    <path d="M3.500 6.500l6.500 9M10 6.500l-6.500 9M13 4.500c.4-1.300 3.200-1.300 3.200.5 0 1.300-3.200 2-3.200 3.500h3.500" />
  ),
  sub: (
    <path d="M3.500 4.500l6.500 9M10 4.500l-6.500 9M13 12.500c.4-1.300 3.200-1.300 3.200.5 0 1.300-3.200 2-3.200 3.500h3.500" />
  ),
  bullets: (
    <path d="M8 5.500h8.500M8 10h8.500M8 14.500h8.500M4.200 5.500h.1M4.200 10h.1M4.200 14.500h.1" />
  ),
  numbers: (
    <path d="M9 5.500h7.500M9 10h7.500M9 14.500h7.500M3.500 5l1.300-.9V8M3.500 12.500c.3-.9 2.200-.9 2.200.3 0 .8-2.200 1.600-2.200 2.900h2.400" />
  ),
  noList: <path d="M3.500 5.500h13M3.500 10h13M3.500 14.500h13" />,
  update: (
    <path d="M15.500 7.500A6 6 0 004.300 9M4.500 12.500A6 6 0 0015.700 11M15.800 3.800v3.900H12M4.200 16.200v-3.900H8" />
  ),
  clear: (
    <path d="M6 5V3.500h9V5M10.500 3.500L9 10M8.300 16H5.500M12 12l4.500 4.500M16.500 12L12 16.500" />
  ),
  warning: <path d="M10 3.500l7 12.500H3zM10 8.500v3.500M10 14h.01" />,
  error: (
    <>
      <circle cx="10" cy="10" r="6.800" />
      <path d="M10 6.500V11M10 13.500h.01" />
    </>
  ),
  ok: <path d="M4 10.500l4 4 8-9" />,
  tall: <rect x="5.500" y="3" width="9" height="14" rx="1" />,
  wide: <rect x="3" y="5.500" width="14" height="9" rx="1" />,
  drop: <path d="M10 3s5 5.300 5 8.700a5 5 0 01-10 0C5 8.300 10 3 10 3z" />,
};
export const Icon = ({ name }: { name: string }) => (
  <svg viewBox="0 0 20 20" className="icon" aria-hidden="true">
    {ART[name]}
  </svg>
);
