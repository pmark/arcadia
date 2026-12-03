import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { isIPv4 } from 'node:net';
import { networkInterfaces } from 'node:os';
import { parseArgs } from 'node:util';
import { spawn } from 'node-pty';
import { WebSocket, WebSocketServer } from 'ws';
import { demoNames, startDemo } from './demo.mjs';

const { values } = parseArgs({ options: {
  session: { type: 'string', multiple: true, default: [] },
  socket: { type: 'string' },
  port: { type: 'string', default: '58326' },
  origin: { type: 'string' },
  'tailscale-login': { type: 'string' },
  interactive: { type: 'boolean' },
  demo: { type: 'boolean' },
  'tailnet-address': { type: 'string' },
} });
const namePattern = /^arcadia-[\w-]+$/;
const port = Number(values.port);
const tailnetAddress = values['tailnet-address'];
const tailscaleLogin = values['tailscale-login'];
if (values.session.some((name) => !namePattern.test(name)) ||
    !Number.isInteger(port) || port < 1 || port > 65535 ||
    (values.interactive && values.session.length === 0)) {
  throw new Error('Use exact arcadia-<name> values for --session, a valid --port, and --session with --interactive.');
}
if (values.demo && (values.session.length || values.socket || values.interactive || values.origin || tailscaleLogin)) {
  throw new Error('Demo uses its own tmux server and sessions.');
}
if (tailnetAddress) {
  const octets = tailnetAddress.split('.').map(Number);
  const assigned = Object.entries(networkInterfaces()).some(([name, addresses]) =>
    /^(utun\d+|tailscale\d+)$/.test(name) && addresses.some(({ address }) => address === tailnetAddress));
  if (!values.demo || !isIPv4(tailnetAddress) || octets[0] !== 100 || octets[1] < 64 || octets[1] > 127 || !assigned) {
    throw new Error('--tailnet-address requires demo mode and this host’s assigned Tailscale IPv4 address.');
  }
}
const host = tailnetAddress ?? '127.0.0.1';
const listener = new URL(`http://${host}:${port}`);
const origin = values.origin ? new URL(values.origin) : listener;
if (values.origin && (origin.protocol !== 'https:' || origin.origin !== values.origin || (values.interactive && !tailscaleLogin))) {
  throw new Error('--origin requires exact HTTPS and an explicit Tailscale login for keyboard access.');
}
if (tailscaleLogin !== undefined && (!tailscaleLogin.trim() || !values.origin ||
    !origin.hostname.endsWith('.ts.net') || values.session.length === 0)) {
  throw new Error('--tailscale-login requires a Tailscale HTTPS origin and exact --session names.');
}

const env = { ...process.env };
delete env.TMUX;
delete env.TMUX_PANE;
const socketPath = values.demo ? startDemo(env) : values.socket;
const tmuxOptions = socketPath ? ['-S', socketPath] : [];
const allowed = new Set(values.demo ? demoNames : values.session);
let pinnedSessions;

function activeSessions() {
  let output;
  try {
    output = execFileSync('tmux', [...tmuxOptions, 'list-sessions', '-F',
      '#{pid}\t#{start_time}\t#{session_id}\t#{session_created}\t#{q:session_name}'], {
      env, encoding: 'utf8', timeout: 2000, maxBuffer: 256 * 1024, stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch (error) {
    if (error.status === 1) return [];
    throw error;
  }
  return output.split('\n').flatMap((line) => {
    const [pid, started, id, created, name] = line.split('\t');
    if (!id || !/^\$\d+$/.test(id) || !name || !namePattern.test(name) || (allowed.size && !allowed.has(name))) return [];
    const key = createHash('sha256').update(line).digest('base64url');
    if (pinnedSessions && !pinnedSessions.has(key)) return [];
    const interactive = values.demo ? name === demoNames[0] : !!values.interactive;
    return [{ key, id, name, interactive, instance: `${pid}/${started}/${id}/${created}` }];
  }).sort((a, b) => a.name.localeCompare(b.name));
}

if (tailscaleLogin) {
  const sessions = activeSessions();
  if (sessions.length !== allowed.size) throw new Error('Every approved session must be running at startup.');
  pinnedSessions = new Set(sessions.map(({ key }) => key));
}

const token = randomBytes(32).toString('base64url');
const validHosts = new Set([listener.host, origin.host]);
// The Serve proxy strips incoming identity headers. The listener stays on
// loopback and the per-launch secret is still required for inventory and I/O.
function allowedRequest(request) {
  if (!validHosts.has(request.headers.host)) return false;
  return !tailscaleLogin || (request.socket.remoteAddress === '127.0.0.1' &&
    request.headers.host === origin.host && request.headers['tailscale-user-login'] === tailscaleLogin);
}
const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/sessions', ['index.html', 'text/html']],
  ['/style.css', ['style.css', 'text/css']],
  ['/terminal.mjs', ['terminal.mjs', 'text/javascript']],
  ['/xterm.mjs', ['node_modules/@xterm/xterm/lib/xterm.mjs', 'text/javascript']],
  ['/xterm.css', ['node_modules/@xterm/xterm/css/xterm.css', 'text/css']],
  ['/fit.mjs', ['node_modules/@xterm/addon-fit/lib/addon-fit.mjs', 'text/javascript']],
].map(([route, [file, type]]) => [route, {
  type, content: readFileSync(new URL(file, import.meta.url)),
}]));
const server = createServer((request, response) => {
  if (request.method !== 'GET' || !allowedRequest(request)) {
    response.writeHead(404).end();
    return;
  }
  if (request.url === '/api/sessions') {
    if (request.headers.authorization !== `Bearer ${token}`) {
      response.writeHead(401, { 'Cache-Control': 'no-store' }).end();
      return;
    }
    try {
      const sessions = activeSessions().map(({ key, name, interactive }) => ({ key, name, interactive }));
      response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        .end(JSON.stringify({ demo: !!values.demo, sessions }));
    } catch {
      response.writeHead(503, { 'Cache-Control': 'no-store' }).end();
    }
    return;
  }
  const asset = assets.get(request.url);
  if (!asset) {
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
      `connect-src 'self' ${socketOrigin}; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
  }).end(asset.content);
});

const sockets = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
const controllers = new Map();
server.on('upgrade', (request, connection, head) => {
  if (request.url !== '/terminal' || !allowedRequest(request) ||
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
  let session;
  let inputEnabled = false;
  const releaseControl = () => {
    if (controllers.get(session?.key) === socket) controllers.delete(session.key);
    inputEnabled = false;
  };
  const authTimeout = setTimeout(() => socket.close(1008, 'Pairing expired'), 5000);
  const cleanup = () => {
    clearTimeout(authTimeout);
    releaseControl();
    client?.kill();
    client = undefined;
  };
  socket.on('error', () => socket.terminate());
  socket.on('close', cleanup);
  socket.on('message', (data, binary) => {
    if (socket.readyState !== WebSocket.OPEN) return;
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
        session = activeSessions().find(({ key }) => key === message.session);
        if (!session) throw new Error('Session ended or changed');
        // The bridge blocks input in viewer mode. A native read-only client
        // can make Arcadia's own tmux commands fail when tmux selects it.
        inputEnabled = session.interactive && !tailscaleLogin;
        const flags = inputEnabled ? [] : ['-f', 'ignore-size'];
        // Check the pinned instance in the same tmux command queue as attach.
        // A daemon restart can otherwise reuse a session ID between processes.
        const attach = tailscaleLogin ? ['if-shell', '-F', '-t', `=${session.name}:`,
          `#{==:#{pid}/#{start_time}/#{session_id}/#{session_created},${session.instance}}`,
          `attach-session -f ignore-size -t =${session.name}`] : ['attach-session', ...flags, '-t', session.id];
        client = spawn('tmux', [...tmuxOptions, ...attach], {
          ...size, env, name: 'xterm-256color',
        });
      } catch (error) {
        console.error('Could not attach tmux:', error.message);
        socket.close(1011, 'Session unavailable');
        return;
      }
      socket.send(JSON.stringify({ type: 'ready', session: session.name, interactive: inputEnabled,
        controlAvailable: !!tailscaleLogin && session.interactive }));
      client.onData((output) => {
        if (socket.readyState !== WebSocket.OPEN) return;
        if (socket.bufferedAmount > 1024 * 1024) socket.terminate();
        else socket.send(Buffer.from(output));
      });
      client.onExit(() => {
        releaseControl();
        client = undefined;
        socket.close(4000, 'tmux detached');
      });
      return;
    }
    if (message?.type === 'resize') {
      const size = terminalSize(message);
      if (size) client.resize(size.cols, size.rows);
    } else if (tailscaleLogin && session.interactive && message?.type === 'control' && typeof message.enabled === 'boolean') {
      const current = controllers.get(session.key);
      const busy = message.enabled && current !== undefined && current !== socket;
      if (!message.enabled) releaseControl();
      else if (!busy) {
        controllers.set(session.key, socket);
        inputEnabled = true;
      }
      socket.send(JSON.stringify({ type: 'control', interactive: inputEnabled, busy }));
    } else if (inputEnabled && message?.type === 'input' && typeof message.data === 'string') {
      client.write(message.data);
    }
  });
});

server.listen(port, host, () => {
  console.log(`Open privately: ${origin.origin}/sessions#${token}`);
  if (tailscaleLogin) {
    setTimeout(() => {
      for (const socket of sockets.clients) socket.terminate();
      server.close();
      server.closeAllConnections();
    }, 30 * 60 * 1000).unref();
  }
});
