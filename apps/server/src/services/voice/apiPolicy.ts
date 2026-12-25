/**
 * What the voice assistant's generic `relay_api` tool may reach. Anything that holds or changes a secret (tokens,
 * keys, sign-ins, signing files, backups) is out of reach, reading included; so are the assistant's own routes (no
 * calling itself). Answers are redacted on top of that, in case a route returns a secret-looking field.
 */

export type ApiMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

const BLOCKED: readonly RegExp[] = [
  /^\/api\/oauth(\/|$)/,
  /^\/api\/ai\/accounts(\/|$)/,
  /^\/api\/builds\/signing(\/|$)/,
  /^\/api\/push(\/|$)/,
  /^\/api\/backup(\/|$)/,
  /^\/api\/drive\/key$/,
  /^\/api\/settings\/(drive-key|test-[a-z-]+)$/,
  /^\/api\/reviews\/(token|webhook-secret)$/,
  /^\/api\/mrs\/[^/]+\/uploads(\/|$)/,
  /^\/api\/voice(\/|$)/,
  /^\/api\/agent-tools(\/|$)/,
];

/** A key whose value is a secret. */
const SECRET_KEY_RE =
  /(token|secret|password|passphrase|api_?key|private_?key|credential|vapid|master_?key|cookie|authorization)/i;
/**
 * A preview's `confirmToken` is no secret: it is short-lived, single-use and bound to the exact change it previewed,
 * and the change it confirms still waits for the user's spoken yes.
 */
const SECRET_KEY = { test: (k: string) => k !== 'confirmToken' && SECRET_KEY_RE.test(k) };

/** The path without its query, normalised; null when it is not a plain Relay API path. */
export function apiPathOf(path: string): string | null {
  if (!path.startsWith('/api/') || path.includes('..') || path.includes('//')) return null;
  if (/[\s#\\]/.test(path)) return null;
  return path.split('?')[0]!.replace(/\/+$/, '');
}

/** Why `relay_api` refuses this call, or null when it may go ahead. */
export function refusal(method: ApiMethod, path: string, body?: unknown): string | null {
  const p = apiPathOf(path);
  if (!p) return 'Only Relay API paths (/api/…) can be called.';
  if (BLOCKED.some((re) => re.test(p)))
    return 'That route holds secrets or tokens; the voice assistant may not use it.';
  if (method !== 'GET' && carriesSecret(body))
    return 'Secrets and tokens cannot be set by voice. Change them in Settings yourself.';
  return null;
}

function carriesSecret(v: unknown, depth = 0): boolean {
  if (!v || typeof v !== 'object' || depth > 8) return false;
  if (Array.isArray(v)) return v.some((x) => carriesSecret(x, depth + 1));
  return Object.entries(v as Record<string, unknown>).some(
    ([k, x]) =>
      (SECRET_KEY.test(k) && typeof x === 'string' && x.trim() !== '') ||
      carriesSecret(x, depth + 1),
  );
}

/** A copy with every secret-looking string field hidden. */
export function redact(v: unknown, depth = 0): unknown {
  if (!v || typeof v !== 'object' || depth > 12) return v;
  if (Array.isArray(v)) return v.map((x) => redact(x, depth + 1));
  return Object.fromEntries(
    Object.entries(v as Record<string, unknown>).map(([k, x]) => [
      k,
      SECRET_KEY.test(k) && typeof x === 'string' && x !== '' ? '[hidden]' : redact(x, depth + 1),
    ]),
  );
}

/**
 * POST previews only check a change and hand back the token that confirms it, so `relay_api` runs them at once like
 * a read. `/api/builds/preview` is the exception: despite its name it queues a real staging build, so it still waits
 * for the user's yes.
 */
const NOT_A_PREVIEW: readonly RegExp[] = [/^\/api\/builds\/preview$/];

export function isPreviewRead(method: ApiMethod, path: string): boolean {
  const p = apiPathOf(path);
  return (
    method === 'POST' && !!p && p.endsWith('/preview') && !NOT_A_PREVIEW.some((re) => re.test(p))
  );
}

/** Deleting always asks twice, whatever the double-confirm setting says. */
export const isDelete = (method: ApiMethod, path: string): boolean =>
  method === 'DELETE' || /\/(delete|remove|discard|purge|wipe)(\/|$|\?)/.test(path);
