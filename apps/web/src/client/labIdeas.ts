/** Browser side of the Lab's idea board (contract/labIdeas.ts, server/labIdeas.ts). */
import { useCallback, useEffect, useRef, useState } from "react";
import { OPERATOR_API_PREFIX } from "../contract/operator.ts";
import {
  DEFAULT_IDEA_SETTINGS,
  LAB_IDEAS_ACT_PATH,
  LAB_IDEAS_PATH,
  LAB_IDEAS_PIC_PREFIX,
  LAB_IDEAS_SETTINGS_PATH,
  type AddIdeaRequest,
  type ChangeRequest,
  type IdeaAct,
  type IdeaBoard,
  type IdeaSettings
} from "../contract/labIdeas.ts";
import { useOverHttp } from "./data.tsx";
import { coordinatorName } from "../contract/personaNames.ts";

export interface IdeasClient {
  /** null when the host has no idea board. */
  view(name: string): Promise<IdeaBoard | null>;
  add(input: AddIdeaRequest): Promise<IdeaBoard>;
  act(input: IdeaAct): Promise<IdeaBoard & { did?: string[] }>;
  settings(next: IdeaSettings): Promise<IdeaSettings>;
  /** Where a board's picture is served. */
  picture(file: string): string;
}

async function json<T>(res: Response): Promise<T> {
  const body = (await res.json().catch(() => ({}))) as T & { message?: string };
  if (!res.ok) throw new Error(body.message ?? res.statusText);
  return body;
}

export function httpIdeas(base = ""): IdeasClient {
  const api = `${base}${OPERATOR_API_PREFIX}`;
  const post = <T>(path: string, input: unknown) => fetch(`${api}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) }).then((r) => json<T>(r));
  return {
    async view(name) {
      const res = await fetch(`${api}${LAB_IDEAS_PATH}?name=${encodeURIComponent(name)}`);
      if (res.status === 404 || res.status === 503) return null;
      return json<IdeaBoard>(res);
    },
    add: (input) => post(LAB_IDEAS_PATH, input),
    act: (input) => post(LAB_IDEAS_ACT_PATH, input),
    settings: (next) => post(LAB_IDEAS_SETTINGS_PATH, next),
    picture: (file) => `${api}${LAB_IDEAS_PIC_PREFIX}${encodeURIComponent(file)}`
  };
}

/** A board on fixtures (no host): kept in the page, with a stand-in Iris that polishes at once. */
export function fixtureIdeas(): IdeasClient {
  let settings: IdeaSettings = DEFAULT_IDEA_SETTINGS;
  const boards = new Map<string, IdeaBoard>();
  let n = 0;
  const get = (name: string): IdeaBoard => boards.get(name) ?? { name, ideas: [], requests: [], settings, thinking: false, nextLook: null, notes: null, problem: null };
  const put = (b: IdeaBoard) => {
    const next = { ...b, settings };
    boards.set(b.name, next);
    return next;
  };
  return {
    view: async (name) => get(name),
    async add(input) {
      const b = get(input.name);
      return put({ ...b, ideas: [...b.ideas, { id: `idea-${++n}`, at: new Date().toISOString(), words: input.words, pictures: [] }] });
    },
    async act(input) {
      const b = get(input.name);
      if (input.op === "look") {
        const waiting = b.ideas.filter((i) => !i.usedBy);
        if (!waiting.length) return { ...b, did: ["Nothing new on the board for Iris."] };
        const id = `req-${++n}`;
        const r: ChangeRequest = { id, at: new Date().toISOString(), title: waiting[0].words.split("\n")[0].slice(0, 60) || "From your pictures", what: waiting.map((i) => i.words).join(" "), why: "You said so (on fixtures, Iris is a stand-in).", done: ["It does what the ideas say"], from: waiting.map((i) => i.id), kind: "polished", state: "open" };
        return { ...put({ ...b, ideas: b.ideas.map((i) => (i.usedBy ? i : { ...i, usedBy: id })), requests: [...b.requests, r], notes: "On fixtures: a stand-in Iris." }), did: ["Iris wrote a change request."] };
      }
      if (input.op === "remove") return put({ ...b, ideas: b.ideas.filter((i) => i.id !== input.id) });
      if (input.op === "edit") return put({ ...b, requests: b.requests.map((r) => (r.id === input.id ? { ...r, what: input.what } : r)) });
      if (input.op === "drop") return put({ ...b, requests: b.requests.map((r) => (r.id === input.id ? { ...r, state: "dropped" as const } : r)), ideas: b.ideas.map((i) => (i.usedBy === input.id ? { ...i, usedBy: undefined } : i)) });
      return { ...put({ ...b, requests: b.requests.map((r) => (r.id === input.id ? { ...r, state: "building" as const } : r)) }), did: [`${coordinatorName()}'s crew started on it (on fixtures, only in this page).`] };
    },
    async settings(next) {
      settings = next;
      return next;
    },
    picture: (file) => `data:,${file}`
  };
}

let fixture: IdeasClient | null = null;

/** One experiment's board, read again every few seconds while Iris is due or looking. */
export function useIdeaBoard(name: string): { board: IdeaBoard | null; state: "reading" | "ready" | "off" | "error"; client: IdeasClient; set: (b: IdeaBoard) => void; reload: () => void } {
  const overHttp = useOverHttp();
  const [client] = useState<IdeasClient>(() => (overHttp ? httpIdeas() : (fixture ??= fixtureIdeas())));
  const [board, setBoard] = useState<IdeaBoard | null>(null);
  const [state, setState] = useState<"reading" | "ready" | "off" | "error">("reading");
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  // Every board set (a poll or an action's answer) takes a number; a poll that began before the
  // latest set is stale and is dropped, so a slow poll never undoes what a press just did.
  const sets = useRef(0);
  const set = useCallback((b: IdeaBoard) => {
    sets.current++;
    setBoard(b);
  }, []);
  useEffect(() => {
    let live = true;
    const at = sets.current;
    client.view(name).then(
      (b) => {
        if (!live || at !== sets.current) return;
        setBoard(b);
        setState(b ? "ready" : "off");
      },
      () => live && setState("error")
    );
    return () => {
      live = false;
    };
  }, [client, name, tick]);
  const waiting = !!board && (board.thinking || !!board.nextLook);
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(reload, 8_000);
    return () => clearInterval(t);
  }, [waiting, reload]);
  return { board, state, client, set, reload };
}
