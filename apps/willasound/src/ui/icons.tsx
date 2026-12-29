import type { ReactNode } from "react";

/** Drawn for WillaSound on a 20 by 20 grid. */
const ART = {
  play: <path className="solid" d="M6.5 4.2v11.6L16 10z" />,
  stop: <rect className="solid" x="5" y="5" width="10" height="10" rx="1.6" />,
  record: <circle className="solid" cx="10" cy="10" r="5.2" />,
  start: <path d="M5 4.5v11M15.5 5L8.5 10l7 5z" />,
  end: <path d="M15 4.5v11M4.5 5l7 5-7 5z" />,
  loop: <path d="M6.5 6.5h6a3.5 3.5 0 010 7h-5a3.5 3.5 0 01-3.4-4.3M8.8 4L6.2 6.5 8.8 9" />,
  snap: <path d="M5 4v6a5 5 0 0010 0V4M5 7.2h3M12 7.2h3M8 4v6a2 2 0 004 0V4M5 4h3M12 4h3" />,
  follow: <path d="M4 4v12M7.5 10H16M12.6 6.6L16 10l-3.4 3.4" />,
  metronome: <path d="M7.5 3.5h5L15 16.5H5zM10 13L15.5 5M5.8 13h8.4" />,
  timeline: <path d="M3.5 5.5h8M7 10h9.5M3.5 14.5h6M13 14.5h3.5" />,
  mixer: <path d="M5 3.5v13M10 3.5v13M15 3.5v13M3.2 12h3.6M8.2 7h3.6M13.2 10h3.6" />,
  wave: <path d="M2.5 10h1.6M6.3 7v6M8.8 3.8v12.4M11.3 6.2v7.6M13.8 8.2v3.6M16 10h1.5" />,
  plus: <path d="M10 4v12M4 10h12" />,
  search: <path d="M8.8 14a5.2 5.2 0 100-10.4 5.2 5.2 0 000 10.4zM12.8 12.8l3.7 3.7" />,
  file: <path d="M5.5 3h6L15 6.5V17H5.5zM11.3 3v3.7H15M8 13.5v-3M10.2 14.5v-5M12.4 13v-2" />,
} satisfies Record<string, ReactNode>;

export const Icon = ({ name }: { name: keyof typeof ART }) => (
  <svg className="icon" viewBox="0 0 20 20" aria-hidden="true">
    {ART[name]}
  </svg>
);
