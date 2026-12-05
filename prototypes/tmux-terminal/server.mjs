import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { parseArgs } from 'node:util';
import { spawn } from 'node-pty';
import { WebSocket, WebSocketServer } from 'ws';

const { values } = parseArgs({ options: {
  session: { type: 'string' },
  socket: { type: 'string' },
  port: { type: 'string', default: '58326' },
  origin: { type: 'string' },
  interactive: { type: 'boolean' },
} });
const port = Number(values.port);
if (!values.session || !/^arcadia-[\w-]+$/.test(values.session) ||
    !Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('Use --session arcadia-<name> and an optional valid --port.');
}
const localOrigin = new URL(`http://127.0.0.1:${port}`);
const origin = values.origin ? new URL(values.origin) : localOrigin;
if (values.origin && (origin.protocol !== 'https:' || origin.origin !== values.origin || values.interactive)) {
  throw new Error('--origin requires an exact HTTPS origin and read-only mode.');
}

// Resolve the name once to the tmux session ID. A same-name replacement will
// have a different ID. Refuse a restarted server too, since IDs can be reused.
const tmuxOptions = values.socket ? ['-S', values.socket] : [];
const env = { ...process.env };
delete env.TMUX;
delete env.TMUX_PANE;
const sessionIdentity = (target) => execFileSync('tmux', [
  ...tmuxOptions, 'display-message', '-p', '-t', target,
  '#{pid}\t#{start_time}\t#{session_id}\t#{session_name}',
], { env, encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] }).trimEnd();
const exactTarget = `=${values.session}:`;
const identity = sessionIdentity(exactTarget);
const [, , sessionId, sessionName] = identity.split('\t');
if (!/^\$\d+$/.test(sessionId ?? '') || sessionName !== values.session) {
  throw new Error('The exact Arcadia tmux session could not be resolved.');
}

const token = randomBytes(32).toString('base64url');
const validHosts = new Set([localOrigin.host, origin.host]);
const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/style.css', ['style.css', 'text/css']],
  ['/terminal.mjs', ['terminal.mjs', 'text/javascript']],
  ['/xterm.mjs', ['node_modules/@xterm/xterm/lib/xterm.mjs', 'text/javascript']],
  ['/xterm.css', ['node_modules/@xterm/xterm/css/xterm.css', 'text/css']],
  ['/fit.mjs', ['node_modules/@xterm/addon-fit/lib/addon-fit.mjs', 'text/javascript']],
].map(([route, [file, type]]) => [route, {
  type, content: readFileSync(new URL(file, import.meta.url)),
}]));
const server = createServer((request, response) => {
  const asset = assets.get(request.url);
  if (request.method !== 'GET' || !validHosts.has(request.headers.host) || !asset) {
    response.writeHead(404).end();
    return;
  }
  const socketOrigin = origin.origin.replace(/^http/, 'ws');
  response.writeHead(200, {
    'Content-Type': `${asset.type}; charset=utf-8`,
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; ` +
      `connect-src ${socketOrigin}; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
  }).end(asset.content);
});

const sockets = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
server.on('upgrade', (request, connection, head) => {
  if (request.url !== '/terminal' || !validHosts.has(request.headers.host) ||
      request.headers.origin !== origin.origin || sockets.clients.size >= 4) {
    connection.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    return;
  }
  sockets.handleUpgrade(request, connection, head, (socket) => sockets.emit('connection', socket));
});

function terminalSize(message) {
  const { cols, rows } = message ?? {};
  return Number.isInteger(cols) && cols >= 2 && cols <= 400 &&
    Number.isInteger(rows) && rows >= 2 && rows <= 200 ? { cols, rows } : null;
}

sockets.on('connection', (socket) => {
  let client;
  const authTimeout = setTimeout(() => socket.close(1008, 'Pairing expired'), 5000);
  const cleanup = () => {
    clearTimeout(authTimeout);
    client?.kill();
    client = undefined;
  };
  socket.on('error', () => socket.terminate());
  socket.on('close', cleanup);
  socket.on('message', (data, binary) => {
    let message;
    try { message = binary ? null : JSON.parse(data.toString()); } catch { /* invalid message */ }
    if (!client) {
      const size = terminalSize(message);
      if (message?.type !== 'attach' || message.token !== token || !size) {
        socket.close(1008, 'Pairing denied');
        return;
      }
      clearTimeout(authTimeout);
      try {
        if (sessionIdentity(exactTarget) !== identity) throw new Error('Session replaced');
        // The bridge blocks input in viewer mode. A native read-only client
        // can make Arcadia's own tmux commands fail when tmux selects it.
        const flags = values.interactive ? [] : ['-f', 'ignore-size'];
        client = spawn('tmux', [...tmuxOptions, 'attach-session', ...flags, '-t', sessionId], {
          ...size, env, name: 'xterm-256color',
        });
      } catch (error) {
        console.error('Could not attach tmux:', error.message);
        socket.close(1011, 'Session unavailable');
        return;
      }
      socket.send(JSON.stringify({ type: 'ready', session: sessionName, interactive: !!values.interactive }));
      client.onData((output) => {
        if (socket.readyState !== WebSocket.OPEN) return;
        if (socket.bufferedAmount > 1024 * 1024) socket.terminate();
        else socket.send(Buffer.from(output));
      });
      client.onExit(() => {
        client = undefined;
        socket.close(4000, 'tmux detached');
      });
      return;
    }
    if (message?.type === 'resize') {
      const size = terminalSize(message);
      if (size) client.resize(size.cols, size.rows);
    } else if (values.interactive && message?.type === 'input' && typeof message.data === 'string') {
      client.write(message.data);
    }
  });
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Open privately: ${origin.origin}/#${token}`);
});
