/**
 * Money trade-offs, only when the operator asks (F11). Per Project, off until
 * the operator turns it on in Vision and off again in one press. When on, the
 * operator picks two pieces of that Project's work (its Plans or tasks, as the
 * Project record already holds them) and types figures for income at risk,
 * time to market, ongoing cost and future value, each with its own source,
 * date and uncertainty.
 *
 * What it never does: open an account, read payment data, call the network,
 * spend, add figures up, rank the two, or change any order of work. A figure
 * nobody typed stays "unknown", never zero. Release or outage records beside
 * a piece of work are shown as records, never as a cause of income.
 *
 * The figures are the only thing stored here, because nothing else records
 * them: `<stateDir>/trade-offs.json` on the host (mode 0600), outside every
 * repository and never read into a worker's brief. Off keeps them hidden and
 * unread by the view; Forget removes them.
 */
import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { withFileLock, writeJsonAtomic, type LoopStore } from "./store.js";
import { productRecoveries } from "./productRecovery.js";
import { TRADE_OFF_FACTORS, TradeOffRefusal, type TradeOffChange, type TradeOffColumn, type TradeOffFigure, type TradeOffView, type TradeOffWork } from "./tradeOffShape.js";

export * from "./tradeOffShape.js";

interface ProjectTradeOffs {
  on: boolean;
  changedAt: string;
  pair: [string, string] | null;
  figures: TradeOffFigure[];
}

interface TradeOffFile {
  version: 1;
  projects: Record<string, ProjectTradeOffs>;
}

export function tradeOffFile(stateDir: string): string {
  return path.join(stateDir, "trade-offs.json");
}

function read(stateDir: string): TradeOffFile {
  const file = tradeOffFile(stateDir);
  if (!existsSync(file)) return { version: 1, projects: {} };
  const parsed = JSON.parse(readFileSync(file, "utf8")) as TradeOffFile;
  return parsed && typeof parsed.projects === "object" ? parsed : { version: 1, projects: {} };
}

function works(store: LoopStore, project: string): { title: string; all: Map<string, TradeOffWork & { open: boolean; taskTitles: string[] }> } | null {
  let record: ReturnType<LoopStore["readProject"]>;
  try { record = store.readProject(project); } catch { return null; }
  if (!record) return null;
  const all = new Map<string, TradeOffWork & { open: boolean; taskTitles: string[] }>();
  for (const plan of record.plans) {
    all.set(plan.id, { id: plan.id, kind: "plan", title: plan.title, open: plan.status !== "done",
      taskTitles: record.tasks.filter((task) => task.planId === plan.id).map((task) => task.title) });
  }
  for (const task of record.tasks) {
    all.set(task.id, { id: task.id, kind: "task", title: task.title, open: task.status !== "done" && task.status !== "skipped", taskTitles: [task.title] });
  }
  return { title: record.title, all };
}

/** What Vision shows. With a Project, its one view (on or off); without, every Project turned on. */
export function tradeOffViews(store: LoopStore, project?: string): TradeOffView[] {
  const file = read(store.stateDir);
  const slugs = project !== undefined ? [project] : Object.keys(file.projects).filter((slug) => file.projects[slug].on).sort();
  return slugs.flatMap((slug): TradeOffView[] => {
    const entry = file.projects[slug];
    const known = works(store, slug);
    if (!known) return [];
    if (!entry?.on) return [{ project: slug, title: known.title, on: false, changedAt: entry?.changedAt ?? null, kept: entry?.figures.length ?? 0 }];
    const outages = (productRecoveries(store, slug) ?? []).filter((row) => row.status === "open" && row.workReference);
    const column = (id: string): TradeOffColumn => {
      const work = known.all.get(id);
      return {
        id, kind: work?.kind ?? "task", title: work?.title ?? id, ...(work ? {} : { missing: true as const }),
        rows: TRADE_OFF_FACTORS.map(({ id: factor, label }) => {
          const found = entry.figures.find((figure) => figure.work === id && figure.factor === factor);
          return { factor, label, value: found ? { figure: found.figure, source: found.source, asOf: found.asOf, uncertainty: found.uncertainty, enteredAt: found.enteredAt } : null };
        }),
        outages: work ? outages.filter((row) => work.taskTitles.some((title) => title.includes(row.workReference!)))
          .map((row) => ({ id: row.id, since: row.harm.at, channel: row.channel })) : []
      };
    };
    const compare = entry.pair ? [column(entry.pair[0]), column(entry.pair[1])] as [TradeOffColumn, TradeOffColumn] : null;
    return [{
      project: slug, title: known.title, on: true, changedAt: entry.changedAt,
      choices: [...known.all.values()].filter((work) => work.open || entry.pair?.includes(work.id)).map(({ id, kind, title }) => ({ id, kind, title })),
      compare, unknown: compare ? compare.flatMap((c) => c.rows).filter((row) => !row.value).length : 0
    }];
  });
}

/** Applies one operator change to this Project's figures. Writes only `trade-offs.json`. */
export function changeTradeOffs(store: LoopStore, project: string, change: TradeOffChange, now: Date): TradeOffView {
  const known = works(store, project);
  if (!known) throw new TradeOffRefusal("unknown-project", `No Project named ${project}.`);
  const file = tradeOffFile(store.stateDir);
  withFileLock(file, () => {
    const all = read(store.stateDir);
    const at = now.toISOString();
    const entry = all.projects[project] ?? { on: false, changedAt: at, pair: null, figures: [] };
    const needsOn = () => { if (!entry.on) throw new TradeOffRefusal("off", "Turn money trade-offs on for this Project first."); };
    const needsWork = (id: string) => { if (!known.all.has(id)) throw new TradeOffRefusal("unknown-work", "That work isn't in this Project's record."); };
    switch (change.kind) {
      case "on": entry.on = true; entry.changedAt = at; break;
      case "off": entry.on = false; entry.changedAt = at; break;
      case "forget": delete all.projects[project]; break;
      case "compare": needsOn(); needsWork(change.a); needsWork(change.b); entry.pair = [change.a, change.b]; break;
      case "figure": {
        needsOn(); needsWork(change.work);
        const { kind: _kind, ...figure } = change;
        entry.figures = [...entry.figures.filter((f) => !(f.work === change.work && f.factor === change.factor)), { ...figure, enteredAt: at }];
        break;
      }
      case "clear": needsOn(); entry.figures = entry.figures.filter((f) => !(f.work === change.work && f.factor === change.factor)); break;
    }
    if (change.kind !== "forget") all.projects[project] = entry;
    if (Object.keys(all.projects).length === 0) rmSync(file, { force: true });
    else writeJsonAtomic(file, all, 0o600);
  });
  return tradeOffViews(store, project)[0];
}
