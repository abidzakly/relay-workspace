/**
 * Which part of a running Relay a changed repo path makes stale. Pure.
 *
 * - dashboard: the `app` Docker image (server bundle, web app, shared package, editions, the image recipe).
 * - agent: the host agent, which runs `apps/server/src` from source with tsx (and the shared package with it).
 * - install: dependencies changed, so the host needs `pnpm install` before the agent restarts.
 */

const TEST_RE = /\.(test|spec)\.[cm]?[jt]sx?$/;

const DASHBOARD_PREFIXES = ['apps/server/', 'apps/web/', 'packages/', 'editions/', 'docker/'];
/** Their own images or local secrets: rebuilding `app` with --no-deps never touches them. */
const DASHBOARD_SKIP = ['docker/vpn/', 'docker/tailscale/', 'docker/ngrok/'];
const ROOT_FILES = ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'Dockerfile'];

const isDoc = (p: string) =>
  p.endsWith('.md') && !p.startsWith('apps/web/src/changelog/') && !p.startsWith('editions/');

export function needsDashboard(p: string): boolean {
  if (TEST_RE.test(p) || isDoc(p)) return false;
  if (DASHBOARD_SKIP.some((s) => p.startsWith(s))) return false;
  if (ROOT_FILES.includes(p) || /^compose[^/]*\.ya?ml$/.test(p)) return true;
  return DASHBOARD_PREFIXES.some((s) => p.startsWith(s));
}

export function needsAgent(p: string): boolean {
  if (TEST_RE.test(p) || isDoc(p)) return false;
  return (
    p.startsWith('apps/server/src/') ||
    p.startsWith('packages/shared/') ||
    p === 'apps/server/package.json' ||
    p === 'apps/server/scripts/agent-supervisor.mjs' ||
    isInstall(p)
  );
}

export function isInstall(p: string): boolean {
  return p === 'pnpm-lock.yaml' || p === 'pnpm-workspace.yaml' || /(^|\/)package\.json$/.test(p);
}
