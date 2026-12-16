// First, before any module reads saved settings.
import "./io/migrateStorage";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import wasmUrl from "manifold-3d/manifold.wasm?url";
import { initShapes } from "./core/shape";
import { startLogging } from "./io/log";
import { App } from "./ui/App";
import { ErrorBoundary } from "./ui/ErrorBoundary";
import "./styles.css";

// Errors and crashes go to the log file in the desktop app.
startLogging();

// Load the CSG engine that shapes cut parts. Parts draw as plain boxes until it's ready.
void initShapes(wasmUrl);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
