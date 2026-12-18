/**
 * Pictures for a form that isn't the companion's composer (the Lab's boxes):
 * paste, drop or "Add a picture", each held on the host (client/ask.ts) until
 * the form is sent with their ids. Same rules, words and look as AskBox's tray.
 *
 * Only offered when the host holds pictures (the live coordinator is on).
 */
import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { MAX_PICTURES } from "../contract/ask.ts";
import { holdPicture, pictureProblem, picturesIn } from "../client/ask.ts";
import { useCoordinatorStatus } from "../client/coordinator.ts";
import { useOverHttp } from "../client/data.tsx";

interface Pic {
  key: string;
  name: string;
  url: string;
  id: string | null;
  problem: string | null;
}

export interface Pictures {
  /** The host takes pictures here. */
  can: boolean;
  tray: Pic[];
  /** Ids of the pictures that are ready to send. */
  ready: string[];
  /** A picture is still on its way to the host. */
  adding: boolean;
  announce: string;
  dragging: boolean;
  add: (files: File[]) => void;
  remove: (key: string) => void;
  /** After a send: takes the sent pictures (by id) out of the tray, or all of them. Pictures added meanwhile stay. */
  clear: (sent?: string[]) => void;
  onPaste: (e: ClipboardEvent) => void;
  onDragOver: (e: DragEvent) => void;
  onDragLeave: () => void;
  onDrop: (e: DragEvent) => void;
}

export function usePictures(): Pictures {
  const status = useCoordinatorStatus(useOverHttp());
  const can = !!status.live && !!status.pictures;
  const [tray, setTray] = useState<Pic[]>([]);
  const now = useRef<Pic[]>([]);
  now.current = tray;
  const [announce, setAnnounce] = useState("");
  const [dragging, setDragging] = useState(false);
  const urls = useRef(new Set<string>());
  useEffect(() => {
    const all = urls.current;
    return () => all.forEach((u) => URL.revokeObjectURL(u));
  }, []);

  const add = (files: File[]) => {
    if (!can || files.length === 0) return;
    const room = MAX_PICTURES - now.current.filter((p) => !p.problem).length;
    if (room <= 0) return setAnnounce(`Up to ${MAX_PICTURES} pictures at a time.`);
    for (const f of files.slice(0, room)) {
      const key = `${f.name}-${f.size}-${Math.random().toString(36).slice(2, 8)}`;
      const url = URL.createObjectURL(f);
      urls.current.add(url);
      const early = pictureProblem(f);
      const name = f.name && f.name !== "image.png" ? f.name : "Pasted picture";
      const entry: Pic = { key, name, url, id: null, problem: early };
      now.current = [...now.current, entry];
      setTray((t) => [...t, entry]);
      if (early) {
        setAnnounce(`${name} couldn't be added: ${early}`);
        continue;
      }
      void holdPicture(f).then(
        (held) => {
          setTray((t) => t.map((p) => (p.key === key ? { ...p, id: held.id } : p)));
          setAnnounce(`${name} added.`);
        },
        (error: unknown) => {
          const why = error instanceof Error ? error.message : String(error);
          setTray((t) => t.map((p) => (p.key === key ? { ...p, problem: why } : p)));
          setAnnounce(`${name} couldn't be added: ${why}`);
        }
      );
    }
    if (files.length > room) setAnnounce(`Only ${room} more picture${room === 1 ? "" : "s"} fit.`);
  };
  const forget = (p: Pic) => {
    URL.revokeObjectURL(p.url);
    urls.current.delete(p.url);
  };
  // Side effects stay outside the state updaters, which React may run twice.
  const remove = (key: string) => {
    const gone = now.current.find((p) => p.key === key);
    if (!gone) return;
    forget(gone);
    setAnnounce(`${gone.name} removed.`);
    now.current = now.current.filter((p) => p.key !== key);
    setTray((t) => t.filter((p) => p.key !== key));
  };
  const clear = (sent?: string[]) => {
    // After a send, the sent pictures and any that failed to upload leave; one still uploading stays.
    const goes = (p: Pic) => !sent || (!!p.id && sent.includes(p.id)) || !!p.problem;
    now.current.filter(goes).forEach(forget);
    now.current = now.current.filter((p) => !goes(p));
    setTray((t) => t.filter((p) => !goes(p)));
  };

  return {
    can,
    tray,
    ready: tray.filter((p) => p.id).map((p) => p.id!),
    adding: tray.some((p) => !p.id && !p.problem),
    announce,
    dragging,
    add,
    remove,
    clear,
    onPaste: (e) => {
      const files = picturesIn(e.clipboardData);
      if (!can || files.length === 0) return;
      e.preventDefault();
      add(files);
    },
    onDragOver: (e) => {
      if (!can || !e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      setDragging(true);
    },
    onDragLeave: () => setDragging(false),
    onDrop: (e) => {
      setDragging(false);
      const files = picturesIn(e.dataTransfer);
      if (!can || files.length === 0) return;
      e.preventDefault();
      add(files);
    }
  };
}

/** The tray and the Add a picture button, for inside the form. Nothing when the host takes no pictures. */
export function PictureTray({ pictures: p, disabled = false }: { pictures: Pictures; disabled?: boolean }) {
  const file = useRef<HTMLInputElement>(null);
  if (!p.can) return null;
  return (
    <div className="stack picture-tray">
      <p className="sr-only" role="status" aria-live="polite">
        {p.announce}
      </p>
      {p.tray.length > 0 && (
        <ul className="ask-tray" aria-label="Pictures to send">
          {p.tray.map((pic, i) => (
            <li key={pic.key} className="ask-pic" data-state={pic.problem ? "failed" : pic.id ? "ready" : "sending"}>
              <img src={pic.url} alt={`Picture ${i + 1} of ${p.tray.length}: ${pic.name}`} />
              {!pic.id && !pic.problem && <span className="ask-pic-state t-label">Adding…</span>}
              {pic.problem && (
                <span className="ask-pic-state t-label" title={pic.problem}>
                  Not added
                </span>
              )}
              <button type="button" className="ask-pic-x" onClick={() => p.remove(pic.key)} aria-label={`Remove picture ${i + 1}, ${pic.name}`} disabled={disabled}>
                <svg className="glyph sz-sm" viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M4 4 L12 12 M12 4 L4 12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                </svg>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="row">
        <input
          ref={file}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          multiple
          hidden
          onChange={(e) => {
            p.add([...(e.target.files ?? [])]);
            e.target.value = "";
          }}
        />
        <button type="button" className="btn btn-quiet" onClick={() => file.current?.click()} disabled={disabled}>
          Add a picture
        </button>
        <span className="t-small">or paste or drop one. Up to {MAX_PICTURES}.</span>
      </div>
    </div>
  );
}
