import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import wasmUrl from "manifold-3d/manifold.wasm?url";
import { initShapes } from "./core/shape";
import { App } from "./ui/App";
import "./styles.css";

// Load the CSG engine that shapes cut parts. Parts draw as plain boxes until it's ready.
void initShapes(wasmUrl);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
