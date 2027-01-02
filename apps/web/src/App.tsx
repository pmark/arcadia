import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { LearnedPortfolio, SparkGlyph } from "./views/Learned.tsx";
import { PluginGlyph, PluginsPage } from "./views/Plugins.tsx";
import type { Brand, Portfolio as PortfolioT } from "./contract/operator.ts";
import { useOverHttp, useRead } from "./client/data.tsx";
import { href, usePlace } from "./client/router.ts";
import { placeLabel, setHeld, useFollowStage, useHandoff, useHeld } from "./client/handoff.ts";
import { SessionProvider, useSession } from "./client/session.tsx";
import { VoiceProvider, useVoice } from "./voice/VoiceProvider.tsx";
import { ActivityTicker, useCardAnnouncements } from "./components/Activity.tsx";
import { AnnouncerProvider } from "./client/announcer.tsx";
import { openSwitcher, SearchGlyph, Switcher } from "./components/Switcher.tsx";
import { useNarrowHeader, usePhone } from "./client/ui.ts";
import { useMenu } from "./components/useMenu.ts";
import { CaptionDock, openDock, ReadAloudButton, VoiceButtons } from "./components/VoiceDock.tsx";
import { Remote } from "./views/Remote.tsx";
import { Pair } from "./views/Pair.tsx";
import { otherSide, pairDeviceId, rememberedPairs, sideOf, usePairs } from "./client/pairing.ts";
import { useLong } from "./client/useLong.ts";
import { Sky } from "./sky/Sky.tsx";
import { Mark, ProjectIconProvider } from "./components/Mark.tsx";
import { ArcadiaMark } from "./components/ArcadiaMark.tsx";
import { useNetworkBusy } from "./client/network.ts";
import { Scope } from "./components/Scope.tsx";
import { StatusGlyph } from "./components/StatusGlyph.tsx";
import { Portfolio } from "./views/Portfolio.tsx";
import { Focus } from "./views/Focus.tsx";
import { Project } from "./views/Project.tsx";
import { NewProject, useNewProject } from "./views/NewProject.tsx";
import { Lab } from "./views/Lab.tsx";
import { useLabOn } from "./client/lab.ts";
import { ExperimentPage } from "./views/ExperimentPage.tsx";
import { LabSite } from "./views/LabSite.tsx";
import { HealthPage } from "./views/Health.tsx";
import { PortfolioVelocityPage } from "./views/Velocity.tsx";
import { ReleasesPage } from "./views/Releases.tsx";
import { ScheduledPage } from "./views/Scheduled.tsx";
import { ActivityPage } from "./views/Activity.tsx";
import { EverythingPage } from "./views/Everything.tsx";
import { useNeedCount } from "./views/oneFacts.ts";
import { SessionsPage } from "./views/Sessions.tsx";
import { BriefView } from "./views/Brief.tsx";
import { UseDiary } from "./views/UseDiary.tsx";
import { PortfolioSettingsView } from "./views/PortfolioSettings.tsx";
import { Vision } from "./views/Vision.tsx";
import { MergeDock } from "./components/MergeDock.tsx";
import { CatchUpFab, useCatchUp, type CatchUp } from "./components/CatchUpFab.tsx";
import { PassingIdea } from "./components/PassingIdea.tsx";
import { catchUpProject } from "./client/catchUp.ts";
import { VoiceMenu } from "./views/VoiceMenu.tsx";
import { Companion, useMessageAnnouncements } from "./components/Companion.tsx";
import { TalkProvider } from "./client/talk.tsx";
import { PersonaNamesSync, usePersonaNames } from "./client/personaNames.tsx";
import { coordinatorName } from "./contract/personaNames.ts";
import { OutboxRunner } from "./client/outbox.ts";
import { OfflineBar } from "./components/OfflineBar.tsx";
import { isZenHome, useSavedHome } from "./client/zen.ts";
import { Ambient } from "./views/Ambient.tsx";
import { Zen } from "./views/Zen.tsx";
import { NextStepPage } from "./views/NextStep.tsx";
import { AskPage } from "./views/Ask.tsx";
import { TodoPage } from "./views/Todo.tsx";
import { ZenTalk } from "./views/ZenTalk.tsx";
import { One } from "./views/One.tsx";
import { World } from "./views/World.tsx";
import { oneScreenOn, worldOn } from "./client/oneScreen.ts";
import { BackButton } from "./components/BackButton.tsx";
import { backTarget, useTrail } from "./client/back.ts";
import { UpdateButton, UpdateStatus, updateLabel } from "./components/UpdateButton.tsx";
import { useAppUpdate, useUpdating } from "./client/appUpdate.ts";
import { workingNow } from "./design/activeTasks.ts";
import { STATUS_WORD } from "./design/status.ts";
import { useProtectedFocus } from "./client/protectedFocus.ts";
import { FocusReturn, PassiveFocus, ProtectedFocus } from "./views/ProtectedFocus.tsx";
import { DailyGoalRest } from "./views/DailyGoal.tsx";
import { OffDuty } from "./views/OffDuty.tsx";
import type { DailyGoal } from "../../../src/loop/dailyGoal.ts";
import type { FocusRecap, FocusView } from "./contract/operator.ts";

/**
 * `labs` is the voice preview (src/client/labs.ts), off by default. With it
 * off, the providers below render their children and nothing else.
 */
export function App({ labs = false }: { labs?: boolean }) {
  const place = usePlace();
  const recap = useCatchUp();
  // Pairing (docs/design/two-screen/README.md §3.1 rule 6) turns the session on for this device, with no ?voice=1.
  const pairs = usePairs();
  const pairing = pairs.length > 0 || place.name === "pair";
  const device = pairing ? pairDeviceId() : undefined;
  const remote = place.name === "remote" || (!!device && pairs.some((p) => sideOf(p, device) === "remote"));
  const localFocus = useProtectedFocus();
  const overHttp = useOverHttp();
  const sharedFocus = useRead("protected-focus", (source) => source.protectedFocus?.() ?? Promise.resolve(null));
  const dailyGoal = useRead("daily-goal", (source) => source.dailyGoal?.() ?? Promise.resolve(null));
  const offDuty = useRead("off-duty", (source) => source.offDuty?.() ?? Promise.resolve(null));
  const [closing, setClosing] = useState(false);
  const offDutySince = offDuty.data?.period?.since;
  useEffect(() => { if (offDutySince) setClosing(false); }, [offDutySince]);
  const [resumed, setResumed] = useState<{ focusKey: string; at: string } | null>(null);
  const [ended, setEnded] = useState<{ since: string; id: string; recap: FocusRecap | null } | null>(null);
  const lastPeriod = sharedFocus.data?.period;
  const shared = lastPeriod?.since === ended?.since && lastPeriod?.id === ended?.id ? null : sharedFocus.data;
  const reservation = shared?.scheduled ? shared : undefined;
  const focus = (reservation ? undefined : shared?.period) ?? localFocus;
  const focusKey = focus ? `${focus.since}:${focus.kind}:${focus.project}:${focus.id}` : "";
  const returnedAt = resumed?.focusKey === focusKey ? resumed.at : undefined;
  const goal = dailyGoal.data ?? null;
  if (overHttp && offDuty.state === "reading" && !offDuty.data) return <Opening words="Checking off-duty time…" />;
  const openOffDuty = offDuty.state === "ready" && offDuty.data ? () => setClosing(true) : undefined;
  if (offDuty.data && (offDuty.data.period || closing)) return <OffDuty view={offDuty.data} close={() => setClosing(false)}
    onBackToWork={(at) => setResumed(focus && focus.since <= at ? { focusKey, at } : null)}
    stale={offDuty.state === "error"} passive={place.name === "display"} />;
  if (overHttp && dailyGoal.state === "reading" && !goal) return <Opening words="Checking today's goal…" />;
  if (ended?.recap && !focus) return <FocusReturn recap={ended.recap} since={ended.since} close={() => setEnded({ ...ended, recap: null })} />;
  if (goal?.state === "met" && "title" in goal && focus?.kind !== "creative") return <DailyGoalRest goal={goal} passive={place.name === "display"} onOffDuty={openOffDuty} />;
  // On a live reload the host may already be protecting a step on this device or another.
  if (overHttp && sharedFocus.state === "reading" && !focus) return <Opening words="Checking protected focus…" />;
  if (focus) {
    if (place.name === "display") return <PassiveFocus urgent={!!shared?.alert} stale={sharedFocus.state === "error"} />;
    return (
      <ProjectIcons>
        <ProtectedFocus key={focusKey} focus={focus} returnAt={shared?.period.returnAt}
          vision={shared?.vision} dismissed={shared?.dismissed}
          goal={goal} onOffDuty={openOffDuty} returnedAt={returnedAt}
          alert={sharedFocus.state === "ready" ? shared?.alert ?? null : shared?.alert ?? undefined} stale={sharedFocus.state === "error"} more={shared?.more} held={shared?.held}
          onEnd={shared ? (recap) => setEnded({ since: shared.period.since, id: shared.period.id, recap }) : undefined} />
      </ProjectIcons>
    );
  }
  // The room display is passive: the sky and the portfolio, with no header, companion, announcements or voice.
  // A paired big screen stays in the session here too, so the host can let it go first with a milestone moment (REQ-11).
  if (place.name === "display") {
    return (
      <ProjectIcons>
        <SessionProvider enabled={pairing} role={remote ? "remote" : "stage"} device={device}>
          <Sky />
          <Ambient />
        </SessionProvider>
      </ProjectIcons>
    );
  }
  return (
    <ProjectIcons>
      <AnnouncerProvider>
        {/* The operator's agent names (Settings › Agent names), read with every refresh. */}
        <PersonaNamesSync />
        <SessionProvider enabled={labs || pairing} role={remote ? "remote" : "stage"} device={device}>
          {/* On through the whole pairing page too: switching it remounts the app, which would drop "Paired with …". */}
          <VoiceProvider enabled={labs || pairing}>
            <TalkProvider>
              <OutboxRunner />
              <Shell labs={labs} paired={pairing} recap={recap} goal={goal} onOffDuty={openOffDuty} reservation={reservation} />
            </TalkProvider>
          </VoiceProvider>
        </SessionProvider>
      </AnnouncerProvider>
    </ProjectIcons>
  );
}

/** The moment before the host says which screen this is: the sky, and what it waits for only if that takes long. */
function Opening({ words }: { words: string }) {
  const long = useLong(true);
  return (
    <>
      <Sky />
      <main className="opening" aria-busy="true">{long && <p className="panel reading" role="status">{words}</p>}</main>
    </>
  );
}

/** Each Project's own app icon, from the portfolio every place reads, for every Mark that names a Project. */
function ProjectIcons({ children }: { children: ReactNode }) {
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const projects = portfolio.data?.projects;
  const icons = useMemo(() => new Map((projects ?? []).flatMap((p) => (p.icon ? [[p.slug, p.icon] as const] : []))), [projects]);
  return <ProjectIconProvider icons={icons}>{children}</ProjectIconProvider>;
}

/**
 * The persistent shell: Scene (sky), then the View for the current place,
 * then Overlays. The sky mounts once and never restarts across places.
 */
function Shell({ labs, paired, recap, goal, onOffDuty, reservation }: { labs: boolean; paired: boolean; recap: CatchUp; goal: DailyGoal | null; onOffDuty?: () => void; reservation?: FocusView }) {
  const place = usePlace();
  usePersonaNames();
  const newProject = useNewProject(place.name === "new");
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const projectBrand: Brand | null =
    place.name === "project" ? (portfolio.data?.projects.find((p) => p.slug === place.slug)?.brand ?? null) : null;
  const brand = place.name === "project" ? projectBrand : (portfolio.data?.brand ?? null);
  const calm = isZenHome(place, useSavedHome());
  // The one calm screen stands in for Zen's home while its switch is on (client/oneScreen.ts); Zen's planning draft keeps its place.
  // The rover world opens in the same place, and opens that screen from inside it.
  const world = worldOn();
  const one = calm && (world || oneScreenOn()) && !(place.name === "board" && place.home === "start");
  // Each new card is heard once, on every place, in the one live region (client/announcer.tsx).
  useCardAnnouncements();
  // Each coordinator message too, on every place: not only where the companion is drawn.
  useMessageAnnouncements(portfolio.data ?? null);
  // "Show on big screen" and "Bring to phone" (client/handoff.ts): a held big screen shows where the view went.
  const handoff = useHandoff();
  const heldView = useHeld();
  const holding = handoff.side === "stage" && heldView ? heldView : null;
  const asRemote = handoff.side === "remote";
  const diary = place.name === "diary";
  /** These show one thing at a time, and nothing floats over it. */
  const oneThing = place.name === "next" || place.name === "todo" || place.name === "brief" || place.name === "ask" || place.name === "everything" || place.name === "settings" || place.name === "releases";
  /** The home screen has its own message box. The conversation still opens there, over nothing else in the corner. */
  const bareCorner = calm || oneThing;
  const zenTalk = place.name === "zen-talk";
  const recapActive = recap.phase === "writing" || recap.phase === "voicing" || recap.phase === "playing";
  const { phase: recapPhase, stop: stopRecap } = recap;
  useEffect(() => {
    if (zenTalk && (recapPhase === "voicing" || recapPhase === "playing")) stopRecap();
  }, [zenTalk, recapPhase, stopRecap]);

  return (
    <>
      <Sky />
      <Scope kind="portfolio" brand={portfolio.data?.brand ?? null} className="shell">
        <Scope kind="project" brand={brand} as="header" className="chrome">
          <Places />
          <ChromeTools labs={labs} one={one} onOffDuty={onOffDuty} />
        </Scope>
        <Scope kind="project" brand={brand} className="main">
          <main key={place.name === "project" ? place.slug : place.name === "lab" && place.experiment ? `lab/${place.experiment}` : place.name}data-labs={labs ? "" : undefined}>
            <OfflineBar />
            {place.name === "board" && !place.step && !place.focus && !holding && !(one && world) && <ResumeStep />}
            {asRemote && !diary && place.name !== "remote" && place.name !== "pair" && <ShowOnBigScreenBar />}
            {place.name === "zen-talk" ? (
              <ZenTalk />
            ) : diary ? (
              <UseDiary />
            ) : holding ? (
              <Held label={holding.label} />
            ) : place.name === "next" ? (
              <NextStepPage />
            ) : place.name === "todo" ? (
              <TodoPage />
            ) : place.name === "ask" ? (
              <AskPage key={place.card} id={place.card} />
            ) : one ? (
              world ? <World recap={<CatchUpFab recap={recap} />} recapOn={recapActive} /> : <One recap={<CatchUpFab recap={recap} />} />
            ) : calm ? (
              <>
                <PassingIdea project={portfolio.data?.projects.find(({ slug }) => slug === catchUpProject(null, portfolio.data?.projects ?? []))} />
                <Zen />
                <MergeDock button={false} />
              </>
            ) : place.name === "board" ? (
              <Focus step={place.step} focus={place.focus ?? null} goal={goal} reservation={reservation} />
            ) : place.name === "portfolio" ? (
              <Portfolio />
            ) : place.name === "new" ? (
              <NewProject setup={newProject} />
            ) : place.name === "remote" ? (
              <Remote />
            ) : place.name === "pair" ? (
              <Pair code={place.code} />
            ) : place.name === "learned" ? (
              <LearnedPortfolio />
            ) : place.name === "plugins" ? (
              <PluginsPage />
            ) : place.name === "lab" ? (
              place.experiment === "site" ? <LabSite /> : place.experiment ? <ExperimentPage name={place.experiment} /> : <Lab />
            ) : place.name === "voice-menu" ? (
              <VoiceMenu />
            ) : place.name === "health" ? (
              <HealthPage />
            ) : place.name === "velocity" ? (
              <PortfolioVelocityPage />
            ) : place.name === "scheduled" ? (
              <ScheduledPage />
            ) : place.name === "releases" ? (
              <ReleasesPage />
            ) : place.name === "everything" ? (
              <EverythingPage />
            ) : place.name === "activity" ? (
              <ActivityPage />
            ) : place.name === "sessions" ? (
              <SessionsPage tab={place.tab} open={place.open} />
            ) : place.name === "vision" ? (
              <Vision place={place} />
            ) : place.name === "brief" ? (
              <BriefView />
            ) : place.name === "settings" ? (
              <PortfolioSettingsView row={place.row} field={place.field} />
            ) : place.name === "display" ? null : (
              <Project recap={recap} slug={place.slug} tab={place.tab} sheet={place.sheet} row={place.row ?? null} field={place.field ?? null} experiment={place.experiment ?? null} />
            )}
          </main>
        </Scope>
        {place.name !== "remote" && (!calm || (one && world)) && !diary && !zenTalk && (
          // The bottom-right corner: the merge button beside the folded companion, neither over the other.
          // One landmark, so VoiceOver's rotor reaches both from anywhere.
          // While a question waits on the page, app.css reserves this corner row (.corner::before).
          <aside className="corner" {...(bareCorner ? { role: "none" } : { "aria-label": `${coordinatorName()} and pull requests` })}>
            {!bareCorner && <MergeDock />}
            <Companion portfolio={portfolio.data ?? null} button={!bareCorner} />
          </aside>
        )}
        {/* "Catch me up" on every place, Zen's calm home too: the recap, read aloud where the operator is. */}
        {place.name !== "remote" && !one && !zenTalk && ((!diary && !oneThing) || recapActive) && <CatchUpFab recap={recap} />}
        {(labs || paired) && <CaptionDock />}
        {(labs || paired) && !asRemote && <StageSync portfolio={portfolio.data ?? null} />}
        {asRemote && !diary && <FollowStage />}
      </Scope>
    </>
  );
}

function ResumeStep() {
  const resume = useRead("resume-step", (source) => source.resumeStep?.() ?? Promise.resolve(null));
  if (resume.state !== "ready" || !resume.data) return null;
  return <p className="panel t-small"><a href={href({ name: "board", step: null, focus: { kind: "step", id: resume.data.code } })}>Resume {resume.data.title}</a></p>;
}

function Places() {
  const place = usePlace();
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const p = portfolio.data;
  const project = place.name === "project" ? p?.projects.find((x) => x.slug === place.slug) : undefined;
  // What needs the operator, as the home screen and Everything count it: in amber, and never as zero.
  const waiting = useNeedCount() ?? 0;
  const savedHome = useSavedHome();
  const calmHome = isZenHome(place, savedHome);
  // The app is talking to the host: the home mark sends out a ping (eye only; nothing is announced).
  // An update under way pings it too, until the page is back on the new build.
  const talking = useNetworkBusy();
  const updating = useUpdating();
  const busy = talking || updating;
  // A phone's header has room for one way out: the two tabs are places in themselves, so Back is for what lies
  // deeper, and Arcadia's own mark is the way to Zen instead of a second arrow beside Back.
  const phone = usePhone();
  const tab = place.name === "everything" || place.name === "portfolio";
  // The screens that hold one tab's detail: a desk keeps the tabs beside them, and a phone's header has Back.
  const detail = place.name === "board" || place.name === "activity" || place.name === "new" || place.name === "vision";
  // The Focus Board counts its own steps and cards, so it shows that number alone.
  const badge = waiting > 0 && place.name !== "board";
  const tabs = !calmHome && (tab || (!phone && detail));
  // On a desk, Back to a place that has its own way beside it would be the same way twice. A new
  // project being written keeps it, because Back asks before the words are lost.
  const back = backTarget(useTrail());
  const beside = !phone && !calmHome && place.name !== "remote" && place.name !== "new" && ((isZenHome(back, savedHome) && !(back.name === "board" && back.home === "start")) || (tabs && (back.name === "portfolio" || back.name === "everything")));
  const markToZen = phone && !calmHome && place.name !== "remote";
  return (
    <nav className="places" aria-label="Places" data-busy={busy ? "" : undefined} data-place={place.name}>
      {/* First in the header, so a phone with no browser back can go back. */}
      {!(phone && tabs) && !beside && <BackButton place={place} portfolio={p ?? null} />}
      <a className="place place-home" href={href({ name: "board", step: null, ...(markToZen ? { home: "zen" as const } : {}) })} aria-label={markToZen ? "arcadia: Back to the calm view" : "arcadia: Home"}>
        <Scope kind="portfolio" brand={p?.brand ?? null}>
          {p?.brand ? (
            <Mark brand={p.brand} size="lg" fallback="arcadia" />
          ) : (
            <span className="mark mark-arcadia sz-lg" aria-hidden="true">
              <ArcadiaMark ping={busy} />
            </span>
          )}
        </Scope>
        {p?.brand && busy && (
          <span className="net-ping">
            <ArcadiaMark ping />
          </span>
        )}
        <span className="wordmark">arcadia</span>
      </a>
      {/* Out of the calm home (Full view, or a link to one place): one way back. */}
      {!phone && !calmHome && place.name !== "remote" && (
        <a className="btn btn-quiet zen-back" href={href({ name: "board", step: null, home: "zen" })} aria-label="Back to the calm view">
          <span aria-hidden="true">‹ </span>Calm view
        </a>
      )}
      {tabs && (
        <span className="seg">
          <a className="seg-item" href={href({ name: "everything" })} aria-current={place.name === "everything" ? "page" : undefined} aria-label={badge ? `Everything, ${waiting} ${waiting === 1 ? "needs" : "need"} you` : undefined}>
            Everything
            {badge && " "}
            {badge && (
              <span className="nav-badge" aria-hidden="true">
                {waiting > 99 ? "99+" : waiting}
              </span>
            )}
          </a>
          <a className="seg-item" href={href({ name: "portfolio" })} aria-current={place.name === "portfolio" || place.name === "new" ? "page" : undefined}>
            Projects
          </a>
        </span>
      )}
      {place.name === "remote" && (
        <>
          <span className="place-sep crumb-remote" aria-hidden="true">
            /
          </span>
          <a className="place crumb-remote" href={href({ name: "remote" })} aria-current="page">
            <span>Remote</span>
          </a>
        </>
      )}
      {place.name === "project" && (
        <>
          <span className="place-sep" aria-hidden="true">
            /
          </span>
          <a className="place" href={href({ name: "project", slug: place.slug, tab: "map", sheet: null })} aria-current="page">
            <Mark brand={project?.brand ?? null} size="lg" fallback={project?.title ?? place.slug} project={place.slug} />
            <span>{project?.title ?? place.slug}</span>
          </a>
          {/* On a phone it's in the More menu, so the Project's name keeps its room. */}
          {!phone && <a className="btn btn-quiet" href={href({ name: "vision", project: place.slug })}>Vision</a>}
        </>
      )}
    </nav>
  );
}

/**
 * The header's tools. On a wide desk they sit in a row; under 1680 px, a phone included, only the mic
 * stays out, and the rest (health, activity, Go to, the command line,
 * read-back, colour scheme, the remote) fold into one menu, so the places
 * never collide with them.
 */
function ChromeTools({ labs, one = false, onOffDuty }: { labs: boolean; one?: boolean; onOffDuty?: () => void }) {
  // The one calm screen keeps every tool in the one menu, on a desk too.
  const narrow = useNarrowHeader();
  const phone = narrow || one;
  const update = useAppUpdate();
  const labOn = useLabOn();
  return (
    <div className="chrome-tools">
      {labs && <ActivityTicker quiet={phone} />}
      <TodoLink />
      {phone ? <UpdateStatus update={update} /> : <UpdateButton update={update} />}
      {!phone && <Weather />}
      {!phone && <a className="btn btn-quiet" href={href({ name: "diary" })}>Operator diary</a>}
      {!phone && <a className="btn btn-quiet" href={href({ name: "sessions", tab: "overview" })}>Sessions</a>}
      {!phone && <a className="btn btn-quiet" href={href({ name: "health" })}>Health &amp; Status</a>}
      {!phone && labOn && (
        <a className="btn btn-quiet" href={href({ name: "lab" })} aria-label="Lab" title="Lab: quick experiments">
          <span aria-hidden="true">🧪</span>
          <span className="tool-word">Lab</span>
        </a>
      )}
      {!phone && (
        <a className="btn btn-quiet" href={href({ name: "plugins" })} aria-label="Plugins" title="Plugins">
          <PluginGlyph size="md" />
        </a>
      )}
      {labs && <Switcher button={!phone} />}
      {labs && !phone && <TypeCommandButton />}
      {labs && <VoiceButtons readAloud={!phone} />}
      <BringToPhoneButton phone={phone} />
      <PairChip phone={phone} />
      {phone ? <MoreMenu labs={labs} update={update} places={one} pairPhone={one && !narrow} onOffDuty={onOffDuty} /> : <>
        {onOffDuty && <button type="button" className="btn btn-quiet" onClick={onOffDuty}>Off duty</button>}
        <SchemeSwitch />
      </>}
    </div>
  );
}

/** The to-do list, one press away on every screen. */
function TodoLink() {
  const place = usePlace();
  if (place.name === "remote" || place.name === "pair") return null;
  return (
    <a className="btn btn-quiet" href={href({ name: "todo" })} aria-label="My to-do list" title="My to-do list" aria-current={place.name === "todo" ? "page" : undefined}>
      <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M1.8 4.2 3 5.4 5.2 2.8M1.8 11.2 3 12.4 5.2 9.8M8 4.2h6.2M8 11.2h6.2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span className="tool-word">To-do</span>
    </a>
  );
}

/**
 * Pairing in the header (docs/design/two-screen/README.md §3.3): unpaired on a
 * desk, a 📱 button that opens "Pair a phone"; paired on either side, the other
 * device's name and whether it is connected, live from the session. It opens
 * #/pair, where either side can Forget the pair.
 */
function PairChip({ phone, unpairedOnly = false }: { phone: boolean; unpairedOnly?: boolean }) {
  const pairs = usePairs();
  const session = useSession();
  const pair = pairs[0];
  if (!pair) {
    if (phone) return null;
    return (
      <a className="btn btn-quiet" href={href({ name: "pair", code: null })} aria-label="Pair a phone" title="Pair a phone">
        <span aria-hidden="true">📱</span>
        <span className="tool-word">Pair a phone</span>
      </a>
    );
  }
  if (unpairedOnly) return null;
  const me = pairDeviceId();
  const other = otherSide(pair, me);
  const on = !!session?.connected && (session.devices ?? []).some((d) => d.id === other.device);
  const what = pair.stage.device === me ? "your remote" : "your big screen";
  const name = `${other.name} is ${what}, ${on ? "connected" : "away"}.`;
  return (
    <a className="btn btn-quiet pair-chip" href={href({ name: "pair", code: null })} aria-label={name} title={name}>
      <span aria-hidden="true">{pair.stage.device === me ? "📱" : "🖥"}</span>
      {!phone && <span aria-hidden="true">{other.name}</span>}
      <StatusGlyph status={on ? "done" : "waiting"} size="sm" label={on ? "Connected" : "Away"} />
    </a>
  );
}

/** Health overall, as one glyph; the line and reasons are behind it. */
function Weather() {
  const weather = useRead("weather", (s) => s.weather());
  if (!weather.data) {
    const label = weather.state === "error" ? `Weather unavailable: ${weather.error.message}` : "Reading weather";
    return <StatusGlyph status="unknown" size="lg" label={label} />;
  }
  const w = weather.data;
  return (
    // The glyph alone: the Focus badge already counts what needs you, and the sentence is its name and tooltip.
    <span className="row-tight weather" title={[w.line, ...w.reasons].join("\n")}>
      <StatusGlyph status={w.health} size="md" label={w.line} />
      {/* The glyph's word on a desk (its sentence is the name already, so this is for the eye). */}
      <span className="tool-word" aria-hidden="true">
        {STATUS_WORD[w.health]}
      </span>
    </span>
  );
}

/** The narrow header's menu: one button, a short list behind it. */
function MoreMenu({ labs, update, places = false, pairPhone = false, onOffDuty }: { labs: boolean; update: ReturnType<typeof useAppUpdate>; places?: boolean; pairPhone?: boolean; onOffDuty?: () => void }) {
  const { open, setOpen, close, button, panel, id } = useMenu();
  const place = usePlace();
  const weather = useRead("weather", (s) => s.weather());
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const w = weather.data;
  // The one "working" number (design/activeTasks.ts workingNow), the same as Focus and Active work say.
  const { working } = workingNow(portfolio.data?.projects ?? []);
  // Health the operator should notice even with the menu shut: a failure or a block marks the button.
  const alarm = w && (w.health === "failed" || w.health === "blocked") ? w.health : null;
  // ARCADIA_LAB=0 takes the Lab's menu entries away with it.
  const labOn = useLabOn();
  return (
    <div className="more">
      <button
        ref={button}
        type="button"
        className="btn btn-quiet more-button"
        aria-expanded={open}
        aria-controls={id}
        aria-label={`More${alarm && w ? `. ${w.line}` : ""}${update.phase !== "hidden" ? `. ${updateLabel(update)}` : ""}`}
        onClick={() => setOpen(!open)}
      >
        <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
          <circle cx="3" cy="8" r="1.5" fill="currentColor" />
          <circle cx="8" cy="8" r="1.5" fill="currentColor" />
          <circle cx="13" cy="8" r="1.5" fill="currentColor" />
        </svg>
        {alarm && (
          <span className="more-alarm">
            <StatusGlyph status={alarm} size="sm" />
          </span>
        )}
        {!alarm && update.phase !== "hidden" && <span className="update-dot" data-phase={update.phase} aria-hidden="true" />}
      </button>
      {open && (
        <div ref={panel} id={id} className="more-panel panel stack" role="group" aria-label="More">
          <a className="btn btn-quiet menu-item" href={href({ name: "diary" })} onClick={() => close(false)}>Operator diary</a>
          <UpdateButton update={update} menu />
          {onOffDuty && <button type="button" className="btn btn-quiet menu-item" onClick={onOffDuty}>Off duty</button>}
          {pairPhone && <PairChip phone={false} unpairedOnly />}
          <a className="btn btn-quiet menu-item" href={href({ name: "everything" })} onClick={() => close(false)}>
            <span className="grow">Everything</span>
          </a>
          <a className="btn btn-quiet menu-item" href={href({ name: "sessions", tab: "overview" })} onClick={() => close(false)}>
            <span className="grow">Sessions</span>
          </a>
          {places && (
            <>
              <a className="btn btn-quiet menu-item" href={href({ name: "portfolio" })} onClick={() => close(false)}>
                <span className="grow">Projects</span>
              </a>
            </>
          )}
          <div className="menu-line" title={w ? w.reasons.join("\n") : undefined}>
            <StatusGlyph status={w?.health ?? "unknown"} size="md" label={w ? w.line : "Reading health"} />
            <span className="t-small grow" aria-hidden="true">
              {w ? w.line : "Reading health…"}
            </span>
          </div>
          {labs && working > 0 && (
            <div className="menu-line">
              <StatusGlyph status="working" size="md" label={`${working} ${working === 1 ? "task" : "tasks"} being worked on`} />
              <span className="t-small grow" aria-hidden="true">
                {working} working
              </span>
            </div>
          )}
          {place.name === "project" && (
            <a className="btn btn-quiet menu-item" href={href({ name: "vision", project: place.slug })} onClick={() => close(false)}>
              <span className="grow">Vision</span>
            </a>
          )}
          <a className="btn btn-quiet menu-item" href={href({ name: "health" })} onClick={() => close(false)}>
            <span className="grow">Health &amp; Status</span>
          </a>
          <a className="btn btn-quiet menu-item" href={href({ name: "settings", row: null, field: null })} onClick={() => close(false)}>
            <GearGlyph />
            <span className="grow stack" style={{ gap: 0 }}>
              <span>Settings</span> <span className="t-small menu-hint">Notifications and how often</span>
            </span>
          </a>
          <a className="btn btn-quiet menu-item" href={href({ name: "learned" })} onClick={() => close(false)}>
            <SparkGlyph size="md" />
            <span className="grow">Learned</span>
          </a>
          <a className="btn btn-quiet menu-item" href={href({ name: "plugins" })} onClick={() => close(false)}>
            <PluginGlyph size="md" />
            <span className="grow">Plugins</span>
          </a>
          <SchemeChoice />
          <a className="btn btn-quiet menu-item" href={href({ name: "pair", code: null })} onClick={() => close(false)}>
            <span className="glyph sz-md" aria-hidden="true">
              🖥
            </span>
            <span className="grow">Pair with a big screen</span>
          </a>
          {/* Experiments under one heading; each is shown exactly when it was before (labs or not). */}
          {(labOn || labs) && (
            <div className="menu-group" role="group" aria-labelledby={`${id}-lab`}>
              <p id={`${id}-lab`} className="t-label menu-group-title">
                Lab
              </p>
              {labOn && (
                <a className="btn btn-quiet menu-item" href={href({ name: "lab" })} onClick={() => close(false)}>
                  <span className="glyph sz-md" aria-hidden="true">
                    🧪
                  </span>
                  <span className="grow">Experiments</span>
                </a>
              )}
              {labs && (
                <button
                  type="button"
                  className="btn btn-quiet menu-item"
                  onClick={() => {
                    close();
                    openSwitcher(button.current);
                  }}
                >
                  <SearchGlyph />
                  <span className="grow">Go to…</span>
                </button>
              )}
              {labs && (
                <button
                  type="button"
                  className="btn btn-quiet menu-item"
                  onClick={() => {
                    close();
                    openDock(button.current);
                  }}
                >
                  <KeysGlyph />
                  <span className="grow">Type a command</span>
                </button>
              )}
              {labs && <ReadAloudButton withLabel />}
              {labs && (
                <a className="btn btn-quiet menu-item" href={href({ name: "remote" })} onClick={() => close(false)}>
                  <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
                    <rect x="4.5" y="1.5" width="7" height="13" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
                    <circle cx="8" cy="12" r="0.9" fill="currentColor" />
                  </svg>
                  <span className="grow">Use as remote</span>
                </a>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** On a desk, the typed command line and the caption history open from here (a phone has them in More). */
function TypeCommandButton() {
  return (
    <button type="button" className="btn btn-quiet" onClick={(e) => openDock(e.currentTarget)} aria-label="Type a command" title="Type a command; captions so far">
      <KeysGlyph />
    </button>
  );
}

function GearGlyph() {
  return (
    <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="2.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function KeysGlyph() {
  return (
    <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="1.5" y="4" width="13" height="8" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M4.5 9.5 H11.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

type Scheme = "auto" | "light" | "dark";
let schemeNow: Scheme = (() => {
  try {
    const saved = localStorage.getItem("scheme");
    return saved === "light" || saved === "dark" ? saved : "auto";
  } catch {
    return "auto";
  }
})();
const schemeSubs = new Set<() => void>();
function applyScheme(scheme: Scheme) {
  schemeNow = scheme;
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (scheme === "auto") delete root.dataset.scheme;
  else root.dataset.scheme = scheme;
  try {
    localStorage.setItem("scheme", scheme);
  } catch {
    /* storage off: the choice lasts this page */
  }
  schemeSubs.forEach((f) => f());
}
if (typeof document !== "undefined") applyScheme(schemeNow);
function useScheme(): [Scheme, (s: Scheme) => void] {
  const scheme = useSyncExternalStore(
    (f) => {
      schemeSubs.add(f);
      return () => schemeSubs.delete(f);
    },
    () => schemeNow
  );
  return [scheme, applyScheme];
}

function SchemeGlyph({ scheme }: { scheme: Scheme }) {
  return (
    <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
      {scheme === "light" && <circle cx="8" cy="8" r="4" fill="currentColor" />}
      {scheme === "dark" && <path d="M10.5 2 A6 6 0 1 0 14 10 A5 5 0 0 1 10.5 2 Z" fill="currentColor" />}
      {scheme === "auto" && (
        <>
          <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d="M8 2 A6 6 0 0 1 8 14 Z" fill="currentColor" />
        </>
      )}
    </svg>
  );
}

function SchemeSwitch() {
  const [scheme, setScheme] = useScheme();
  const next: Record<Scheme, Scheme> = { auto: "light", light: "dark", dark: "auto" };
  return (
    <button type="button" className="btn btn-quiet" onClick={() => setScheme(next[scheme])} aria-label={`Colour scheme: ${scheme}. Change.`} title={`Colour scheme: ${scheme}`}>
      <SchemeGlyph scheme={scheme} />
      {/* Its words lead the name, so "tap Colour scheme" works for Voice Control. */}
      <span className="tool-word" aria-hidden="true">
        Colour scheme: {scheme}
      </span>
    </button>
  );
}

/** Auto, Light or Dark as three buttons, for the phone's menu. */
function SchemeChoice() {
  const [scheme, setScheme] = useScheme();
  const words: Record<Scheme, string> = { auto: "Auto", light: "Light", dark: "Dark" };
  return (
    <div className="menu-line" role="group" aria-label="Colour scheme">
      <SchemeGlyph scheme={scheme} />
      <span className="seg grow">
        {(["auto", "light", "dark"] as const).map((s) => (
          <button key={s} type="button" aria-pressed={scheme === s} onClick={() => setScheme(s)}>
            {words[s]}
          </button>
        ))}
      </span>
    </div>
  );
}

/**
 * The stage's half of the shared session (UX-VISION.md §7): tell the other
 * devices what this screen shows, and go where the phone asks ("Show on the
 * big screen"). Focus is ephemeral and grants nothing.
 */
function StageSync({ portfolio }: { portfolio: PortfolioT | null }) {
  const session = useSession();
  const voice = useVoice();
  const place = usePlace();
  const live = !!session?.live;
  const hash = href(place);
  const label = placeLabel(place, portfolio);
  const focusCard = voice?.focusCardId ?? null;
  const held = useHeld();
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const voiceRef = useRef(voice);
  voiceRef.current = voice;

  // A forgotten or lost pair takes the view back here: nothing else would show it.
  const pairs = usePairs();
  const isStage = pairs.some((p) => p.stage.device === pairDeviceId());
  useEffect(() => {
    if (!isStage || !live) setHeld(null);
  }, [isStage, live]);

  // The stage's own navigation while it holds takes the view back here.
  const heldRef = useRef(held);
  heldRef.current = held;
  useEffect(() => {
    if (heldRef.current && heldRef.current.hash !== hash) setHeld(null);
  }, [hash]);

  useEffect(() => {
    if (!live || place.name === "remote" || place.name === "diary") return;
    // While it holds, the phone has the view: say which, so "Show on big screen" from the remote brings it back.
    if (held) sessionRef.current?.publishFocus(held, false, true);
    else sessionRef.current?.publishFocus({ hash, cardId: focusCard, label }, false);
  }, [live, hash, focusCard, label, place.name, held]);

  const keepsItsPlace = place.name === "remote" || place.name === "diary";
  useEffect(() => {
    if (!live || keepsItsPlace) return;
    return sessionRef.current?.onEvent((ev) => {
      if (ev.kind !== "focus" || !ev.follow || ev.role !== "remote") return;
      // A paired big screen follows only its own phones (two-screen §3.1 rule 4); an unpaired one, any remote (the voice preview).
      const me = sessionRef.current?.me ?? "";
      const mine = rememberedPairs().filter((p) => p.stage.device === me);
      if (mine.length > 0 && !mine.some((p) => p.remote.device === ev.device)) return;
      // "Bring to phone" from a paired phone: the view is on the phone now, and this screen holds (two-screen §4.4).
      if (ev.held) {
        if (mine.length > 0) setHeld(ev.focus);
        return;
      }
      setHeld(null);
      if (ev.focus.cardId) voiceRef.current?.setFocusCardId(ev.focus.cardId);
      if (window.location.hash !== ev.focus.hash) window.location.hash = ev.focus.hash.slice(1);
    });
  }, [live, keepsItsPlace]);
  return null;
}

/** The phone follows its big screen's moves of the view (client/handoff.ts). */
function FollowStage() {
  useFollowStage();
  return null;
}

/** On a paired phone, over a place it shows on its own: the one way to send it to the big screen. */
function ShowOnBigScreenBar() {
  const handoff = useHandoff();
  const voice = useVoice();
  return (
    <div className="handoff-bar panel row" role="group" aria-label="Big screen">
      <span className="t-small grow">{handoff.other ? `On this phone. ${handoff.other.name} is your big screen.` : "On this phone."}</span>
      <button type="button" className="btn" onClick={() => {
        const said = handoff.move("stage");
        voice?.say(said);
      }}>
        Show on big screen <span aria-hidden="true">↑</span>
      </button>
    </div>
  );
}

/** The big screen while the phone has the view (two-screen §4.4): calm, one sentence, and the way back. */
function Held({ label }: { label: string }) {
  const handoff = useHandoff();
  const voice = useVoice();
  const phone = handoff.other?.name ?? "your phone";
  return (
    <section className="held stack" aria-labelledby="held-title">
      <p id="held-title" className="t-heading row">
        <StatusGlyph status="waiting" size="lg" />
        <span>
          Now on {phone}: {label}.
        </span>
      </p>
      <p className="t-small">Say “show it on the big screen” or press Show here.</p>
      <div>
        <button type="button" className="btn" onClick={() => {
        const said = handoff.move("stage");
        voice?.say(said);
      }}>
          Show here
        </button>
      </div>
    </section>
  );
}

/** On a paired big screen: hand the view to the phone (two-screen §3.2). */
function BringToPhoneButton({ phone }: { phone: boolean }) {
  const handoff = useHandoff();
  const voice = useVoice();
  const place = usePlace();
  if (place.name === "diary" || handoff.side !== "stage" || handoff.viewOn !== "stage") return null;
  const name = `Bring to ${handoff.other?.name ?? "phone"}`;
  return (
    <button type="button" className="btn btn-quiet" aria-label={name} title={name} onClick={() => {
        const said = handoff.move("phone");
        voice?.say(said);
      }}>
      <span aria-hidden="true">↓</span>
      {!phone && <span>Bring to phone</span>}
    </button>
  );
}
