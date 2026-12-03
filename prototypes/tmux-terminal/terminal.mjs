import { Terminal } from '/xterm.mjs';
import { FitAddon } from '/fit.mjs';

const sessionsView = document.querySelector('#sessions');
const list = document.querySelector('#session-list');
const listStatus = document.querySelector('#list-status');
const refresh = document.querySelector('#refresh');
const sessionView = document.querySelector('#session');
const sessionTitle = document.querySelector('#session-title');
const view = document.querySelector('#terminal');
const status = document.querySelector('#terminal-status');
const connection = document.querySelector('#connection');
const keyboard = document.querySelector('#keyboard');
const control = document.querySelector('#control');
const token = location.hash.slice(1);
if (location.hash) history.replaceState(null, '', location.pathname);

let term;
let fit;
let socket;
let selected;
let interactive = false;
let loading = false;
let lastList;
const send = (message) => {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
};

new ResizeObserver(() => {
  if (!sessionView.hidden) fit?.fit();
}).observe(view);

function openTerminal() {
  term?.dispose();
  term = new Terminal({
    disableStdin: true,
    fontSize: 14,
    scrollback: 1000,
    theme: { background: '#151915', foreground: '#ecefe7' },
  });
  fit = new FitAddon();
  term.loadAddon(fit);
  term.open(view);
  fit.fit();
  term.onResize((size) => send({ type: 'resize', ...size }));
  term.onData((data) => {
    if (interactive) send({ type: 'input', data });
  });
}

async function refreshSessions() {
  if (loading || sessionsView.hidden) return;
  if (!/^[\w-]{43}$/.test(token)) {
    listStatus.textContent = 'Open your private pairing link to see active sessions.';
    refresh.disabled = true;
    return;
  }
  loading = true;
  refresh.disabled = true;
  try {
    const response = await fetch('/api/sessions', { headers: { Authorization: `Bearer ${token}` } });
    if (response.status === 401) {
      listStatus.textContent = 'Pairing expired. Open a current private pairing link.';
      list.replaceChildren();
      lastList = undefined;
      return;
    }
    if (!response.ok) throw new Error('Session list unavailable');
    const { sessions, demo } = await response.json();
    const count = `${sessions.length} active ${sessions.length === 1 ? 'session' : 'sessions'}`;
    const message = sessions.length ? `${count}${demo ? ' · Demo' : ''}` : 'No active Arcadia sessions.';
    if (listStatus.textContent !== message) listStatus.textContent = message;
    const result = JSON.stringify(sessions);
    if (result === lastList) return;
    lastList = result;
    list.replaceChildren(...sessions.map((session) => sessionRow(session, demo)));
  } catch {
    listStatus.textContent = 'Could not refresh active sessions. Try Refresh.';
  } finally {
    loading = false;
    refresh.disabled = false;
  }
}

function sessionRow(session, demo) {
  const row = document.createElement('li');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'session-row';
  const name = document.createElement('span');
  name.className = 'session-name';
  name.textContent = session.name;
  const mode = document.createElement('span');
  mode.className = session.interactive ? 'mode interactive' : 'mode';
  mode.textContent = session.interactive ? 'Interactive' : 'Read-only';
  const detail = document.createElement('span');
  detail.className = 'row-detail';
  detail.textContent = demo && session.interactive ? 'Open and type ping' : 'Open terminal';
  button.append(name, mode, detail);
  button.addEventListener('click', () => {
    selected = session;
    sessionsView.hidden = true;
    sessionView.hidden = false;
    sessionTitle.textContent = session.name;
    sessionTitle.focus();
    connect();
  });
  row.append(button);
  return row;
}

function connect() {
  openTerminal();
  status.textContent = 'Opening session…';
  connection.textContent = 'Disconnect';
  connection.disabled = false;
  const url = new URL('/terminal', location.href);
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const opened = new WebSocket(url);
  socket = opened;
  opened.binaryType = 'arraybuffer';
  opened.addEventListener('open', () => {
    if (socket !== opened) return;
    send({ type: 'attach', token, session: selected.key, cols: term.cols, rows: term.rows });
  });
  opened.addEventListener('message', ({ data }) => {
    if (socket !== opened) return;
    if (typeof data !== 'string') {
      term.write(new Uint8Array(data));
      return;
    }
    const message = JSON.parse(data);
    if (message.type === 'ready') {
      control.hidden = !message.controlAvailable;
      control.disabled = false;
      updateInput(message.interactive);
    } else if (message.type === 'control') {
      control.disabled = false;
      updateInput(message.interactive);
      if (message.busy) status.textContent = 'Read-only · Another browser has control';
    }
  });
  opened.addEventListener('close', ({ reason }) => {
    if (socket !== opened) return;
    socket = undefined;
    resetInput();
    status.textContent = reason || 'Disconnected';
    connection.textContent = 'Reconnect';
    connection.disabled = false;
  });
}

function updateInput(enabled) {
  interactive = enabled;
  keyboard.hidden = !enabled;
  term.options.disableStdin = !enabled;
  if (!enabled) term.blur();
  control.textContent = enabled ? 'Release control' : 'Take control';
  status.textContent = enabled ? 'Interactive · Connected' : 'Read-only · Connected';
}

function resetInput() {
  interactive = false;
  keyboard.hidden = true;
  control.hidden = true;
  term.options.disableStdin = true;
  term.blur();
}

connection.addEventListener('click', () => {
  if (socket) {
    connection.disabled = true;
    socket.close();
  } else {
    connect();
  }
});
keyboard.addEventListener('click', () => term.focus());
control.addEventListener('click', () => {
  control.disabled = true;
  send({ type: 'control', enabled: !interactive });
});
document.querySelector('#back').addEventListener('click', () => {
  const opened = socket;
  socket = undefined;
  opened?.close();
  resetInput();
  term.dispose();
  term = undefined;
  fit = undefined;
  sessionView.hidden = true;
  sessionsView.hidden = false;
  document.querySelector('#sessions-title').focus();
  void refreshSessions();
});
refresh.addEventListener('click', refreshSessions);
setInterval(refreshSessions, 5000);
void refreshSessions();
