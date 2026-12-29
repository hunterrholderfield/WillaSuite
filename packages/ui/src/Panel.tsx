import { type ReactNode, useId } from "react";

export interface PanelProps {
  title: string;
  /** Buttons on the right side of the title. */
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}

export function Panel({ title, actions, children, className = "" }: PanelProps) {
  const id = useId();
  return (
    <section className={`w-panel ${className}`} aria-labelledby={id}>
      <header className="w-panel-header">
        <h2 id={id}>{title}</h2>
        {actions}
      </header>
      {children}
    </section>
  );
}
