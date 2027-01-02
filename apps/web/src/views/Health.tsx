import { useCallback, useEffect, useRef, useState } from "react";
import { OPERATOR_API_PREFIX } from "../contract/operator.ts";
import { HEALTH_PATH, healthSummary, type HostHealth, type HealthCheck } from "../contract/health.ts";

export function HealthPage() {
  const [data, setData] = useState<HostHealth | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const busy = useRef(false);
  const alive = useRef(false);
  const refresh = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setLoading(true);
    try {
      const response = await fetch(`${OPERATOR_API_PREFIX}${HEALTH_PATH}`, { signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error();
      const value = await response.json() as HostHealth;
      if (!value.checkedAt || !Array.isArray(value.resources) || !Array.isArray(value.services) || !Array.isArray(value.access)) throw new Error();
      if (alive.current) { setData(value); setFailed(false); }
    } catch {
      if (alive.current) setFailed(true);
    } finally {
      busy.current = false;
      if (alive.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    alive.current = true;
    void refresh();
    const timer = setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, 30000);
    const visible = () => { if (document.visibilityState === "visible") void refresh(); };
    document.addEventListener("visibilitychange", visible);
    return () => { alive.current = false; clearInterval(timer); document.removeEventListener("visibilitychange", visible); };
  }, [refresh]);
  const checks = data ? [...data.resources, ...data.services, ...data.access] : [];
  return <div className="stack">
    <header className="panel stack">
      <h1 className="t-title">Health &amp; Status</h1>
      <p role="status">{failed ? "Refresh failed. The latest checks could not be verified." : data ? healthSummary(checks) : "Reading host health…"}</p>
      {data && <p className="t-small">{failed ? "Previous check" : "Checked"} <time dateTime={data.checkedAt}>{new Date(data.checkedAt).toLocaleString()}</time></p>}
      <button className="btn" disabled={loading} onClick={() => void refresh()}>{loading ? "Checking…" : "Refresh"}</button>
    </header>
    {data && <>
      <CheckGroup title="Host resources" checks={data.resources} />
      <CheckGroup title="Services" checks={data.services} />
      <CheckGroup title="Backups and access" checks={data.access} />
      <details className="panel">
        <summary>Technical details</summary>
        <ul>{checks.filter((check) => check.detail).map((check) => <li key={check.name}>{check.name} · {check.detail}</li>)}</ul>
        <p>Service results show which local web addresses respond. Disk warnings start below 10% available.</p>
      </details>
    </>}
  </div>;
}

function CheckGroup({ title, checks }: { title: string; checks: HealthCheck[] }) {
  return <section className="panel stack"><h2 className="t-heading">{title}</h2>
    <ul className="stack health-checks" role="list">{checks.map((check) => <li key={check.name}>
      <strong>{check.name} · {check.level === "good" ? "OK" : check.level === "warning" ? "Needs attention" : "Unverified"}</strong>
      <div>{check.message}</div>
    </li>)}</ul>
  </section>;
}
