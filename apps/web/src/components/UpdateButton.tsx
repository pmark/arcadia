import type { useAppUpdate } from "../client/appUpdate.ts";

/**
 * Update: shown only when newer code is merged than the app runs. One press
 * pulls, builds and restarts the host once nothing would be cut off; Arcadia's
 * home mark pings (App.tsx) until the page is back on the new build. The button
 * shows short words that explain its count ("Update: 3 changes"); the whole
 * sentence is its name and tooltip.
 */
export function UpdateButton({ update, menu = false, onPress }: { update: ReturnType<typeof useAppUpdate>; menu?: boolean; onPress?: () => void }) {
  const { phase, press } = update;
  if (phase === "hidden") return null;
  const label = updateLabel(update);
  return (
    <>
      <button
        type="button"
        className={menu ? "btn btn-quiet menu-item update-button" : "btn btn-quiet update-button"}
        data-phase={phase}
        aria-label={label}
        title={label}
        aria-disabled={phase === "updating" || undefined}
        onClick={() => {
          if (phase === "updating") return;
          press();
          onPress?.();
        }}
      >
        <UpdateGlyph />
        {/* The count says what it counts ("Update: 3 changes"), and the words lead the name for Voice Control. */}
        {menu ? (
          <span className="grow" aria-hidden="true">
            {updateWords(update)}
          </span>
        ) : (
          <span className="tool-word update-word" aria-hidden="true">
            {phase === "behind" ? (
              // A narrow desk has room for the count alone: app.css hides the words around it.
              <>
                <span className="update-lead">Update: </span>
                {update.view.behind}
                <span className="update-lead">{` ${update.view.behind === 1 ? "change" : "changes"}`}</span>
              </>
            ) : (
              updateWords(update)
            )}
          </span>
        )}
      </button>
      {!menu && <UpdateStatus update={update} />}
    </>
  );
}

/** Says each turn of an update aloud to a screen reader, wherever the button sits. */
export function UpdateStatus({ update }: { update: ReturnType<typeof useAppUpdate> }) {
  const say = update.phase === "updating" || update.phase === "reload" || update.phase === "failed";
  return (
    <span className="sr-only" role="status">
      {say ? updateLabel(update) : ""}
    </span>
  );
}

/** The button's visible words: the start of its name, short enough for the header. */
export function updateWords({ view, phase }: Pick<ReturnType<typeof useAppUpdate>, "view" | "phase">): string {
  const n = view.behind;
  return phase === "behind" ? `Update: ${n} ${n === 1 ? "change" : "changes"}` : phase === "updating" ? "Updating" : phase === "failed" ? "Update failed" : "Updated";
}

/** The button's name: what a press does now, or what the update waits on. */
export function updateLabel({ view, phase }: Pick<ReturnType<typeof useAppUpdate>, "view" | "phase">): string {
  const n = view.behind;
  return (
    phase === "behind"
      ? `Update: ${n} ${n === 1 ? "change" : "changes"} merged since this version`
      : phase === "updating"
        ? view.waitingOn.length
          ? `Updating once ${view.waitingOn.join(" and ")} ${view.waitingOn.length === 1 && !/^\d/.test(view.waitingOn[0]) ? "finishes" : "finish"}`
          : "Updating"
        : phase === "failed"
          ? `Update failed: ${view.error ?? "unknown error"}. Press to try again.`
          : "Updated. Press to reload."
  );
}

function UpdateGlyph() {
  return (
    <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M8 11.25V5M5.25 7.5 8 4.75l2.75 2.75" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
