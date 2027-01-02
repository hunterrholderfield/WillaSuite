import { Willa } from "@willasuite/mascot";

/** Willa with her paw-print stamp. */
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
    variant="willapdf"
    size={size}
    animated={animated}
    crop={head ? "head" : undefined}
    badge
  />
);
