import { Terminal } from '/xterm.mjs';
import { FitAddon } from '/fit.mjs';

const view = document.querySelector('#terminal');
const status = document.querySelector('#status');
const connection = document.querySelector('#connection');
const token = location.hash.slice(1);
if (location.hash) history.replaceState(null, '', location.pathname);

const term = new Terminal({
  disableStdin: true,
  fontSize: 14,
  scrollback: 1000,
  theme: { background: '#151714', foreground: '#eeeae1' },
});
const fit = new FitAddon();
term.loadAddon(fit);
term.open(view);

let socket;
let interactive = false;
const dimensions = () => ({ cols: term.cols, rows: term.rows });
const send = (message) => {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
};

new ResizeObserver(() => fit.fit()).observe(view);
term.onResize((size) => send({ type: 'resize', ...size }));
term.onData((data) => {
  if (interactive) send({ type: 'input', data });
});

function connect() {
  if (!/^[\w-]{43}$/.test(token)) {
    status.textContent = 'Open the pairing link printed by the prototype server.';
    return;
  }
  term.reset();
  term.clear();
  fit.fit();
  status.textContent = 'Opening session…';
  connection.textContent = 'Disconnect';
  connection.disabled = false;
  const url = new URL('/terminal', location.href);
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  socket = new WebSocket(url);
  socket.binaryType = 'arraybuffer';
  socket.addEventListener('open', () => send({ type: 'attach', token, ...dimensions() }));
  socket.addEventListener('message', ({ data }) => {
    if (typeof data !== 'string') {
      term.write(new Uint8Array(data));
      return;
    }
    const message = JSON.parse(data);
    if (message.type !== 'ready') return;
    interactive = message.interactive;
    term.options.disableStdin = !interactive;
    const mode = interactive ? 'Interactive' : 'Read-only';
    status.textContent = `${mode} · ${message.session}`;
  });
  socket.addEventListener('close', ({ reason }) => {
    socket = undefined;
    interactive = false;
    term.options.disableStdin = true;
    status.textContent = reason || 'Disconnected';
    connection.textContent = 'Reconnect';
    connection.disabled = false;
  });
}

connection.addEventListener('click', () => {
  if (socket) {
    connection.disabled = true;
    socket.close();
  } else {
    connect();
  }
});
connect();
