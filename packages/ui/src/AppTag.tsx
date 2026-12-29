import type { ButtonHTMLAttributes, CSSProperties, ReactNode } from "react";

export interface AppTagProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** The app's color, from the catalog. */
  color: string;
  /** Rocks the tag on its ring, for example while the app starts. */
  swinging?: boolean;
  /** Art shown on the tag. */
  children: ReactNode;
}

/** A round enamel collar tag that stands for one Willa app. */
export function AppTag({ color, swinging, className = "", children, ...rest }: AppTagProps) {
  return (
    <button
      type="button"
      className={`w-tag ${swinging ? "w-tag-swinging" : ""} ${className}`}
      style={{ "--tag-color": color } as CSSProperties}
      data-willa-hover=""
      {...rest}
    >
      <span className="w-tag-ring" aria-hidden="true" />
      <span className="w-tag-face">{children}</span>
    </button>
  );
}
