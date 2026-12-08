#!/usr/bin/env node
// Stands in for `docker compose exec`: runs the rest of argv unchanged.
import { spawnSync } from 'node:child_process';
const [command = '', ...rest] = process.argv.slice(2);
const result = spawnSync(command, rest, { stdio: 'inherit' });
process.exit(result.status ?? 1);
