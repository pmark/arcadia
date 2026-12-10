import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/app.css";
import { App } from "./App.tsx";
import { SourceProvider } from "./client/data.tsx";
import { createHttpSource } from "./client/http.ts";
import { createFixtureSource } from "./fixtures/source.ts";

// ?source=fixtures runs entirely in the browser (no server), e.g. a static preview.
const params = new URLSearchParams(window.location.search);
const source = params.get("source") === "fixtures" ? createFixtureSource({ latencyMs: 120 }) : createHttpSource();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <SourceProvider source={source} pollMs={15_000}>
      <App />
    </SourceProvider>
  </StrictMode>
);
