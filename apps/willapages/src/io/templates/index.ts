import type { Doc } from "../../model/types";
import { brochure } from "./brochure";
import { card } from "./card";
import { magazine } from "./magazine";
import { novel } from "./novel";
import { poster } from "./poster";
import { report } from "./report";
import { slides } from "./slides";
import { zine } from "./zine";

export interface Template {
  id: string;
  name: string;
  summary: string;
  /** Size and number of pages, for people. */
  pages: string;
  make(): Doc;
}
export const templates: Template[] = [
  {
    id: "magazine",
    name: "Magazine",
    summary: "A long story over three columns, a pull quote, contents and a recipe",
    pages: "8 pages, 210 × 275 mm",
    make: magazine,
  },
  {
    id: "report",
    name: "Yearly report",
    summary: "Large figures, a chart and tables",
    pages: "6 pages, A4",
    make: report,
  },
  {
    id: "poster",
    name: "Event poster",
    summary: "One loud page for a village dog show",
    pages: "1 page, A3",
    make: poster,
  },
  {
    id: "brochure",
    name: "Folded menu",
    summary: "Three panels on each side, with prices lined up",
    pages: "2 pages, A4 landscape",
    make: brochure,
  },
  {
    id: "zine",
    name: "Picture book",
    summary: "Full page pictures facing short texts",
    pages: "12 pages, 200 × 200 mm",
    make: zine,
  },
  {
    id: "novel",
    name: "Novel",
    summary: "Title pages, chapters and running heads",
    pages: "10 pages, 129 × 198 mm",
    make: novel,
  },
  {
    id: "card",
    name: "Business card",
    summary: "Front and back",
    pages: "2 pages, 85 × 55 mm",
    make: card,
  },
  {
    id: "slides",
    name: "Slides",
    summary: "A pitch for the screen, with a timeline and numbers",
    pages: "8 pages, 16:9",
    make: slides,
  },
];
