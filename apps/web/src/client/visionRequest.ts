import { useRef } from "react";

function requestId() {
  return `vision-${Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(16).padStart(8, "0")).join("")}`;
}

/** The same write keeps its id when retried, so the host records it once. */
export function useRequestId() {
  const last = useRef<{ content: string; id: string } | null>(null);
  return (input: object) => {
    const content = JSON.stringify(input);
    if (last.current?.content !== content) last.current = { content, id: requestId() };
    return last.current.id;
  };
}
