import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "@foss-tracker/ui";
import "./styles.css";
import { createExtensionAdapter } from "./extensionAdapter";

const adapter = createExtensionAdapter();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App adapter={adapter} />
  </StrictMode>
);
