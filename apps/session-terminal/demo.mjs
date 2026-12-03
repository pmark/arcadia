import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const demoNames = ['arcadia-demo-console', 'arcadia-demo-monitor'];

export function startDemo(env) {
  const directory = mkdtempSync(join(tmpdir(), 'arc-sessions-'));
  const socket = join(directory, 'tmux');
  const pane = fileURLToPath(new URL('demo-pane.mjs', import.meta.url));
  const tmux = (...args) => execFileSync('tmux', ['-S', socket, '-f', '/dev/null', ...args], {
    env, stdio: 'ignore', timeout: 3000,
  });
  const stop = () => {
    try { tmux('kill-server'); } catch { /* private server already stopped */ }
    rmSync(directory, { recursive: true, force: true });
  };
  process.once('exit', stop);
  tmux('new-session', '-d', '-s', demoNames[0], process.execPath, pane, 'console');
  // Phone input goes to the demo program. Clear tmux's own shell and command bindings.
  tmux('set-option', '-g', 'prefix', 'None');
  tmux('set-option', '-g', 'prefix2', 'None');
  tmux('unbind-key', '-a', '-T', 'prefix');
  tmux('unbind-key', '-a', '-T', 'root');
  tmux('new-session', '-d', '-s', demoNames[1], process.execPath, pane, 'monitor');
  setTimeout(() => process.exit(0), 4 * 60 * 60 * 1000).unref();
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => process.exit(0));
  return socket;
}
