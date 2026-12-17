import { describe, expect, it } from "vitest";
import { DEV_OFFLINE, launcherFor, runDevOpen, type DevLauncherInfo, type DevServiceState } from "./devServices.ts";
import { OperatorError } from "./operator.ts";
import { withLaunchers } from "../components/Places.tsx";

const ds: DevLauncherInfo = { service: "design-system", url: "https://mac.example-tailnet.ts.net:4324/", port: 4324 };
const since = "2026-12-16T00:00:00.000Z";
const starting: DevServiceState = { service: "design-system", state: "starting", url: ds.url, since };
const ready = (relaunched: boolean): DevServiceState => ({ service: "design-system", state: "ready", url: ds.url, since, relaunched });

describe("which link a tap starts", () => {
  it("starts only development links; Staging and Production open directly", () => {
    expect(launcherFor({ kind: "dev", env: "development", service: "design-system", url: "http://127.0.0.1:4324/" }, [ds])).toBe(ds);
    expect(launcherFor({ kind: "preview", env: "staging", service: "design-system", url: "https://main.example.pages.dev/" }, [ds])).toBeNull();
    expect(launcherFor({ kind: "live", env: "production", service: "design-system", url: "https://example.com/" }, [ds])).toBeNull();
    expect(launcherFor({ kind: "live", url: "https://example.com/" }, [ds])).toBeNull();
    // An operator's own dev link, matched by its loopback port or by the Tailnet address itself.
    expect(launcherFor({ kind: "dev", url: "http://localhost:4324/" }, [ds])).toBe(ds);
    expect(launcherFor({ kind: "dev", url: "https://mac.example-tailnet.ts.net:4324/x" }, [ds])).toBe(ds);
    expect(launcherFor({ kind: "dev", url: "http://localhost:4326/" }, [ds])).toBeNull();
    expect(launcherFor({ kind: "dev", service: "design-system", url: "http://127.0.0.1:4324/" }, [])).toBeNull();
  });

  it("lists a configured service no link names yet, once", () => {
    const links = withLaunchers([{ kind: "live", name: "Site", url: "https://example.com/" }], [ds]);
    expect(links.map((l) => l.name)).toEqual(["Site", "Design-system · Development"]);
    expect(withLaunchers([{ kind: "dev", name: "DS", url: "http://127.0.0.1:4324/", service: "design-system", env: "development" }], [ds])).toHaveLength(1);
  });
});

describe("one tap", () => {
  const quick = { sleep: async () => undefined };

  it("cold: Starting, then ready at the stable address", async () => {
    const states: string[] = [];
    let polls = 0;
    const end = await runDevOpen("ppn", ds, {
      ...quick,
      open: async () => starting,
      status: async () => (++polls < 3 ? starting : ready(true)),
      onState: (s) => states.push(s.state)
    });
    expect(end).toMatchObject({ state: "ready", url: ds.url, relaunched: true });
    expect(states).toEqual(["starting", "starting", "starting", "ready"]);
  });

  it("warm: ready on the first answer, no polling", async () => {
    let polled = false;
    const end = await runDevOpen("ppn", ds, { ...quick, open: async () => ready(false), status: async () => ((polled = true), starting) });
    expect(end).toMatchObject({ state: "ready", relaunched: false });
    expect(polled).toBe(false);
  });

  it("offline host: says so, with retry", async () => {
    const end = await runDevOpen("ppn", ds, { ...quick, open: async () => Promise.reject(new TypeError("Load failed")), status: async () => starting });
    expect(end).toMatchObject({ state: "failed", message: DEV_OFFLINE, retry: true });
  });

  it("missing configuration: says so, without retry", async () => {
    const end = await runDevOpen("ppn", ds, { ...quick, open: async () => Promise.reject(new OperatorError("not_found", "Starting design-system from here isn't set up.")), status: async () => starting });
    expect(end).toMatchObject({ state: "failed", retry: false, message: expect.stringMatching(/isn't set up/) });
  });

  it("a host failure keeps its words and its retry", async () => {
    const failed: DevServiceState = { service: "design-system", state: "failed", url: ds.url, since, message: "design-system didn't answer on port 4324 within 60 s, so it was stopped.", retry: true };
    const end = await runDevOpen("ppn", ds, { ...quick, open: async () => starting, status: async () => failed });
    expect(end).toBe(failed);
  });

  it("stops asking after its own bound", async () => {
    let t = 0;
    const end = await runDevOpen("ppn", ds, { sleep: async () => void (t += 60_000), now: () => t, open: async () => starting, status: async () => starting });
    expect(end).toMatchObject({ state: "failed", retry: true });
  });
});
