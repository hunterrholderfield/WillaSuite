import { Willa } from "@willasuite/mascot";

/** Willa with her pages. */
export const Mascot = ({
  size,
  animated,
  head,
}: {
  size: number;
  animated?: boolean | "hover";
  head?: boolean;
}) => (
  <Willa
    variant="willapages"
    size={size}
    animated={animated}
    crop={head ? "head" : undefined}
    badge
  />
);
