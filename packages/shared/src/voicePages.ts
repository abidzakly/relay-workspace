/**
 * The pages the voice assistant may open, in the browser tab that heard the user. The web app matches simple
 * "buka overview" / "open the board" phrases against `words` itself; the model's `open_page` tool may open any path
 * `isVoicePath` accepts (a page, an MR, a repo's page, a Cockpit chat).
 */

export interface VoicePage {
  /** The page's key in the web app's `nav` locale area. */
  key: string;
  path: string;
  /** Lowercase names the user may say for it (English and Indonesian). */
  words: readonly string[];
}

export const VOICE_PAGES: readonly VoicePage[] = [
  {
    key: 'overview',
    path: '/overview',
    words: ['overview', 'ringkasan', 'dashboard', 'home', 'beranda'],
  },
  { key: 'workspace', path: '/', words: ['workspace', 'ruang kerja'] },
  { key: 'notifications', path: '/notifications', words: ['notifications', 'notifikasi'] },
  { key: 'board', path: '/board', words: ['board', 'papan', 'notion'] },
  {
    key: 'mrs',
    path: '/mrs',
    words: ['mr', 'mrs', 'mr inbox', 'merge request', 'merge requests', 'kotak mr', 'inbox'],
  },
  { key: 'reviews', path: '/reviews', words: ['reviews', 'review', 'code review', 'review kode'] },
  { key: 'branches', path: '/branches', words: ['branches', 'branch'] },
  { key: 'cockpit', path: '/cockpit', words: ['cockpit', 'kokpit', 'chat', 'chats'] },
  { key: 'sync', path: '/sync', words: ['sync', 'sync health', 'kesehatan sinkron', 'sinkron'] },
  { key: 'release', path: '/release', words: ['release', 'rilis'] },
  { key: 'builds', path: '/builds', words: ['builds', 'build'] },
  { key: 'pipelines', path: '/pipelines', words: ['pipelines', 'pipeline'] },
  { key: 'promote', path: '/promote', words: ['promote'] },
  { key: 'kpi', path: '/kpi', words: ['kpi'] },
  { key: 'sprints', path: '/sprints', words: ['sprints', 'sprint', 'sprint atelier'] },
  {
    key: 'meetings',
    path: '/meetings',
    words: ['meetings', 'meeting', 'rapat', 'calendar', 'kalender'],
  },
  { key: 'reader', path: '/reader', words: ['reader', 'pembaca'] },
  { key: 'settings', path: '/settings', words: ['settings', 'pengaturan', 'setting'] },
  { key: 'audit', path: '/audit', words: ['audit', 'audit log'] },
];

const SEG = '[a-z0-9][a-z0-9-]{0,62}';
/** Deeper pages, by pattern (`:repo` = a repo id, `:iid` = an MR number). */
const DEEP: readonly RegExp[] = [
  new RegExp(`^/mrs/${SEG}/\\d+$`),
  new RegExp(`^/review/${SEG}/mr/\\d+$`),
  new RegExp(`^/(branches|pipelines|promote|test-bench|mr-create)/${SEG}$`),
  /^\/cockpit\?session=[a-z0-9-]{8,64}$/,
  /^\/settings#[a-z0-9-]{1,40}$/,
];

/** Can the voice assistant open this path? Only Relay's own pages; never another site. */
export function isVoicePath(path: string): boolean {
  if (VOICE_PAGES.some((p) => p.path === path)) return true;
  return DEEP.some((re) => re.test(path));
}
