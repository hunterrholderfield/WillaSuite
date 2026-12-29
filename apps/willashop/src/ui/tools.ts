import {
  Bandage,
  Blend,
  Brush,
  Crop,
  Eraser,
  Hand,
  Lasso,
  type LucideIcon,
  Move,
  PaintBucket,
  Pipette,
  Shapes,
  SquareDashed,
  Stamp,
  SunMedium,
  Type,
  WandSparkles,
  ZoomIn,
} from "lucide-react";
import type { Tool } from "../state/store";

export interface ToolDef {
  id: Tool;
  label: string;
  key: string;
  icon: LucideIcon;
  hint: string;
}

/** Grouped by job, in the order they appear in the dock. */
export const TOOL_GROUPS: ToolDef[][] = [
  [
    {
      id: "move",
      label: "Move",
      key: "v",
      icon: Move,
      hint: "Drag to move. Use the handles to scale or rotate. Hold Shift on a corner to stretch freely. Double-click picks a layer inside a group.",
    },
    {
      id: "marquee",
      label: "Box select",
      key: "m",
      icon: SquareDashed,
      hint: "Drag to select. Start with Shift to add or Alt to subtract.",
    },
    {
      id: "lasso",
      label: "Lasso",
      key: "l",
      icon: Lasso,
      hint: "Draw around an area to select it.",
    },
    {
      id: "wand",
      label: "Color select",
      key: "w",
      icon: WandSparkles,
      hint: "Click to select pixels of a similar color.",
    },
    {
      id: "crop",
      label: "Crop",
      key: "c",
      icon: Crop,
      hint: "Adjust the frame, then press Enter.",
    },
  ],
  [
    {
      id: "brush",
      label: "Brush",
      key: "b",
      icon: Brush,
      hint: "Drag to paint. Shift-click draws a straight line. Alt-click picks a color.",
    },
    { id: "eraser", label: "Eraser", key: "e", icon: Eraser, hint: "Drag to erase." },
    {
      id: "heal",
      label: "Heal",
      key: "j",
      icon: Bandage,
      hint: "Paint over a blemish. It is replaced with matching texture when you let go.",
    },
    {
      id: "clone",
      label: "Clone",
      key: "s",
      icon: Stamp,
      hint: "Alt-click where to copy from, then paint.",
    },
    {
      id: "retouch",
      label: "Retouch",
      key: "o",
      icon: SunMedium,
      hint: "Brush on light, shade, color, blur or sharpness.",
    },
  ],
  [
    {
      id: "bucket",
      label: "Fill",
      key: "g",
      icon: PaintBucket,
      hint: "Click to fill an area with the front color.",
    },
    {
      id: "gradient",
      label: "Gradient",
      key: "d",
      icon: Blend,
      hint: "Drag from where the gradient starts to where it ends.",
    },
    {
      id: "text",
      label: "Text",
      key: "t",
      icon: Type,
      hint: "Click to add text, or click text to edit it.",
    },
    {
      id: "shape",
      label: "Shape",
      key: "u",
      icon: Shapes,
      hint: "Drag to draw a shape. Hold Shift to keep it even.",
    },
  ],
  [
    {
      id: "picker",
      label: "Pick color",
      key: "i",
      icon: Pipette,
      hint: "Click to pick the front color. Alt-click picks the back color.",
    },
    {
      id: "hand",
      label: "Pan",
      key: "h",
      icon: Hand,
      hint: "Drag to move around. Holding Space does the same with any tool.",
    },
    {
      id: "zoom",
      label: "Zoom",
      key: "z",
      icon: ZoomIn,
      hint: "Click to zoom in, Alt-click to zoom out, or drag sideways.",
    },
  ],
];
export const TOOLS = TOOL_GROUPS.flat();
export const toolDef = (t: Tool): ToolDef => TOOLS.find((x) => x.id === t)!;
