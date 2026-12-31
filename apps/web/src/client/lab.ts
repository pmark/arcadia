/** Browser side of the Lab (src/contract/lab.ts, server/lab.ts). */
import { useCallback, useEffect, useState } from "react";
import { OPERATOR_API_PREFIX } from "../contract/operator.ts";
import { LAB_ASK_PATH, LAB_EXPERIMENTS_PATH, LAB_GRADUATE_PATH, LAB_ON_PATH, LAB_PATH, LAB_PREVIEW_PATH, LAB_SET_UP_PATH, askTitle, type GraduateRequest, type LabAskRequest, type LabReport, type LabSetUpRequest, type LabView, type NewExperimentRequest, type PreviewRequest } from "../contract/lab.ts";
import { useOverHttp } from "./data.tsx";
import { coordinatorName } from "../contract/personaNames.ts";

export interface LabClient {
  /** null when the host has no Lab (off, or an older host). */
  view(): Promise<LabView | null>;
  setUp(input: LabSetUpRequest): Promise<LabReport>;
  newExperiment(input: NewExperimentRequest): Promise<LabReport>;
  graduate(input: GraduateRequest): Promise<LabReport>;
  preview(input: PreviewRequest): Promise<LabReport>;
  /** The experiment page's message box: the operator's words to Rowan, as a task about that experiment. */
  ask(input: LabAskRequest): Promise<LabReport>;
}

export function httpLab(base = ""): LabClient {
  const post = async (path: string, input: unknown): Promise<LabReport> => {
    const res = await fetch(`${base}${OPERATOR_API_PREFIX}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
    const json = (await res.json().catch(() => ({}))) as Partial<LabReport> & { message?: string };
    if (!res.ok || !Array.isArray(json.did)) throw new Error(json.message ?? res.statusText);
    return json as LabReport;
  };
  return {
    async view() {
      const res = await fetch(`${base}${OPERATOR_API_PREFIX}${LAB_PATH}`);
      if (res.status === 404 || res.status === 503) return null;
      if (!res.ok) throw new Error(res.statusText);
      return (await res.json()) as LabView;
    },
    setUp: (input) => post(LAB_SET_UP_PATH, input),
    newExperiment: (input) => post(LAB_EXPERIMENTS_PATH, input),
    graduate: (input) => post(LAB_GRADUATE_PATH, input),
    preview: (input) => post(LAB_PREVIEW_PATH, input),
    ask: (input) => post(LAB_ASK_PATH, input)
  };
}

/** A Lab with two experiments, for the app on fixtures (no host). Changes stay in the page. */
export function fixtureLab(): LabClient {
  let asked = 0;
  let view: LabView = {
    lab: { slug: "lab", title: "Lab", shown: "~/Dev/lab", github: "octocat/lab", url: "https://lab.example.workers.dev/" },
    experiments: [
      { name: "hello", title: "Hello, Lab", about: "A counter that remembers, to show the Lab's store works.", href: "/lab/hello/", share: "https://lab.example.workers.dev/hello/", graduated: null, tasks: [{ id: "lab-t2", title: "Count by twos", status: "running" }] },
      { name: "tide-clock", title: "Tide clock", about: "When the tide turns at the nearest beach.", href: "/lab/tide-clock/", share: "https://lab.example.workers.dev/tide-clock/", graduated: { slug: "tide-clock", title: "Tide Clock" } }
    ],
    suggestedFolder: "~/Dev",
    githubLogin: "octocat",
    notice: null,
    pulls: [
      { number: 3, title: "Build the Tide clock experiment", url: "https://github.com/octocat/lab/pull/3", experiments: ["tide-clock"] },
      { number: 4, title: "Count by twos", url: "https://github.com/octocat/lab/pull/4", experiments: ["hello"] }
    ],
    copies: [{ id: "0123456789ab", branch: "loop/task_hello-att_1", subject: "Make the counter bounce", at: "2026-12-16T10:00:00Z" }],
    site: true
  };
  return {
    view: async () => view,
    setUp: async () => ({ did: ["The app is on fixtures: nothing was made."], href: null }),
    async newExperiment(input) {
      view = { ...view, experiments: [...view.experiments, { name: input.name, title: input.title, about: input.idea, href: `/lab/${input.name}/`, share: null, graduated: null }] };
      return { did: [`Made experiments/${input.name}/ (on fixtures, only in this page).`], href: null };
    },
    graduate: async () => ({ did: ["The app is on fixtures: nothing was made."], href: null }),
    async ask(input) {
      const task = { id: `lab-t${++asked + 10}`, title: askTitle(input.words), status: "running" as const };
      view = { ...view, experiments: view.experiments.map((x) => (x.name === input.name ? { ...x, tasks: [...(x.tasks ?? []), task] } : x)) };
      return { did: [`${coordinatorName()}'s crew started on it (task ${task.id}, on fixtures, only in this page).`], href: null, task };
    },
    preview: async (input) =>
      "copy" in input
        ? { did: ["A worker's copy (on fixtures, the merged page stands in)."], href: null, links: [{ title: "Hello, Lab", href: "/lab/hello/" }] }
        : { did: [`Pull request #${input.pr} (on fixtures, the merged page stands in).`], href: null, links: [{ title: "Tide clock", href: "/lab/tide-clock/" }] }
  };
}

let fixture: LabClient | null = null;

/** Whether the host's Lab is on, so the menus can leave it out when ARCADIA_LAB=0 turned it off. Shown until the host says so, and on fixtures. */
export function useLabOn(): boolean {
  const overHttp = useOverHttp();
  const [on, setOn] = useState(true);
  useEffect(() => {
    if (!overHttp) return;
    let live = true;
    // Only "off" (503) hides it: a host that can't be reached just now keeps the menu as it was.
    void fetch(`${OPERATOR_API_PREFIX}${LAB_ON_PATH}`).then(
      (res) => live && setOn(res.status !== 503),
      () => undefined
    );
    return () => {
      live = false;
    };
  }, [overHttp]);
  return on;
}

/** The Lab's view and its three presses; every press reads the view again. */
export function useLab(): { view: LabView | null; state: "reading" | "ready" | "off" | "error"; client: LabClient; reload: () => void } {
  const overHttp = useOverHttp();
  const [client] = useState<LabClient>(() => (overHttp ? httpLab() : (fixture ??= fixtureLab())));
  const [view, setView] = useState<LabView | null>(null);
  const [state, setState] = useState<"reading" | "ready" | "off" | "error">("reading");
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  useEffect(() => {
    let live = true;
    client.view().then(
      (v) => {
        if (!live) return;
        setView(v);
        setState(v ? "ready" : "off");
      },
      () => live && setState("error")
    );
    return () => {
      live = false;
    };
  }, [client, tick]);
  return { view, state, client, reload };
}
