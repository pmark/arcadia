import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

function waitForOutput(socket, marker) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off('message', read);
      reject(new Error(`Terminal did not display ${marker}`));
    }, 4000);
    let output = '';
    function read(data, binary) {
      if (!binary) return;
      output += data.toString();
      if (!output.includes(marker)) return;
      clearTimeout(timeout);
      socket.off('message', read);
      resolve();
    }
    socket.on('message', read);
  });
}

test('an attached browser cannot type and does not block native tmux input', { timeout: 15000 }, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'arc-term-'));
  const socketPath = join(directory, 'tmux');
  const session = 'arcadia-terminal-test';
  const target = `=${session}:`;
  const tmux = (...args) => execFileSync('tmux', ['-S', socketPath, ...args], {
    encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let server;
  let socket;
  try {
    tmux('-f', '/dev/null', 'new-session', '-d', '-s', session, '/bin/sh');
    tmux('send-keys', '-t', target, "printf 'ARC_%s\\n' ATTACHED", 'Enter');
    tmux('new-session', '-d', '-s', 'arcadia-unlisted', '/bin/sh');
    const portProbe = createServer().listen(0, '127.0.0.1');
    await once(portProbe, 'listening');
    const port = portProbe.address().port;
    portProbe.close();
    await once(portProbe, 'close');

    server = spawn(process.execPath, [fileURLToPath(new URL('server.mjs', import.meta.url)),
      '--port', String(port), '--socket', socketPath, '--session', session], {
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    const [startup] = await Promise.race([
      once(server.stdout, 'data'),
      once(server, 'exit').then(([code]) => { throw new Error(`Prototype exited ${code}`); }),
    ]);
    const address = new URL(startup.toString().trim().split(' ').at(-1));
    const endpoint = new URL('/api/sessions', address);
    assert.equal((await fetch(endpoint)).status, 401);
    const headers = { Authorization: `Bearer ${address.hash.slice(1)}` };
    const response = await fetch(endpoint, { headers });
    assert.equal(response.status, 200);
    const { sessions } = await response.json();
    assert.deepEqual(sessions.map(({ name, interactive }) => ({ name, interactive })), [{ name: session, interactive: false }]);
    socket = new WebSocket(`ws://${address.host}/terminal`, { origin: address.origin });
    await once(socket, 'open');
    const attached = waitForOutput(socket, 'ARC_ATTACHED');
    socket.send(JSON.stringify({ type: 'attach', token: address.hash.slice(1), session: sessions[0].key, cols: 80, rows: 24 }));
    await attached;

    socket.send(JSON.stringify({ type: 'input', data: 'echo BROWSER_INPUT_PROBE\r' }));
    const processed = once(socket, 'pong');
    socket.ping();
    await processed;

    await Promise.all([
      waitForOutput(socket, 'ARC_NATIVE'),
      Promise.resolve().then(() => tmux('send-keys', '-t', target, "printf 'ARC_%s\\n' NATIVE", 'Enter')),
    ]);
    assert.doesNotMatch(tmux('capture-pane', '-p', '-t', target), /BROWSER_INPUT_PROBE/);
  } finally {
    socket?.terminate();
    server?.kill();
    try { tmux('kill-server'); } catch { /* fixture already stopped */ }
    rmSync(directory, { recursive: true, force: true });
  }
});
