import "@willasuite/ui/styles.css";
import "./hub.css";
import { ToastProvider } from "@willasuite/ui";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Hub } from "./Hub";

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root");
createRoot(root).render(
  <StrictMode>
    <ToastProvider>
      <Hub />
    </ToastProvider>
  </StrictMode>,
);
