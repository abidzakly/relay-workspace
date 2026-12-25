/**
 * Versions for the release lanes (pre-prod, prod). A lane version is always a plain release: `X.Y.Z` with an optional
 * `+build`, never a `-alpha` pre-release. Whatever develop carries (`1.0.16-alpha-11+67`), the next pre-prod version
 * moves the number on (`1.0.17`) and the build number up (`+68`). The person can always type another one (`1.1.0+68`).
 */

const LANE_RE =
  /^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})(?:\+([0-9]{1,14}))?$/;
const LOOSE_RE = /^["']?(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]*)?(?:\+([0-9A-Za-z.-]+))?["']?$/;

export interface LooseVersion {
  major: number;
  minor: number;
  patch: number;
  /** The digits after `+`, or '' when there is no numeric build. */
  build: string;
  /** true when the version carried a `-…` pre-release (alpha). */
  prerelease: boolean;
}

/** Reads any `X.Y.Z[-pre][+build]`; null when it is not shaped like a version. */
export function parseLooseVersion(version: string | null | undefined): LooseVersion | null {
  if (!version) return null;
  const m = LOOSE_RE.exec(version.trim());
  if (!m) return null;
  const build = m[4] && /^[0-9]+$/.test(m[4]) ? m[4] : '';
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    build,
    prerelease: version.includes('-'),
  };
}

/** A version a pre-prod or prod branch may carry: `X.Y.Z` or `X.Y.Z+build`. */
export function isLaneVersion(version: string): boolean {
  return LANE_RE.test(version.trim());
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/**
 * The next build number after `build`: numeric builds go up by one; a date build (`YYYYMMDD`, or `YYYYMMDDhhmm`)
 * becomes today's, the way `vu` does it for prod. '' when there was none and none is needed.
 */
export function nextBuildNumber(build: string, now: Date = new Date()): string {
  if (build === '') return '';
  const date = `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}`;
  if (/^[0-9]{12}$/.test(build)) return `${date}${pad2(now.getHours())}${pad2(now.getMinutes())}`;
  if (/^[0-9]{8}$/.test(build)) return date > build ? date : (BigInt(build) + 1n).toString();
  return (BigInt(build) + 1n).toString();
}

function maxBuild(a: string, b: string): string {
  if (a === '') return b;
  if (b === '') return a;
  return BigInt(a) >= BigInt(b) ? a : b;
}

export type Lane = 'preprod' | 'prod';

export interface SuggestLaneVersionInput {
  /** The version on the branch being promoted into (pre-prod, or prod). */
  target: string | null | undefined;
  /** The version on the branch the work comes from (develop, or pre-prod). */
  source: string | null | undefined;
  lane: Lane;
  now?: Date;
}

/**
 * The version Relay proposes for a promotion. Never carries a pre-release.
 *
 * - pre-prod: the target's `X.Y.Z` with the patch moved on, and the build one past the higher of both builds.
 * - prod: pre-prod's `X.Y.Z` as it was tested there, with the build one past the higher of both builds.
 *
 * When the target has no version yet, the source's `X.Y.Z` is used as is. null when neither side has one.
 */
export function suggestLaneVersion(input: SuggestLaneVersionInput): string | null {
  const target = parseLooseVersion(input.target);
  const source = parseLooseVersion(input.source);
  const now = input.now ?? new Date();
  const base = target ?? source;
  if (!base) return null;
  const build = nextBuildNumber(maxBuild(target?.build ?? '', source?.build ?? ''), now);
  let core: string;
  if (input.lane === 'prod' && source) {
    core = `${source.major}.${source.minor}.${source.patch}`;
    if (target && core === `${target.major}.${target.minor}.${target.patch}` && build === '') {
      core = `${source.major}.${source.minor}.${source.patch + 1}`;
    }
  } else if (target) {
    core = `${target.major}.${target.minor}.${target.patch + 1}`;
  } else {
    core = `${base.major}.${base.minor}.${base.patch}`;
  }
  return build === '' ? core : `${core}+${build}`;
}

export type VersionPart = 'major' | 'minor' | 'patch';

/**
 * One of the quick choices next to the version field: the target's next major, minor or patch, keeping `build` (the
 * proposed one) as it is. null when `from` is not a version.
 */
export function bumpLaneVersion(
  from: string | null | undefined,
  part: VersionPart,
  build: string,
): string | null {
  const v = parseLooseVersion(from);
  if (!v) return null;
  const core =
    part === 'major'
      ? `${v.major + 1}.0.0`
      : part === 'minor'
        ? `${v.major}.${v.minor + 1}.0`
        : `${v.major}.${v.minor}.${v.patch + 1}`;
  return build === '' ? core : `${core}+${build}`;
}

/** The `+build` of a version, or ''. */
export function buildOf(version: string | null | undefined): string {
  return parseLooseVersion(version)?.build ?? '';
}
