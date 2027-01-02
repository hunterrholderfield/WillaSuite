import "@willasuite/ui/styles.css";
import "./ui/app.css";
import { ToastProvider } from "@willasuite/ui";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App, Safe } from "./ui/App";

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root");
createRoot(root).render(
  <StrictMode>
    <ToastProvider>
      <Safe>
        <App />
      </Safe>
    </ToastProvider>
  </StrictMode>,
);
