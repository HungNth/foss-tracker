import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "@foss-tracker/ui";
import "./styles.css";
import { createWebAdapter } from "./webAdapter";

const adapter = createWebAdapter();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App adapter={adapter} />
  </StrictMode>
);
