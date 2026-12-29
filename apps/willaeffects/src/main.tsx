import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/instrument-sans";
import "@fontsource-variable/playfair-display";
import "@fontsource-variable/spline-sans-mono";
import "@fontsource/bebas-neue";
import "@fontsource/lobster";
import "@fontsource/permanent-marker";
import "@willasuite/ui/styles.css";
import "./ui/app.css";
import { ToastProvider } from "@willasuite/ui";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { activeScene, get } from "./state/store";
import { App } from "./ui/App";

// Lets browser checks read the editor's state while developing.
if (import.meta.env.DEV) Object.assign(window, { willaeffects: { get, activeScene } });

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root");
createRoot(root).render(
  <StrictMode>
    <ToastProvider>
      <App />
    </ToastProvider>
  </StrictMode>,
);
