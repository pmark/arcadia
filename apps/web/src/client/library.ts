/** Browser side of a Project's Library (src/contract/outputs.ts, server/library.ts). */
import { useEffect, useRef, useState } from "react";
import { OPERATOR_API_PREFIX } from "../contract/operator.ts";
import { libraryPath, newestFirst, type LibraryItem, type LibraryView } from "../contract/outputs.ts";
import { fixtureConversation } from "../fixtures/data.ts";
import { useOverHttp } from "./data.tsx";

export interface LibraryClient {
  /** null when the host keeps no Library (no workspace asset store, or an older host). */
  view(slug: string): Promise<LibraryView | null>;
}

export function httpLibrary(base = ""): LibraryClient {
  return {
    async view(slug) {
      const res = await fetch(`${base}${OPERATOR_API_PREFIX}${libraryPath(slug)}`);
      if (res.status === 404 || res.status === 503) return null;
      if (!res.ok) throw new Error(res.statusText);
      return (await res.json()) as LibraryView;
    }
  };
}

/** The fixtures' Library: the outputs parts of the fixture conversation, as the ledger would hold them. */
export function fixtureLibrary(): LibraryClient {
  return {
    async view(slug) {
      const items: LibraryItem[] = [];
      for (const message of fixtureConversation(slug))
        for (const part of message.parts) if (part.kind === "outputs") for (const o of part.items) if (!items.some((i) => i.id === o.id)) items.push({ ...o, message: message.id });
      return { items: newestFirst(items), at: new Date().toISOString() };
    }
  };
}

export type LibraryState = "reading" | "ready" | "off" | "error";

/** A Project's Library, newest first. Another Project's never stands in while this one is read. */
export function useLibrary(slug: string): { view: LibraryView | null; state: LibraryState } {
  const overHttp = useOverHttp();
  const client = useRef<LibraryClient>(overHttp ? httpLibrary() : fixtureLibrary());
  const [view, setView] = useState<LibraryView | null>(null);
  const [state, setState] = useState<LibraryState>("reading");
  useEffect(() => {
    let live = true;
    setView(null);
    setState("reading");
    client.current
      .view(slug)
      .then((v) => {
        if (!live) return;
        setView(v);
        setState(v ? "ready" : "off");
      })
      .catch(() => live && setState("error"));
    return () => {
      live = false;
    };
  }, [slug]);
  return { view, state };
}
