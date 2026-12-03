import { chmodSync, existsSync, statSync } from 'node:fs';

// node-pty 1.1.0 publishes its macOS helper without the executable bit.
if (process.platform === 'darwin') {
  const helper = new URL(`node_modules/node-pty/prebuilds/darwin-${process.arch}/spawn-helper`, import.meta.url);
  if (existsSync(helper)) chmodSync(helper, statSync(helper).mode | 0o100);
}
