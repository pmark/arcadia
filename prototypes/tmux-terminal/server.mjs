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
  interactive: { type: 'boolean' },
  demo: { type: 'boolean' },
  'tailnet-address': { type: 'string' },
} });
const namePattern = /^arcadia-[\w-]+$/;
const port = Number(values.port);
const tailnetAddress = values['tailnet-address'];
if (values.session.some((name) => !namePattern.test(name)) ||
    !Number.isInteger(port) || port < 1 || port > 65535 ||
    (values.interactive && values.session.length === 0)) {
  throw new Error('Use exact arcadia-<name> values for --session, a valid --port, and --session with --interactive.');
}
if (values.demo && (values.session.length || values.socket || values.interactive || values.origin)) {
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
if (values.origin && (origin.protocol !== 'https:' || origin.origin !== values.origin || values.interactive)) {
  throw new Error('--origin requires an exact HTTPS origin and read-only mode.');
}

const env = { ...process.env };
delete env.TMUX;
delete env.TMUX_PANE;
const socketPath = values.demo ? startDemo(env) : values.socket;
const tmuxOptions = socketPath ? ['-S', socketPath] : [];
const allowed = new Set(values.demo ? demoNames : values.session);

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
    const [, , id, , name] = line.split('\t');
    if (!id || !/^\$\d+$/.test(id) || !name || !namePattern.test(name) || (allowed.size && !allowed.has(name))) return [];
    const key = createHash('sha256').update(line).digest('base64url');
    const interactive = values.demo ? name === demoNames[0] : !!values.interactive;
    return [{ key, id, name, interactive }];
  }).sort((a, b) => a.name.localeCompare(b.name));
}

const token = randomBytes(32).toString('base64url');
const validHosts = new Set([listener.host, origin.host]);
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
  if (request.method !== 'GET' || !validHosts.has(request.headers.host)) {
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
  let session;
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
        session = activeSessions().find(({ key }) => key === message.session);
        if (!session) throw new Error('Session ended or changed');
        // The bridge blocks input in viewer mode. A native read-only client
        // can make Arcadia's own tmux commands fail when tmux selects it.
        const flags = session.interactive ? [] : ['-f', 'ignore-size'];
        client = spawn('tmux', [...tmuxOptions, 'attach-session', ...flags, '-t', session.id], {
          ...size, env, name: 'xterm-256color',
        });
      } catch (error) {
        console.error('Could not attach tmux:', error.message);
        socket.close(1011, 'Session unavailable');
        return;
      }
      socket.send(JSON.stringify({ type: 'ready', session: session.name, interactive: session.interactive }));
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
    } else if (session.interactive && message?.type === 'input' && typeof message.data === 'string') {
      client.write(message.data);
    }
  });
});

server.listen(port, host, () => {
  console.log(`Open privately: ${origin.origin}/sessions#${token}`);
});
