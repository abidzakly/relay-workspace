import { copyFile, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  CHAT_SLIM_KEEP_TURNS,
  type ChatBreakdown,
  type ChatLeftover,
  type ChatSizeParts,
  type ChatSlimResult,
  type ChatStorageItem,
  type ChatStorageOp,
  type CockpitSession,
} from '@relay/shared';
import { CockpitHostError } from '../host';
import type { PersistedSpec } from '../sessionStore';
import { Tally, oldAttachmentGroups, slimClaude, tallyClaude, tallyEvents } from './parse';
import {
  findTranscripts,
  leftoverTranscripts,
  pathBytes,
  removableRoots,
  removeTranscript,
  transcriptRoots,
  type TranscriptFile,
  type TranscriptRoots,
} from './transcripts';
import { searchSessions } from './search';

/**
 * Chat storage on the computer the agents run on (`CockpitHost.chatStorage`): sizes, the breakdown, Slim, Delete, and
 * the leftover transcripts for the storage cleanup. A chat is any agent session Relay keeps on disk.
 */

export interface ChatSubject {
  info: CockpitSession;
  spec: PersistedSpec;
}

export interface ChatStorageHostDeps {
  /** `<DATA_DIR>/cockpit-sessions`. */
  sessionsDir: string;
  /** Agent sessions kept on disk. */
  subjects: () => ChatSubject[];
  /** Ends a session (stops its agent, removes Relay's copy). */
  kill: (id: string) => void;
  /** Tests: other CLI folders. */
  roots?: () => Promise<TranscriptRoots>;
}

const SIZES_TTL_MS = 15_000;
const LOCATE_TTL_MS = 5 * 60_000;
const ID_RE = /^[0-9a-f-]{36}$/;

const isBusy = (s: CockpitSession) => s.state === 'running' && !s.waiting;

export class ChatStorageHost {
  private sizes: { at: number; items: ChatStorageItem[] } | null = null;

  constructor(private readonly d: ChatStorageHostDeps) {}

  private roots(): Promise<TranscriptRoots> {
    return this.d.roots ? this.d.roots() : transcriptRoots();
  }

  /** Where Slim puts the transcript it is about to change. */
  get backupsDir(): string {
    return join(dirname(this.d.sessionsDir), 'chat-slim-backups');
  }

  private dir(id: string): string {
    if (!ID_RE.test(id)) throw new CockpitHostError('validation', 'bad session id', 422);
    return join(this.d.sessionsDir, id);
  }

  private subject(id: string): ChatSubject {
    const s = this.d.subjects().find((x) => x.info.id === id);
    if (!s) throw new CockpitHostError('session_not_found', 'Unknown chat.', 404);
    return s;
  }

  async run(op: ChatStorageOp): Promise<unknown> {
    switch (op.op) {
      case 'sizes':
        return { chats: await this.allSizes() };
      case 'breakdown':
        return this.breakdown(op.id);
      case 'slim':
        return this.slim(op.id);
      case 'delete':
        return this.remove(op.id);
      case 'leftovers':
        return { items: await this.leftovers(op.chatHome) };
      case 'remove-leftovers':
        return this.removeLeftovers(op.chatHome, op.ids);
      case 'search':
        return searchSessions(this.d.sessionsDir, op.q);
    }
  }

  /** Where each conversation's transcripts are: found once, then only re-measured (cheap on every OS). */
  private located = new Map<string, { at: number; paths: string[] }>();

  private async transcripts(s: ChatSubject, roots: TranscriptRoots): Promise<TranscriptFile[]> {
    const id = s.spec.resumeId;
    if (!id) return [];
    const hit = this.located.get(id);
    if (hit && Date.now() - hit.at < LOCATE_TTL_MS) {
      const out: TranscriptFile[] = [];
      for (const path of hit.paths) {
        const b = await pathBytes(path);
        if (b) out.push({ engine: engineOf(path), path, ...b });
      }
      if (out.length === hit.paths.length) return out;
    }
    const found = await findTranscripts(id, roots);
    this.located.set(id, { at: Date.now(), paths: found.map((f) => f.path) });
    return found;
  }

  private async parts(s: ChatSubject, roots: TranscriptRoots) {
    const dir = this.dir(s.info.id);
    const t = await this.transcripts(s, roots);
    const parts: ChatSizeParts = {
      log: (await pathBytes(join(dir, 'events.ndjson')))?.bytes ?? 0,
      attachments: (await pathBytes(join(dir, 'attachments')))?.bytes ?? 0,
      transcript: t.reduce((n, f) => n + f.bytes, 0),
    };
    return { parts, transcripts: t };
  }

  async allSizes(): Promise<ChatStorageItem[]> {
    if (this.sizes && Date.now() - this.sizes.at < SIZES_TTL_MS) return this.sizes.items;
    const roots = await this.roots();
    const items: ChatStorageItem[] = [];
    for (const s of this.d.subjects()) {
      const { parts, transcripts } = await this.parts(s, roots);
      const engine = transcripts[0]?.engine ?? null;
      items.push({
        id: s.info.id,
        title: s.info.title,
        chat: Boolean(s.info.chat),
        kind: s.info.kind,
        busy: isBusy(s.info),
        lastActiveAt: s.info.lastOutputAt ?? s.info.startedAt,
        bytes: parts.log + parts.attachments + parts.transcript,
        parts,
        engine,
        canSlim: parts.attachments > 0 || transcripts.some((f) => f.path.endsWith('.jsonl')),
      });
    }
    this.sizes = { at: Date.now(), items };
    return items;
  }

  private forget(): void {
    this.sizes = null;
    this.located.clear();
  }

  async breakdown(id: string): Promise<ChatBreakdown> {
    const s = this.subject(id);
    const { parts, transcripts } = await this.parts(s, await this.roots());
    const t = new Tally();
    const events = await readFile(join(this.dir(id), 'events.ndjson'), 'utf8').catch(() => '');
    // Relay's log mirrors the transcript; counted on its own only when there is no transcript to read.
    if (!transcripts.some((f) => f.engine === 'claude' && f.path.endsWith('.jsonl'))) {
      tallyEvents(events, t);
    }
    for (const g of await groups(join(this.dir(id), 'attachments'))) {
      const b = await pathBytes(join(this.dir(id), 'attachments', g));
      if (b) t.add('attachments', b.bytes, `chat files ${g.slice(0, 8)}`, null);
    }
    // One copy per account: the biggest is read, the others count as what they are.
    const claude = transcripts
      .filter((f) => f.engine === 'claude' && f.path.endsWith('.jsonl'))
      .sort((a, b) => b.bytes - a.bytes);
    if (claude[0]) tallyClaude(await readFile(claude[0].path, 'utf8').catch(() => ''), t);
    for (const f of transcripts) {
      if (f === claude[0]) continue;
      if (f.engine === 'cursor') t.add('cursor_db', f.bytes, 'Cursor chat database', null);
      else if (f.engine === 'claude' && f.path.endsWith('.jsonl'))
        t.add('other', f.bytes, 'transcript copy (another account)', null);
      else
        t.add(
          'other',
          f.bytes,
          f.engine === 'codex' ? 'Codex transcript' : 'agent side files',
          null,
        );
    }
    if (claude[0] && parts.log > 0) t.add('other', parts.log, 'Relay chat log (mirror)', null);
    return {
      id,
      bytes: parts.log + parts.attachments + parts.transcript,
      parts,
      categories: t.categories(),
      heaviest: t.heaviest(),
    };
  }

  /** Old images and files out; the text and `--resume` stay. Only while no turn runs. */
  async slim(id: string): Promise<ChatSlimResult> {
    const s = this.subject(id);
    if (isBusy(s.info)) {
      throw new CockpitHostError('chat_busy', 'Wait for the running turn to finish.', 409);
    }
    const roots = await this.roots();
    const before = await this.parts(s, roots);
    let images = 0;
    for (const f of before.transcripts) {
      if (f.engine !== 'claude' || !f.path.endsWith('.jsonl')) continue;
      const text = await readFile(f.path, 'utf8');
      const r = slimClaude(text, CHAT_SLIM_KEEP_TURNS);
      if (!r.changed) continue;
      await mkdir(this.backupsDir, { recursive: true, mode: 0o700 });
      const name = `${id}--${Date.now()}--${f.path.split(/[\\/]/).pop()}`;
      await copyFile(f.path, join(this.backupsDir, name));
      const tmp = `${f.path}.relay-slim`;
      await writeFile(tmp, r.text, { mode: 0o600 });
      await replaceFile(tmp, f.path);
      images += r.images;
    }
    const attDir = join(this.dir(id), 'attachments');
    const events = await readFile(join(this.dir(id), 'events.ndjson'), 'utf8').catch(() => '');
    const old = oldAttachmentGroups(events, await groups(attDir), CHAT_SLIM_KEEP_TURNS);
    for (const g of old) await rm(join(attDir, g), { recursive: true, force: true });
    this.forget();
    const after = await this.parts(s, roots);
    const total = (p: ChatSizeParts) => p.log + p.attachments + p.transcript;
    return {
      id,
      bytesBefore: total(before.parts),
      bytesAfter: total(after.parts),
      images,
      attachments: old.length,
    };
  }

  /** Ends the chat and removes its transcripts in every account. The folder it ran in stays. */
  async remove(id: string): Promise<{ id: string; bytes: number }> {
    const s = this.subject(id);
    const roots = await this.roots();
    const { parts, transcripts } = await this.parts(s, roots);
    this.d.kill(id);
    const allowed = removableRoots(roots);
    for (const f of transcripts) await removeTranscript(f.path, allowed);
    this.forget();
    return { id, bytes: parts.log + parts.attachments + parts.transcript };
  }

  private async leftoverFiles(chatHome: string | undefined) {
    const roots = await this.roots();
    const inUse = new Set(
      this.d
        .subjects()
        .map((s) => s.spec.resumeId)
        .filter((x): x is string => Boolean(x)),
    );
    const files = await leftoverTranscripts(roots, inUse, chatHome);
    const items: (ChatLeftover & { path: string })[] = files.map((f) => ({
      id: `transcript:${f.path}`,
      kind: 'transcript',
      engine: f.engine,
      label: f.path.split(/[\\/]/).slice(-2).join('/'),
      bytes: f.bytes,
      mtimeMs: f.mtimeMs,
      path: f.path,
    }));
    for (const name of await readdir(this.backupsDir).catch(() => [] as string[])) {
      const path = join(this.backupsDir, name);
      const b = await pathBytes(path);
      if (!b) continue;
      items.push({
        id: `backup:${name}`,
        kind: 'backup',
        engine: 'claude',
        label: name,
        bytes: b.bytes,
        mtimeMs: b.mtimeMs,
        path,
      });
    }
    return { items, roots };
  }

  async leftovers(chatHome: string | undefined): Promise<ChatLeftover[]> {
    return (await this.leftoverFiles(chatHome)).items.map(({ path: _p, ...rest }) => rest);
  }

  /** Removes the given leftovers that are still leftovers now (a chat may have resumed one meanwhile). */
  async removeLeftovers(
    chatHome: string | undefined,
    ids: readonly string[],
  ): Promise<{ removed: string[]; failed: { item: string; reason: string }[] }> {
    const { items, roots } = await this.leftoverFiles(chatHome);
    const byId = new Map(items.map((i) => [i.id, i]));
    const allowed = [...removableRoots(roots), this.backupsDir];
    const removed: string[] = [];
    const failed: { item: string; reason: string }[] = [];
    for (const id of ids) {
      const it = byId.get(id);
      if (!it) {
        failed.push({ item: id, reason: 'No longer a leftover' });
        continue;
      }
      try {
        await removeTranscript(it.path, allowed);
        removed.push(id);
      } catch (e) {
        failed.push({ item: id, reason: (e as Error).message });
      }
    }
    this.forget();
    return { removed, failed };
  }
}

const engineOf = (path: string): TranscriptFile['engine'] =>
  /[\\/]\.cursor[\\/]chats[\\/]/.test(path)
    ? 'cursor'
    : /[\\/]sessions[\\/]/.test(path) && /rollout-/.test(path)
      ? 'codex'
      : 'claude';

/**
 * Puts `tmp` in place of `dest`. A rename replaces the file on every OS; on Windows it fails while another process
 * holds the file open, so the content is copied over instead.
 */
async function replaceFile(tmp: string, dest: string): Promise<void> {
  try {
    await rename(tmp, dest);
  } catch {
    await copyFile(tmp, dest);
    await rm(tmp, { force: true });
  }
}

async function groups(dir: string): Promise<string[]> {
  const list = await readdir(dir, { withFileTypes: true }).catch(() => []);
  return list.filter((d) => d.isDirectory() && !d.isSymbolicLink()).map((d) => d.name);
}
