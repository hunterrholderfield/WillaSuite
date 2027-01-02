export type WillaVariantName =
  | "willasuite"
  | "willashop"
  | "willadraw"
  | "willaeffects"
  | "willacut"
  | "willasound"
  | "willapages"
  | "willapdf"
  | "willatoon"
  | "willaphoto";

export interface WillaVariant {
  /** Product name. */
  name: string;
  /** Badge background. Also works as the app's brand color. */
  color: string;
  /** Large flat shape behind Willa. */
  glow: string;
  /** Collar, chosen to stand out from both the badge and the fur. */
  collar: string;
  collarShade: string;
}

export const willaVariants: Record<WillaVariantName, WillaVariant> = {
  willasuite: {
    name: "WillaSuite",
    color: "#4A2B5C",
    glow: "#64407A",
    collar: "#2FB5A8",
    collarShade: "#1F8C82",
  },
  willashop: {
    name: "WillaShop",
    color: "#E5573F",
    glow: "#F2745D",
    collar: "#2B6CB8",
    collarShade: "#1F5290",
  },
  willadraw: {
    name: "WillaDraw",
    color: "#2F9468",
    glow: "#43AC7E",
    collar: "#E2503F",
    collarShade: "#B63B2D",
  },
  willaeffects: {
    name: "WillaEffects",
    color: "#3B78D8",
    glow: "#5A92EA",
    collar: "#F05D8E",
    collarShade: "#C53F6D",
  },
  willacut: {
    name: "WillaCut",
    color: "#C2478A",
    glow: "#D868A5",
    collar: "#3B4FB4",
    collarShade: "#2A3A8A",
  },
  willasound: {
    name: "WillaSound",
    color: "#7A8F2A",
    glow: "#95AA42",
    collar: "#7B4FC4",
    collarShade: "#5A3699",
  },
  willapages: {
    name: "WillaPages",
    color: "#1F6F78",
    glow: "#358B93",
    collar: "#E9A13B",
    collarShade: "#BF7D22",
  },
  willapdf: {
    name: "WillaPDF",
    color: "#4349B8",
    glow: "#6168D6",
    collar: "#86C94A",
    collarShade: "#649E30",
  },
  willatoon: {
    name: "WillaToon",
    color: "#62C4A4",
    glow: "#86D8BD",
    collar: "#E4573D",
    collarShade: "#B63F29",
  },
  willaphoto: {
    name: "WillaPhoto",
    color: "#56616F",
    glow: "#717D8C",
    collar: "#E2603F",
    collarShade: "#B5452A",
  },
};

export const willaVariantNames = Object.keys(willaVariants) as WillaVariantName[];

/** Willa's own colors, sampled by eye from the reference photo. Same in every app. */
export const fur = {
  base: "#F3C987",
  light: "#FAE0B2",
  cream: "#FFF3DC",
  shade: "#E3AC63",
  ear: "#D9994F",
  earShade: "#C07F3C",
  nose: "#35292B",
  noseShine: "#6B5A5C",
  bridge: "#C9A77F",
  eye: "#2A1812",
  iris: "#6E3F22",
  tongue: "#EE7F8A",
  mouth: "#5A3230",
  tag: "#B9849A",
  tagRim: "#2B2024",
} as const;
