import { useRef, useState } from "react";

/**
 * Something to type or paste, set in mono with one Copy button. Where the
 * clipboard is out of reach (plain http from another device), the text is
 * selected instead so a long-press or Cmd-C finishes the job.
 */
export function CopyBlock({ text, label }: { text: string; label?: string }) {
  const code = useRef<HTMLElement>(null);
  const [said, setSaid] = useState("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setSaid("Copied");
    } catch {
      const range = document.createRange();
      if (code.current) {
        range.selectNodeContents(code.current);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
      }
      setSaid("Selected: copy it now");
    }
    window.setTimeout(() => setSaid(""), 2_400);
  };
  return (
    <div className="copy-block">
      <code ref={code} className="grow" aria-label={label}>
        {text}
      </code>
      <button type="button" className="btn btn-quiet" onClick={() => void copy()} aria-label={`Copy ${label ?? text}`}>
        {said || "Copy"}
      </button>
      <span className="sr-only" aria-live="polite">
        {said}
      </span>
    </div>
  );
}
