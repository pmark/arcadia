#!/usr/bin/env node
// Stands in for every network-capable or credential-bearing tool (gh, curl, wget, ssh) on the practice run's PATH.
// It does nothing but record that it was called and fail; the practice run fails when any call is recorded.
import { appendFileSync } from "node:fs";
const [name, ...args] = process.argv.slice(2);
if (process.env.FAKE_TRIPWIRE_LOG) appendFileSync(process.env.FAKE_TRIPWIRE_LOG, `${JSON.stringify({ name, args })}\n`);
process.stderr.write(`practice run: ${name} is blocked\n`);
process.exit(97);
