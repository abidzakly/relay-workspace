// `pnpm agent`: runs the host agent (src/agent.ts, from source) and starts it again when it asks to, so "Rebuild Relay"
// in the dashboard can restart it after its code changed. Exit 75 = restart, 76 = `pnpm install` then restart; any other
// exit (Ctrl+C included) ends the supervisor with the same code, as a plain `pnpm agent` would.
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RESTART = 75;
const RESTART_INSTALL = 76;

const serverDir = fileURLToPath(new URL('..', import.meta.url));
const rootDir = fileURLToPath(new URL('../../..', import.meta.url));
const tsxCli = fileURLToPath(new URL('../node_modules/tsx/dist/cli.mjs', import.meta.url));

let child = null;
let stopping = false;

function start() {
  child = spawn(process.execPath, [tsxCli, '--env-file-if-exists=../../.env', 'src/agent.ts'], {
    cwd: serverDir,
    stdio: 'inherit',
    env: { ...process.env, RELAY_AGENT_SUPERVISED: '1' },
  });
  child.on('exit', (code, signal) => {
    child = null;
    if (!stopping && (code === RESTART || code === RESTART_INSTALL)) {
      if (code === RESTART_INSTALL) {
        console.log('[agent-supervisor] dependencies changed: pnpm install --frozen-lockfile');
        const r = spawnSync('pnpm', ['install', '--frozen-lockfile'], {
          cwd: rootDir,
          stdio: 'inherit',
          shell: process.platform === 'win32',
        });
        if (r.status !== 0)
          console.warn('[agent-supervisor] pnpm install failed; starting the agent anyway');
      }
      console.log('[agent-supervisor] restarting the host agent');
      start();
      return;
    }
    process.exit(signal ? 1 : (code ?? 0));
  });
}

// Ctrl+C reaches the agent too (same process group): let it close, then leave with its code.
process.on('SIGINT', () => {
  stopping = true;
});
process.on('SIGTERM', () => {
  stopping = true;
  child?.kill('SIGTERM');
});

start();
