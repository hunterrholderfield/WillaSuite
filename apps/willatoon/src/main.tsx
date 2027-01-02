import "@fontsource-variable/spline-sans-mono";
import "@willasuite/ui/styles.css";
import "./ui/app.css";
import { ToastProvider } from "@willasuite/ui";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { get, set } from "./state/store";
import { App } from "./ui/App";

// Lets browser checks read the editor's state while developing.
if (import.meta.env.DEV) Object.assign(window, { willatoon: { get, set } });

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root");
createRoot(root).render(
  <StrictMode>
    <ToastProvider>
      <App />
    </ToastProvider>
  </StrictMode>,
);
