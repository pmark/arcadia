/**
 * The message box at the foot of the home screen, list or rovers, always in
 * view: say what you want done, or name a screen to go to it
 * (contract/screens.ts). One line until it is used, so the page stays calm;
 * its other tools come with the cursor. The answer shows right above it.
 */
import { useRef, useState } from "react";
import type { ProjectSummary } from "../contract/operator.ts";
import { AskBox } from "../components/AskBox.tsx";
import { draftKeyOf, Reply } from "./One.tsx";

export function SayBar({ projects, onWriting }: { projects: ProjectSummary[]; onWriting: (writing: boolean) => void }) {
  const field = useRef<HTMLTextAreaElement>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  return (
    <div className="say-bar">
      <div className="say-reply">
        <Reply projects={projects} slug={sentTo} onSlug={setSentTo} />
      </div>
      <AskBox slug={null} name="Arcadia" label="Message Arcadia" field={field} titleOf={(to) => projects.find(({ slug }) => slug === to)?.title ?? to} rows={1} placeholder="Say anything" draftKey={draftKeyOf(null)} onSent={setSentTo} onWriting={onWriting} projectChoices={projects} />
    </div>
  );
}
