import { Willa } from "@willasuite/mascot";

/** Willa with a flipbook. Small sizes show only the head. */
export const AppWilla = ({ size, animated }: { size: number; animated?: boolean }) => (
  <Willa
    variant="willatoon"
    size={size}
    animated={animated}
    badge={size < 64}
    crop={size < 64 ? "head" : "scene"}
  />
);
