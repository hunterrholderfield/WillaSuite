import type { Sequence, TitleSpec } from "../../core/types";
import type { Spot } from "./samples";

export interface ReadyTitle {
  name: string;
  /** Sizes are for a 1920 by 1080 picture. */
  title: Partial<TitleSpec>;
  spot: Spot;
}

const BRICOLAGE = "Bricolage Grotesque Variable";
const INSTRUMENT = "Instrument Sans Variable";
const PLAYFAIR = "Playfair Display Variable";
const GABARITO = "Gabarito Variable";
const HYPER = "Atkinson Hyperlegible Next Variable";

export const READY_TITLES: ReadyTitle[] = [
  {
    name: "Big title",
    spot: {},
    title: {
      text: "Big title",
      font: BRICOLAGE,
      weight: 800,
      size: 220,
      letterSpacing: -6,
      lineHeight: 0.95,
      motion: "rise",
    },
  },
  {
    name: "Headline",
    spot: {},
    title: {
      text: "THE LONG\nWAY HOME",
      font: "Bebas Neue",
      weight: 400,
      size: 260,
      letterSpacing: 6,
      lineHeight: 0.9,
      color: "#F4EBDC",
      motion: "slide",
    },
  },
  {
    name: "Elegant",
    spot: {},
    title: {
      text: "An evening by the sea",
      font: PLAYFAIR,
      weight: 400,
      italic: true,
      size: 130,
      motion: "fade",
    },
  },
  {
    name: "Name and role",
    spot: { left: 0.06, bottom: 0.09 },
    title: {
      text: "Maya Okafor\nMarine biologist",
      font: INSTRUMENT,
      weight: 600,
      size: 52,
      lineHeight: 1.3,
      align: "left",
      box: true,
      boxColor: "#242327E6",
      boxPadding: 26,
      boxRadius: 0,
      motion: "slide",
    },
  },
  {
    name: "Lower third",
    spot: { left: 0.06, bottom: 0.1 },
    title: {
      text: "Maya Okafor",
      font: GABARITO,
      weight: 700,
      size: 72,
      align: "left",
      box: true,
      boxColor: "#B0357A",
      boxPadding: 26,
      boxRadius: 14,
      motion: "slide",
    },
  },
  {
    name: "Paper strip",
    spot: { left: 0.06, bottom: 0.1 },
    title: {
      text: "Recorded in Lisbon",
      font: PLAYFAIR,
      weight: 600,
      size: 62,
      align: "left",
      color: "#242327",
      box: true,
      boxColor: "#F4EBDC",
      boxPadding: 24,
      boxRadius: 0,
      motion: "fade",
    },
  },
  {
    name: "Label",
    spot: { left: 0.05, top: 0.08 },
    title: {
      text: "PART ONE",
      font: INSTRUMENT,
      weight: 700,
      size: 38,
      letterSpacing: 5,
      color: "#29200F",
      box: true,
      boxColor: "#EDB04F",
      boxPadding: 20,
      boxRadius: 60,
      motion: "pop",
    },
  },
  {
    name: "Place and time",
    spot: { left: 0.06, bottom: 0.1 },
    title: {
      text: "Harbor office\n06:40",
      font: HYPER,
      weight: 500,
      size: 54,
      lineHeight: 1.35,
      letterSpacing: 1,
      align: "left",
      shadow: true,
      motion: "type",
    },
  },
  {
    name: "Quote",
    spot: {},
    title: {
      text: "“We left before\nthe tide could\nchange its mind.”",
      font: PLAYFAIR,
      weight: 500,
      italic: true,
      size: 112,
      lineHeight: 1.25,
      color: "#F4EBDC",
      motion: "fade",
    },
  },
  {
    name: "Loud",
    spot: {},
    title: {
      text: "Wait for it",
      font: GABARITO,
      weight: 900,
      size: 170,
      color: "#FFE16A",
      strokeColor: "#1B1A1D",
      strokeWidth: 18,
      motion: "pop",
    },
  },
  {
    name: "Handwritten",
    spot: {},
    title: {
      text: "Day three",
      font: "Permanent Marker",
      weight: 400,
      size: 180,
      shadow: true,
      motion: "rise",
    },
  },
  {
    name: "End card",
    spot: {},
    title: {
      text: "Thank you\nfor watching",
      font: BRICOLAGE,
      weight: 600,
      size: 120,
      lineHeight: 1.15,
      color: "#F4EBDC",
      box: true,
      boxColor: "#4A2B5C",
      boxPadding: 90,
      boxRadius: 36,
      motion: "fade",
    },
  },
];

/** Fits a ready-made title to the size and shape of a sequence. */
export function sizeTitle(title: Partial<TitleSpec>, seq: Sequence): Partial<TitleSpec> {
  const k = Math.min((seq.width / 1920) * 1.25, seq.height / 1080);
  const scaled = { ...title };
  for (const key of ["size", "letterSpacing", "strokeWidth", "boxPadding", "boxRadius"] as const)
    if (scaled[key] !== undefined) scaled[key] = Math.round(scaled[key] * k);
  return scaled;
}
