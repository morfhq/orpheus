import "./transport";
import "@fontsource-variable/instrument-sans";
import "@fontsource/jetbrains-mono/400.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../styles.css";
import "../themes.css";
import "./mobile.css";
import { startTheme } from "../store/theme";
import { Mobile } from "./Mobile";

startTheme();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Mobile />
  </StrictMode>,
);
