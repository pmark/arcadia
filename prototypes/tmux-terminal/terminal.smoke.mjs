import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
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

function controlReply(socket, enabled) {
  return new Promise((resolve) => {
    function receive(data, binary) {
      if (binary) return;
      const reply = JSON.parse(data.toString());
      if (reply.type !== 'control') return;
      socket.off('message', receive);
      resolve(reply);
    }
    socket.on('message', receive);
    socket.send(JSON.stringify({ type: 'control', enabled }));
  });
}

test('Tailscale login and pairing are required, and one browser can take control', { timeout: 15000 }, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'arc-control-'));
  const socketPath = join(directory, 'tmux');
  const target = 'arcadia-control-test';
  const origin = new URL('https://arcadia-test.example.ts.net');
  const login = 'owner@example.invalid';
  const tmux = (...args) => execFileSync('tmux', ['-S', socketPath, ...args], { timeout: 2000, stdio: 'ignore' });
  const viewers = [];
  let server;
  try {
    tmux('-f', '/dev/null', 'new-session', '-d', '-s', target, '/bin/sh');
    const probe = createServer().listen(0, '127.0.0.1');
    await once(probe, 'listening');
    const port = probe.address().port;
    probe.close();
    await once(probe, 'close');
    server = spawn(process.execPath, [fileURLToPath(new URL('server.mjs', import.meta.url)), '--port', String(port),
      '--socket', socketPath, '--session', target, '--interactive', '--origin', origin.origin, '--tailscale-login', login], {
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    const [startup] = await Promise.race([
      once(server.stdout, 'data'),
      once(server, 'exit').then(([code]) => { throw new Error(`Prototype exited ${code}`); }),
    ]);
    const token = new URL(startup.toString().trim().split(' ').at(-1)).hash.slice(1);
    const inventory = (headers) => new Promise((resolve, reject) => {
      const req = request(`http://127.0.0.1:${port}/api/sessions`, { headers }, (response) => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => { body += chunk; });
        response.on('end', () => resolve({ status: response.statusCode, body }));
        response.on('error', reject);
      });
      req.on('error', reject);
      req.end();
    });
    const identity = { Host: origin.host, 'Tailscale-User-Login': login };
    const authorization = { Authorization: `Bearer ${token}` };
    assert.equal((await inventory({ Host: origin.host, ...authorization })).status, 404);
    assert.equal((await inventory(identity)).status, 401);
    const result = await inventory({ ...identity, ...authorization });
    assert.equal(result.status, 200);
    const { sessions } = JSON.parse(result.body);
    assert.deepEqual(sessions.map(({ name }) => name), [target]);

    async function attach() {
      const socket = new WebSocket(`ws://127.0.0.1:${port}/terminal`, { origin: origin.origin, headers: identity });
      viewers.push(socket);
      await once(socket, 'open');
      const ready = once(socket, 'message');
      socket.send(JSON.stringify({ type: 'attach', token, session: sessions[0].key, cols: 80, rows: 24 }));
      const [data] = await ready;
      assert.deepEqual(JSON.parse(data.toString()), { type: 'ready', session: target, interactive: false, controlAvailable: true });
      return socket;
    }

    const first = await attach();
    const second = await attach();
    assert.deepEqual(await controlReply(first, true), { type: 'control', interactive: true, busy: false });
    assert.deepEqual(await controlReply(second, true), { type: 'control', interactive: false, busy: true });
    const output = waitForOutput(first, 'PHONE_CONTROL');
    first.send(JSON.stringify({ type: 'input', data: "printf 'PHONE_%s\\n' CONTROL\r" }));
    await output;
    assert.deepEqual(await controlReply(first, false), { type: 'control', interactive: false, busy: false });
    assert.deepEqual(await controlReply(second, true), { type: 'control', interactive: true, busy: false });
  } finally {
    for (const viewer of viewers) viewer.terminate();
    server?.kill();
    try { tmux('kill-server'); } catch { /* fixture already stopped */ }
    rmSync(directory, { recursive: true, force: true });
  }
});
