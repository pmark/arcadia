import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import "./styles/app.css";
import "./styles/vision.css";
import { App } from "./App.tsx";
import { SourceProvider } from "./client/data.tsx";
import { createHttpSource } from "./client/http.ts";
import { createFixtureSource } from "./fixtures/source.ts";
import { previewPrFlow } from "./client/prFlow.ts";
import { ambientFixtureOptions, ambientPrFlow, withAmbientFixture } from "./fixtures/ambient.ts";
import { voiceLabsOn } from "./client/labs.ts";
import { trackNetwork } from "./client/network.ts";
import { registerOffline } from "./client/offline.ts";
import { adoptOneScreenLink, openOnRovers } from "./client/oneScreen.ts";
import { adoptLegacyHomeLink, restoreLegacyFullVisit } from "./client/zen.ts";

trackNetwork();
adoptLegacyHomeLink(window.location.search);
openOnRovers();
adoptOneScreenLink(window.location.search);
const navigation = performance.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined;
restoreLegacyFullVisit(navigation?.type === "reload" || navigation?.type === "back_forward");

// ?source=fixtures runs entirely in the browser (no server), e.g. a static preview.
const params = new URLSearchParams(window.location.search);
const inBrowser = params.get("source") === "fixtures";
registerOffline({ overHttp: !inBrowser, prod: import.meta.env.PROD });
// A fixture preview can stand in a seeded portfolio of any size: ?source=fixtures&projects=100&seed=2612&urgent=97 (fixtures/ambient.ts).
const roomFixture = inBrowser ? ambientFixtureOptions(params) : null;
if (roomFixture?.launchAt) previewPrFlow(ambientPrFlow(roomFixture.launchAt, (roomFixture.readyIn ?? 0) * 1000));
const fixtures = inBrowser ? createFixtureSource({ latencyMs: 120, inBrowser: true, preparedSteps: params.get("prepared") === "1" }) : null;
const source = fixtures ? (roomFixture ? withAmbientFixture(fixtures, roomFixture) : fixtures) : createHttpSource();
const WalkAwayReadout = import.meta.env.MODE === "zen-walk-away"
  ? lazy(() => import("./fixtures/WalkAwayReadout.tsx").then(({ WalkAwayReadout }) => ({ default: WalkAwayReadout })))
  : null;

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <SourceProvider source={source} pollMs={15_000} overHttp={!inBrowser}>
      {WalkAwayReadout && <Suspense fallback={null}><WalkAwayReadout /></Suspense>}
      <App labs={voiceLabsOn()} />
    </SourceProvider>
  </StrictMode>
);
