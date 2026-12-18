const landmarks = {
  keep: {
    name: 'Keep', time: '08:45', state: ['done', 'Recorded'],
    glance: 'Capture is on record. You can leave the day’s work where it is.',
    promise: 'I can find the promise again tomorrow.',
    evidence: '17 Dec 2026 · Arcadia’s flow vision is preserved as lesson_79e1652676ed3a54684b.',
    next: 'Recover the original words and all 14 intentions from both recorded Asks.',
    intentions: 'M0 opens the original vision and F01–F14 index.', owner: 'Rowan · Arcadia',
    reason: 'Keep the operator’s intent attached to the work across sessions.',
    review: 'At M0 review, before advancing to M1.',
  },
  focus: {
    name: 'Focus', time: '09:00', state: ['working', 'In focus'],
    glance: 'MIDI Opener and Number Trek can wait until noon.',
    promise: 'I can safely concentrate.', evidence: '09:00 · Arcadia is in focus. The other queues have owners and review times.',
    next: 'At noon, replay the block and check whether a true stop could reach me.',
    intentions: 'F01 · F02 · F05', owner: 'Rowan · Arcadia',
    reason: 'Protect the focus block while keeping a genuine stop visible.', review: '12:00 · Review the focus block.',
  },
  leave: {
    name: 'Leave', time: '12:00', state: ['waiting', 'Paused'],
    glance: 'The export rehearsal can wait while you’re away.',
    promise: 'I can walk away and pick up the thread.', evidence: '12:00 · MIDI Opener’s local rehearsal is paused with a return cue.',
    next: 'Reopen the saved thread from a fresh session at tomorrow’s return.',
    intentions: 'F07 · F08 · F12', owner: 'MIDI Opener coordinator',
    reason: 'The operator ended the session with a checkpoint; the rehearsal needs no attention while away.',
    review: '18 Dec · 09:00, or earlier if the operator resumes.',
  },
  time: {
    name: 'Time', time: '13:00', state: ['changed', 'Stale'],
    glance: 'You can skip the old return estimate until Rowan rechecks it.',
    promise: 'My time belongs to me.', evidence: '12:00 · The estimate is for the previous revision. The evidence window is stale.',
    next: 'Rehearse a return on the current revision with the same starting context.',
    intentions: 'F06 · F09 · F13', owner: 'Rowan · Arcadia',
    reason: 'The route changed after the timed run. Keep its result dated and qualify any reuse.',
    review: '15:00 · Rerun on the current revision.',
  },
  choose: {
    name: 'Choose', time: '15:00', state: ['attention', 'Urgent'],
    glance: 'The other queues can wait. One open Card needs you now.',
    promise: 'I can choose what deserves my attention.', evidence: '15:00 · Illustrative open Card: the shared return cue points at an expired checkpoint.',
    next: 'Open the Card in Operator and review the checkpoint before trusting it.',
    intentions: 'F03 · F04 · F14', owner: 'Operator · decision; Rowan · follow-through',
    reason: 'The expired checkpoint could send the next session into the wrong work.',
    review: 'Now · Card remains open until answered or withdrawn.',
  },
  impact: {
    name: 'Impact', time: '16:30', state: ['failed', 'Regressed'],
    glance: 'You can leave the recheck with the Number Trek coordinator.',
    promise: 'My work improves someone’s day.', evidence: '16:30 · A repeat playtest lost the learner’s resume cue. The earlier pass stays dated.',
    next: 'Replay the same learner return after the cue is restored.',
    intentions: 'F10 · F11', owner: 'Number Trek coordinator',
    reason: 'The faster local route skipped the checkpoint used by a returning learner.',
    review: '18 Dec · 10:00, before the next milestone review.',
  },
};

const projects = {
  arcadia: {
    name: 'Arcadia', words: 'Pick up the thread without having to retell it.',
    contribution: 'Arcadia keeps the next instruction within reach across sessions.',
    milestone: 'Return to the saved instruction', supporting: 'Keep the original intent',
    state: ['done', 'Passed rehearsal'],
    evidence: '17 Dec · The restarted session found its next step without a repeated explanation.',
    next: '18 Dec · Replay the same return on the current revision. Rowan owns it.',
  },
  'midi-opener': {
    name: 'MIDI Opener', words: 'Get back to playing the clip I left open.',
    contribution: 'The return could preserve the same clip and playhead.',
    milestone: 'Reopen the last clip', supporting: 'Keep the playhead at the saved point',
    state: ['unknown', 'Evidence missing'],
    evidence: '17 Dec · The clip reopened in a local build. A timed return has no receipt.',
    next: '18 Dec · Record the first timed return. The MIDI Opener coordinator owns it.',
  },
  'number-trek': {
    name: 'Number Trek', words: 'Let a learner continue from their checkpoint.',
    contribution: 'A direct start is quicker for a new round and can erase the resume cue for a returning learner.',
    milestone: 'Resume a saved round', supporting: 'Open a new round faster',
    state: ['failed', 'Regressed'],
    evidence: '17 Dec · Repeat rehearsal lost the resume cue after the direct-start change.',
    next: '18 Dec · Recheck the saved-round route. The Number Trek coordinator owns it.',
  },
};

const shapes = {
  done: '<circle cx="8" cy="8" r="6" fill="currentColor"/>',
  working: '<circle cx="8" cy="8" r="6" stroke-dasharray="27 11"/>',
  waiting: '<path d="M12 3.5a6 6 0 1 0 2 5"/><path d="M7 6v4m2-4v4"/>',
  idle: '<circle cx="8" cy="8" r="6" stroke-dasharray="2 2"/>',
  changed: '<path d="M13 6a5.5 5.5 0 1 0 0 4M10 6h3V3M8 5.5V8l2 1"/>',
  attention: '<path d="M8 1.5 15 14H1z" fill="currentColor" stroke="none"/>',
  failed: '<circle cx="8" cy="8" r="6"/><path d="m5.5 5.5 5 5m0-5-5 5"/>',
  unknown: '<path d="M8 1.5 14.5 8 8 14.5 1.5 8z"/>',
};

function status([kind, label]) {
  return `<span class="status"><svg data-kind="${kind}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">${shapes[kind]}</svg>${label}</span>`;
}

function facts(entries) {
  return `<dl class="facts">${entries.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>`;
}

function intro(label, title, sentence = '') {
  return `<div class="intro"><p class="eyebrow">${label}</p><h1 tabindex="-1">${title}</h1>${sentence ? `<p>${sentence}</p>` : ''}</div>`;
}

function back(path, label) {
  return `<a class="action back" href="${path}"><span aria-hidden="true">←</span>${label}</a>`;
}

function dayExtra(key) {
  if (key === 'keep') return `<details><summary>Original capture record</summary><div class="stack">
    <p>The operator captured the aim of reducing interruption and context switching during focus. The pinned lesson and two recorded Asks keep the original wording and intentions.</p>
    <p class="fine">operator-flow-vision-20261217 · iris-vision-board-20261217</p>
    <p class="fine"><code>arcadia agent-ask vision --json</code></p>
    <a class="action" href="https://github.com/pmark/arcadia/pull/3655">M0.1 implementation receipt</a>
  </div></details>`;
  if (key === 'focus') return `<details><summary>Illustrative M1 timeline</summary><ol class="timeline">
    <li><time datetime="09:00">09:00</time> · Arcadia focus starts.</li>
    <li><time datetime="09:20">09:20</time> · MIDI Opener result waits in its project.</li>
    <li><time datetime="10:05">10:05</time> · Number Trek update waits for noon.</li>
    <li><time datetime="12:00">12:00</time> · Read both updates and run the stop drill.</li>
  </ol></details>`;
  if (key === 'impact') return `<details><summary>Postcard and correction</summary>${postcard('number-trek')}</details>`;
  return '';
}

function day(key) {
  const selected = landmarks[key];
  const route = Object.entries(landmarks).map(([id, item]) => {
    const current = id === key ? ' aria-current="step"' : '';
    const state = id === key ? item.state : ['idle', ''];
    return `<li><a id="stop-${id}" href="#${id}"${current}><span class="stack"><span class="stop-name">${item.name}</span><time class="eyebrow" datetime="${item.time}">${item.time}</time></span>${status(state)}</a></li>`;
  }).join('');
  return `${intro('Illustrative day · Thu 17 Dec', 'A day in Arcadia', selected.glance)}
  <div class="layout">
    <nav aria-label="Day landmarks"><ol class="route" role="list">${route}</ol></nav>
    <section class="panel proof${key === 'choose' ? ' interrupt' : ''}" aria-label="Selected promise">
      <div class="stack">${status(selected.state)}<h2>${selected.promise}</h2></div>
      ${facts([['Latest evidence', selected.evidence], ['Next proof', selected.next]])}
      <details><summary>${selected.name} · intentions and review</summary>
        ${facts([['Intentions', selected.intentions], ['Owner', selected.owner], ['Reason', selected.reason], ['Next review', selected.review]])}
      </details>
      ${dayExtra(key)}
    </section>
  </div>`;
}

function postcard(project) {
  if (project === 'arcadia') return `<dl class="facts postcard">
    <div><dt>Before · 16 Dec · Rehearsal</dt><dd>6 min 20 s and a repeated explanation to get to the next instruction.</dd></div>
    <div><dt>After · 17 Dec · Rehearsal</dt><dd>1 min 40 s to the next instruction from the saved checkpoint.</dd></div>
  </dl>`;
  return `<dl class="facts postcard">
    <div><dt>Before · 16 Dec · Rehearsal</dt><dd>A returning learner had to find their place again.</dd></div>
    <div><dt>After · 17 Dec 11:00 · Rehearsal passed</dt><dd>The saved round reopened with the cue intact.</dd></div>
    <div class="correction"><dt>${status(['failed', 'Correction · 17 Dec 16:30'])}</dt><dd>The repeat on the newer build skipped the cue. Proof reopened with the Number Trek coordinator.</dd></div>
  </dl>`;
}

function vision(dayKey) {
  const base = `#${dayKey}/vision/return`;
  const links = Object.entries(projects).map(([key, project]) => `<li>
    <a class="room-link" id="room-${key}" href="${base}/${key}" data-room="${key}">
      <span class="row"><img class="mark" src="../themes/marks/${key}.svg" alt=""><strong>${project.name}</strong></span><span aria-hidden="true">→</span>
    </a></li>`).join('');
  return `${back(`#${dayKey}`, `Back to ${landmarks[dayKey].name}`)}
  ${intro('Portfolio aspiration · Illustrative', 'Return without losing the thread')}
  <div class="layout">
    <section class="panel" aria-label="Portfolio aspiration sources">
      <div class="stack"><p class="eyebrow">Operator’s words · Example declaration</p><blockquote>“I want to come back tomorrow and know where to begin.”</blockquote></div>
      <div class="stack"><p class="eyebrow">Arcadia’s interpretation · Suggested</p><p>A saved return cue may help across projects.</p></div>
      <div class="stack"><h2>Contributing projects</h2><ul class="route rooms" role="list">${links}</ul></div>
    </section>
    <section class="panel" aria-labelledby="measure-title">
      <div class="stack"><p class="eyebrow">Observed evidence · Example rehearsal</p><h2 id="measure-title">Time to find the next step</h2><p class="fine">Arcadia · same restart task on both days</p></div>
      <dl class="measure"><div><dt>16 Dec</dt><dd><strong>6 min 20 s</strong></dd></div><span aria-hidden="true">→</span><div><dt>17 Dec</dt><dd><strong>1 min 40 s</strong></dd></div></dl>
      <a class="action" href="${base}/arcadia/return">Open Arcadia’s evidence</a>
      <details><summary>Tension, missing evidence and revision</summary><div class="stack">
        <p><strong>Disagreement.</strong> The Number Trek coordinator favours a faster new round. The return rehearsal lost the saved cue.</p>
        <p><strong>Unknown.</strong> MIDI Opener lacks a timed return receipt. No cross-project result can be claimed.</p>
        <p><strong>Suggested revision.</strong> “Resume from the last meaningful checkpoint.” Keep the operator’s existing declaration in force until their explicit revision.</p>
      </div></details>
    </section>
  </div>`;
}

function projectRoom(base, key) {
  const project = projects[key];
  return `${back(base, 'Back to portfolio aspiration')}
  ${intro('Project vision · Illustrative', project.name)}
  <div class="layout">
    <section class="panel room" data-room="${key}" aria-label="Project vision sources">
      <div class="stack"><p class="eyebrow">Operator’s words · Example declaration</p><blockquote>“${project.words}”</blockquote></div>
      <div class="stack"><p class="eyebrow">Arcadia’s interpretation · Suggested link</p><p>${project.contribution}</p></div>
    </section>
    <section class="panel" aria-label="Project milestones">
      <h2>Milestones</h2>
      <ul class="route" role="list">
        <li><a class="room-link" id="milestone-link" data-room="${key}" href="${base}/${key}/return"><strong>${project.milestone}</strong>${status(project.state)}</a></li>
        <li><div class="facts"><div><strong>${project.supporting}</strong>${status(['idle', 'Separate milestone'])}</div></div></li>
      </ul>
    </section>
  </div>`;
}

function milestone(base, key) {
  const project = projects[key];
  const evidence = key === 'midi-opener' ? '<p class="fine">A dated comparison appears once a comparable before/after receipt is recorded.</p>' : postcard(key);
  const outcome = {
    arcadia: 'Reached in the rehearsal.',
    'number-trek': 'Earlier pass preserved. Current check failed.',
    'midi-opener': 'Timed return unknown.',
  }[key];
  return `${back(`${base}/${key}`, `Back to ${project.name}`)}
  ${intro(`${project.name} · Illustrative milestone`, project.milestone)}
  <div class="layout">
    <section class="panel room" data-room="${key}" aria-label="Selected milestone">
      <div class="stack">${status(project.state)}<h2>${project.words}</h2></div>
      ${facts([['Latest evidence', project.evidence], ['Next proof', project.next]])}
      <a class="action" href="${base}">Return to the portfolio aspiration</a>
    </section>
    <section class="panel" aria-label="Milestone review"><h2>Milestone review</h2>${evidence}
      <details><summary>Evidence boundaries</summary>
        ${facts([['Built', 'Example candidate'], ['Reachable', 'Rehearsal only'], ['Observed benefit', outcome], ['Operator recognition', 'Unknown · no acknowledgment recorded']])}
      </details>
    </section>
  </div>`;
}

const view = document.querySelector('#view');
const dayLink = document.querySelector('#day-link');
const visionLink = document.querySelector('#vision-link');
const scheme = matchMedia('(prefers-color-scheme: dark)');
function applyScheme() {
  document.documentElement.dataset.scheme = scheme.matches ? 'dark' : 'light';
}
scheme.addEventListener('change', applyScheme);
applyScheme();

function render(event) {
  const [requested, area, aspiration, project, stop] = location.hash.slice(1).split('/');
  const key = Object.hasOwn(landmarks, requested) ? requested : 'focus';
  const isVision = area === 'vision' && aspiration === 'return';
  const hasProject = Object.hasOwn(projects, project);
  const base = `#${key}/vision/return`;
  dayLink.href = `#${key}`;
  visionLink.href = base;
  dayLink.toggleAttribute('aria-current', !isVision);
  visionLink.toggleAttribute('aria-current', isVision);
  (isVision ? visionLink : dayLink).setAttribute('aria-current', 'page');
  view.innerHTML = !isVision ? day(key)
    : !hasProject ? vision(key)
    : stop === 'return' ? milestone(base, project)
    : projectRoom(base, project);
  if (!event) return;
  const [, previousArea, , previousProject, previousStop] = new URL(event.oldURL).hash.slice(1).split('/');
  let restore = isVision ? null : previousArea === 'vision' ? visionLink : document.querySelector('[aria-current="step"]');
  if (isVision && !hasProject && Object.hasOwn(projects, previousProject)) restore = document.getElementById(`room-${previousProject}`);
  if (isVision && hasProject && !stop && previousStop) restore = document.querySelector('#milestone-link');
  (restore || view.querySelector('h1')).focus();
}

addEventListener('hashchange', render);
render();
