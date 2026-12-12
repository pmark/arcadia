import { useEffect, useId, useRef, useState } from "react";

/**
 * A button that opens a short panel: focus moves into the panel, and Escape,
 * a press outside or tabbing away closes it. Escape puts focus back on the
 * button. Shared by the phone header's More and the project room's views menu.
 */
export function useMenu<B extends HTMLElement = HTMLButtonElement>() {
  const [open, setOpen] = useState(false);
  const button = useRef<B>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  };
  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLElement>("button, a")?.focus();
    const outside = (t: Node) => !panel.current?.contains(t) && !button.current?.contains(t);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        setOpen(false);
        button.current?.focus();
      }
    };
    // Tabbing out of the open menu closes it, so it never lingers behind the focus.
    const onFocus = (e: FocusEvent) => {
      if (outside(e.target as Node)) setOpen(false);
    };
    const onDown = (e: PointerEvent) => {
      if (outside(e.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("focusin", onFocus);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("focusin", onFocus);
    };
  }, [open]);
  return { open, setOpen, close, button, panel, id };
}
