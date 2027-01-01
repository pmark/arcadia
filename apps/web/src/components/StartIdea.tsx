import { useState } from "react";
import { startConversationIdea } from "../client/coordinator.ts";
import { useRead, useWrite } from "../client/data.tsx";
import { href } from "../client/router.ts";

export function StartIdea({ slug, messageId }: { slug: string; messageId: string }) {
  const write = useWrite();
  const { data: project } = useRead(`project:${slug}`, (source) => source.project(slug));
  const [started, setStarted] = useState<string | null>(null);
  const taskId = project?.tasks.find((task) => task.conversationIdea?.messageId === messageId)?.id ?? started;
  if (taskId) return <a className="ref" href={href({ name: "project", slug, tab: "map", sheet: { kind: "task", id: taskId } })}>Open work</a>;
  return (
    <div>
      <button type="button" className="btn" disabled={write.busy} onClick={() => void write.run(async () => {
        const result = await startConversationIdea(slug, messageId);
        setStarted(result.taskId);
      })}>
        {write.busy ? "Starting…" : "Start"}
      </button>
      {write.error && <p role="alert">{write.error.message}</p>}
    </div>
  );
}
