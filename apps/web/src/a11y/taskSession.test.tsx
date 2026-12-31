import "./dom.ts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { SourceProvider } from "../client/data.tsx";
import { OperatorError } from "../contract/operator.ts";
import { createFixtureSource } from "../fixtures/source.ts";
import { SessionNow } from "../views/TaskSession.tsx";

it.each([
  ["invalid", "This saved Codex conversation file is damaged."],
  ["invalid", "This saved Codex conversation is too large to open."],
  ["unavailable", "Task sessions are off on this host."]
] as const)("handles a session read refusal on the task sheet (%s, %s)", async (code, message) => {
  const source = createFixtureSource();
  const project = await source.project("ppn");
  const task = project.tasks.find((item) => item.attempts.some((attempt) => attempt.sessionId))!;
  source.taskSession = async () => { throw new OperatorError(code, message); };
  const div = document.createElement("div");
  const root = createRoot(div);
  try {
    await act(async () => {
      root.render(<SourceProvider source={source} pollMs={60_000}><SessionNow slug="ppn" task={task} people={[]} /></SourceProvider>);
    });
    const alert = div.querySelector('[role="alert"]');
    if (code === "invalid") expect(alert?.querySelector("p")?.textContent).toBe(message);
    else expect(alert).toBeNull();
  } finally {
    act(() => root.unmount());
  }
});
