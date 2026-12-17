import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Pair as PairT, PairOffer } from "../contract/session.ts";
import { go } from "../client/router.ts";
import { usePhone } from "../client/ui.ts";
import { useSession } from "../client/session.tsx";
import { acceptPairing, forgetPairing, offerPairing, otherSide, pairDeviceId, usePairs } from "../client/pairing.ts";
import { StatusGlyph } from "../components/StatusGlyph.tsx";

/**
 * Pairing a phone and a big screen (docs/design/two-screen/README.md §4.1,
 * §4.2): the big screen shows a four-digit code and its tailnet link, the
 * phone enters it (or opens the link), and from then on both remember the
 * pair. Either side can Forget it. Pairing is routing, never a credential.
 */
export function Pair({ code }: { code: string | null }) {
  const phone = usePhone();
  const [mode, setMode] = useState<"offer" | "enter">(() => (code || phone ? "enter" : "offer"));
  return (
    <div className="pair stack-group">
      <h1 className="t-title on-sky">{mode === "offer" ? "Pair a phone" : "Pair with a big screen"}</h1>
      {mode === "offer" ? <Offer /> : <Enter code={code} />}
      <button type="button" className="btn btn-quiet on-sky" onClick={() => setMode(mode === "offer" ? "enter" : "offer")}>
        {mode === "offer" ? "This is the phone: enter a code instead" : "This is the big screen: show a code instead"}
      </button>
      <Paired />
    </div>
  );
}

const secondsLeft = (offer: PairOffer, now: number) => Math.max(0, Math.round((Date.parse(offer.expiresAt) - now) / 1000));
const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/** The big screen's half: a code, its link and a countdown. Closes by itself once a phone pairs. */
function Offer() {
  const [offer, setOffer] = useState<PairOffer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const pairs = usePairs();
  const known = useRef<Set<string> | null>(null);
  known.current ??= new Set(pairs.map((p) => p.id));

  const fresh = () => {
    setError(null);
    offerPairing()
      .then((o) => {
        setOffer(o);
        setNow(Date.now());
      })
      .catch((e: Error) => setError(e.message));
  };
  useEffect(fresh, []);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // A phone accepted this screen's code: the session's "paired" event put the pair here (client/session.tsx).
  const me = pairDeviceId();
  const arrived = pairs.find((p) => p.stage.device === me && !known.current!.has(p.id));
  useEffect(() => {
    if (!arrived) return;
    const t = setTimeout(() => go({ name: "board", step: null }), 1200);
    return () => clearTimeout(t);
  }, [arrived]);

  if (arrived) {
    return (
      <p className="panel row t-heading" role="status">
        <StatusGlyph status="done" size="lg" />
        Paired with {arrived.remote.name}.
      </p>
    );
  }
  if (error) {
    return (
      <div className="panel stack" role="alert">
        <p className="row" style={{ margin: 0 }}>
          <StatusGlyph status="failed" size="lg" />
          <span className="grow">{error}</span>
        </p>
        <button type="button" className="btn" onClick={fresh}>
          Try again
        </button>
      </div>
    );
  }
  if (!offer) return <p role="status">Making a code…</p>;
  const left = secondsLeft(offer, now);
  return (
    <section className="panel stack pair-offer" aria-label="Pairing code">
      {left > 0 ? (
        <>
          <p className="t-body">On your phone, open this link (it fills the code in), or open Arcadia and choose Pair:</p>
          <p className="pair-link t-small">
            <a href={offer.url}>{offer.url}</a>
          </p>
          <p className="t-body">The code:</p>
          <p className="pair-code" aria-label={`Pairing code ${offer.code.split("").join(" ")}`}>
            {offer.code}
          </p>
          <p className="t-small" aria-hidden="true">
            {clock(left)} left
          </p>
          <p className="sr-only">The code works once and expires two minutes after it was made.</p>
        </>
      ) : (
        <p className="row" role="status" style={{ margin: 0 }}>
          <StatusGlyph status="idle" size="md" />
          This code expired.
        </p>
      )}
      <p className="t-small">
        <span aria-hidden="true">🔒 </span>Only devices on your tailnet can open it.
      </p>
      <div className="row">
        <button type="button" className="btn" onClick={fresh}>
          New code
        </button>
        <button type="button" className="btn btn-quiet" onClick={() => go({ name: "board", step: null })}>
          Done
        </button>
      </div>
    </section>
  );
}

/** The phone's half: the code's entry. A link from the code fills it in and pairs at once. */
function Enter({ code }: { code: string | null }) {
  const [value, setValue] = useState(code ?? "");
  const [state, setState] = useState<{ kind: "idle" } | { kind: "busy" } | { kind: "failed"; message: string } | { kind: "paired"; pair: PairT }>({ kind: "idle" });
  const tried = useRef(false);

  const submit = (digits: string) => {
    if (!/^\d{4}$/.test(digits)) return setState({ kind: "failed", message: "Enter the four digits the big screen shows." });
    setState({ kind: "busy" });
    acceptPairing(digits)
      .then((pair) => {
        setState({ kind: "paired", pair });
      })
      .catch((e: Error) => setState({ kind: "failed", message: e.message }));
  };
  // Paired: this phone becomes the remote (two-screen §4.2), unless the operator has moved on meanwhile.
  const paired = state.kind === "paired";
  useEffect(() => {
    if (!paired) return;
    const t = setTimeout(() => go({ name: "remote" }), 1200);
    return () => clearTimeout(t);
  }, [paired]);
  useEffect(() => {
    if (code && !tried.current) {
      tried.current = true;
      submit(code);
    }
  }, [code]);

  if (state.kind === "paired") {
    return (
      <div className="panel stack" role="status">
        <p className="row t-heading" style={{ margin: 0 }}>
          <StatusGlyph status="done" size="lg" />
          Paired with {state.pair.stage.name}
        </p>
        <p className="t-body">This phone is now the remote. Talk here; the big screen shows the view.</p>
      </div>
    );
  }
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    submit(value.trim());
  };
  return (
    <form className="panel stack" onSubmit={onSubmit}>
      <label className="stack t-body" htmlFor="pair-code">
        Enter the code the big screen shows
      </label>
      <input
        id="pair-code"
        className="pair-input"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]{4}"
        maxLength={4}
        value={value}
        onChange={(e) => setValue(e.target.value.replace(/\D/g, "").slice(0, 4))}
        aria-describedby={state.kind === "failed" ? "pair-error" : undefined}
      />
      {state.kind === "failed" && (
        <p id="pair-error" className="row" role="alert" style={{ margin: 0 }}>
          <StatusGlyph status="failed" size="md" />
          <span className="grow">{state.message}</span>
        </p>
      )}
      <button type="submit" className="btn" disabled={state.kind === "busy" || value.length !== 4}>
        {state.kind === "busy" ? "Pairing…" : "Pair"}
      </button>
    </form>
  );
}

/** What this device is paired with, live from the session, each with Forget. */
export function Paired() {
  const pairs = usePairs();
  const session = useSession();
  const [error, setError] = useState<string | null>(null);
  if (pairs.length === 0) return null;
  const me = pairDeviceId();
  const here = new Set((session?.devices ?? []).map((d) => d.id));
  return (
    <section className="panel stack" aria-label="Paired devices">
      <h2 className="t-heading">Paired devices</h2>
      <ul className="stack pair-list">
        {pairs.map((p) => {
          const other = otherSide(p, me);
          const on = session?.connected && here.has(other.device);
          const role = p.stage.device === me ? "your remote" : "your big screen";
          return (
            <li key={p.id} className="row">
              <StatusGlyph status={on ? "done" : "waiting"} size="md" label={on ? "Connected" : "Away"} />
              <span className="grow">
                {other.name}, {role}
                <span className="t-small"> · {on ? "connected" : "away"}</span>
              </span>
              <button
                type="button"
                className="btn"
                aria-label={`Forget ${other.name}`}
                onClick={() => {
                  setError(null);
                  forgetPairing(p.id).catch((e: Error) => setError(e.message));
                }}
              >
                Forget
              </button>
            </li>
          );
        })}
      </ul>
      {error && (
        <p className="row" role="alert" style={{ margin: 0 }}>
          <StatusGlyph status="failed" size="md" />
          {error}
        </p>
      )}
    </section>
  );
}
