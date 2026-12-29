import type { ButtonHTMLAttributes, ReactNode } from "react";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "plain";
}

export function Button({ variant = "secondary", className = "", ...rest }: ButtonProps) {
  return <button type="button" className={`w-button w-button-${variant} ${className}`} {...rest} />;
}

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Says what the button does. Shown on hover and read by screen readers. */
  label: string;
  /** Marks the button as switched on, for example the current tool. */
  pressed?: boolean;
  children: ReactNode;
}

export function IconButton({ label, pressed, className = "", ...rest }: IconButtonProps) {
  return (
    <button
      type="button"
      className={`w-icon-button ${className}`}
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      {...rest}
    />
  );
}
