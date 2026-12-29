import type { ReactNode } from "react";

/** All drawn for WillaDraw on a 20 by 20 grid. Shared styles set the line. */
const ART: Record<string, ReactNode> = {
  select: <path d="M5 3l10.5 7.2-4.9.9L8 15.6z" />,
  nodes: (
    <>
      <path d="M4.5 15.5C5 8 9 5 15.5 4.5" />
      <rect x="2.5" y="13.5" width="4" height="4" rx=".6" />
      <rect x="13.5" y="2.5" width="4" height="4" rx=".6" />
    </>
  ),
  pen: (
    <>
      <path d="M12.8 3l4.2 4.2-2 1.2-1.6 5.2L4 16l2.4-9.4 5.2-1.6z" />
      <path d="M4 16l5-5" />
    </>
  ),
  pencil: (
    <>
      <path d="M13.5 3.5l3 3L7 16l-4 1 1-4z" />
      <path d="M11.5 5.5l3 3" />
    </>
  ),
  line: <path d="M4 16L16 4" />,
  rect: <rect x="3.5" y="5" width="13" height="10" rx=".8" />,
  ellipse: <ellipse cx="10" cy="10" rx="6.8" ry="5.6" />,
  polygon: <path d="M10 3l6.2 3.5v7L10 17l-6.2-3.5v-7z" />,
  star: <path d="M10 2.8l2.2 4.7 5 .6-3.7 3.5 1 5L10 14.1l-4.5 2.5 1-5L2.8 8.1l5-.6z" />,
  text: <path d="M4.5 6V4h11v2M10 4v12M7.5 16h5" />,
  gradient: (
    <>
      <rect x="3" y="5" width="14" height="10" rx="1.5" />
      <path d="M6 5v10M8.5 5v10M12 5v10" />
    </>
  ),
  picker: (
    <>
      <path d="M10.5 6.5l3.500 3.500M9 5l6 6" />
      <path d="M12.500 8.500l3.200-3.200a1.700 1.700 0 00-2.400-2.400L10.500 5.700M10.500 7.500L4.500 13.500 3.500 16.500l3-1 6-6" />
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
  trash: <path d="M4 6h12M8 6V4h4v2M5.500 6l.8 10.500h7.400L14.500 6" />,
  caret: <path d="M7.500 5l5 5-5 5" />,
  group: (
    <>
      <rect x="3" y="3" width="8" height="8" rx="1" />
      <rect x="9" y="9" width="8" height="8" rx="1" />
    </>
  ),
  clip: (
    <>
      <circle cx="8" cy="8" r="5" />
      <path d="M11 11h6v6H8v-4" />
    </>
  ),
  image: (
    <>
      <rect x="3" y="4" width="14" height="12" rx="1.500" />
      <path d="M3 13l4-4 4 4 2-2 4 4" />
    </>
  ),
  path: <path d="M3.500 14C6 4 10 18 16.500 6" />,
  link: (
    <path d="M8 12l4-4M9 6l1.500-1.500a3.200 3.200 0 014.500 4.500L13.500 10.500M11 14l-1.500 1.500A3.200 3.200 0 015 11l1.500-1.500" />
  ),
  swap: <path d="M4 7.500h11l-3-3M16 12.500H5l3 3" />,
  left: <path d="M3.500 3v14M6.500 6h9v3h-9zM6.500 12h5v3h-5z" />,
  center: <path d="M10 3v3M10 9v3M10 15v2M5.500 6h9v3h-9zM7.500 12h5v3h-5z" />,
  right: <path d="M16.500 3v14M4.500 6h9v3h-9zM8.500 12h5v3h-5z" />,
  top: <path d="M3 3.500h14M6 6.500v9h3v-9zM12 6.500v5h3v-5z" />,
  middle: <path d="M3 10h2M9 10h2M15 10h2M5.500 5.500v9h3v-9zM11.500 7.500v5h3v-5z" />,
  bottom: <path d="M3 16.500h14M6 4.500v9h3v-9zM12 8.500v5h3v-5z" />,
  spreadX: <path d="M3.500 3v14M16.500 3v14M8 6h4v8H8z" />,
  spreadY: <path d="M3 3.500h14M3 16.500h14M6 8h8v4H6z" />,
  flipX: <path d="M10 3v14M7.500 6v8H3zM12.500 6v8H17z" />,
  flipY: <path d="M3 10h14M6 7.500h8V3zM6 12.500h8V17z" />,
  unite: <path className="solid" d="M3 3h9v5h5v9H8v-5H3z" />,
  subtract: (
    <>
      <path className="solid" d="M3 3h9v5H8v4H3z" />
      <path d="M12 8h5v9H8v-5" strokeDasharray="2 2.600" />
    </>
  ),
  intersect: (
    <>
      <path className="solid" d="M8 8h4v4H8z" />
      <path d="M3 3h9v9H3zM8 8h9v9H8z" />
    </>
  ),
  exclude: <path className="solid" fillRule="evenodd" d="M3 3h9v5h5v9H8v-5H3zM8 8v4h4V8z" />,
  divide: <path d="M3 3h9v9H3zM8 8h9v9H8z" />,
  board: <path d="M6 3v14M14 3v14M3 6h14M3 14h14" />,
};
export const Icon = ({ name }: { name: string }) => (
  <svg viewBox="0 0 20 20" className="icon" aria-hidden="true">
    {ART[name]}
  </svg>
);
