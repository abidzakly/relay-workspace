import {
  BRANCH_MENTION_PREFIX,
  MR_MENTION_PREFIX,
  FIGMA_MENTION_PREFIX,
  NOTION_MENTION_PREFIX,
  SESSION_MENTION_PREFIX,
  type MentionChangedFile,
} from '@relay/shared';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { useTranslation } from 'react-i18next';
import type { Person } from '@/components/composer/Composer';
import { normalize } from '@/lib/palette';
import { MentionMenu } from './MentionMenu';
import { textareaInput, type MentionInput } from './mentionInput';
import { localParts, mentionAt, type MentionTrigger } from './mentionParse';
import { rankPaths, scorePath } from './rankPaths';
import type {
  MentionBranch,
  MentionFigma,
  MentionNotion,
  MentionItem,
  MentionSession,
  MentionSection,
  MentionStatus,
} from './types';
import type { MentionMr } from './mrTone';
import { useLocalDir } from './useMentionSources';

const PEOPLE_MAX = 5;
const CHANGED_MAX = 6;
const CONFLICT_MAX = 10;
const REPO_MAX = 8;
const LOCAL_MAX = 14;
const BRANCH_MAX = 5;
const BRANCH_ONLY_MAX = 12;
const MR_MAX = 3;
const MR_ONLY_MAX = 12;
const SESSION_MAX = 5;
const SESSION_ONLY_MAX = 12;

export interface FileMentionOptions {
  ref: RefObject<HTMLTextAreaElement | null>;
  /** Another kind of box (the rich composer). When set, `ref` and `setValue` are not used. */
  input?: MentionInput | undefined;
  /** The textarea's value: the trigger is re-read whenever it changes. */
  value: string;
  /** Used only where the browser cannot insert text itself (keeps undo elsewhere). */
  setValue: (v: string) => void;
  /** Files attached to the message being written (as `attachToken` names): the first section. */
  attached?: readonly string[] | undefined;
  /** Files a restack conflicts on: first file section, marked as conflicting. */
  conflicts?: readonly string[] | undefined;
  /** Files changed by the MR: first section, with +/− counts. */
  changed?: readonly MentionChangedFile[] | undefined;
  /** Show the counts and status dot of changed files (off when only the paths are known). Default true. */
  changeStats?: boolean | undefined;
  /** Every other file that can be mentioned (the repo or workspace tree). */
  repo?: readonly string[] | undefined;
  /** Header of the `repo` section; default "Repository". */
  repoLabel?: string | undefined;
  /** Big tree cut short by the server. */
  repoTruncated?: boolean | undefined;
  /** Offer `@~/…` and `@/…` paths on the host computer. */
  local?: boolean | undefined;
  /** Other branches of the repo, offered as `@branch:<name>`. */
  branches?: readonly MentionBranch[] | undefined;
  /** The branch list is still loading. */
  branchesLoading?: boolean | undefined;
  /** Other MRs of the same repo, offered as `!<iid>` / `@mr:<iid>`, in the order given. */
  mrs?: readonly MentionMr[] | undefined;
  /** The MR list is still loading. */
  mrsLoading?: boolean | undefined;
  /** Every MR of the repo, any state, by iid: colours `!<iid>` in the field by state (not used for suggestions). */
  mrLookup?: ReadonlyMap<number, MentionMr> | undefined;
  /** Labelled Figma nodes, offered as `@figma:<label>`. */
  figma?: readonly MentionFigma[] | undefined;
  /** Labelled Notion docs, offered as `@notion:<label>`. */
  notion?: readonly MentionNotion[] | undefined;
  /** Other Relay sessions that have not ended, offered as `@session:<slug>-<id8>`, in the order given. */
  sessions?: readonly MentionSession[] | undefined;
  /** The session list is still loading. */
  sessionsLoading?: boolean | undefined;
  /** People section (GitLab `@username`), hidden once the query looks like a path. */
  people?: readonly Person[] | undefined;
  /** File sources are still loading. */
  loading?: boolean | undefined;
  /** The `@query` being typed (null when none): lets the caller search people as you type. */
  onQuery?: ((query: string | null) => void) | undefined;
  /** Called when a list opens: lets the caller load its sources lazily. */
  onActivate?: (() => void) | undefined;
  /** Text that replaces `@query`. Default: `@path ` for a file, `@username ` for a person. */
  insert?: ((item: MentionItem) => string) | undefined;
  disabled?: boolean | undefined;
}

export const defaultInsert = (item: MentionItem): string =>
  item.kind === 'person'
    ? `@${item.person.username} `
    : item.kind === 'file'
      ? `@${item.path} `
      : item.kind === 'branch'
        ? `@${BRANCH_MENTION_PREFIX}${item.name} `
        : item.kind === 'figma'
          ? `@${FIGMA_MENTION_PREFIX}${item.label} `
          : item.kind === 'notion'
            ? `@${NOTION_MENTION_PREFIX}${item.label} `
            : item.kind === 'session'
              ? `${item.token} `
              : `@${MR_MENTION_PREFIX}${item.iid} `;

/**
 * `@` mentions for one textarea: reads the `@query` before the caret, builds grouped suggestions (people, changed
 * files, repository, this computer), handles the keys and inserts the pick through the browser's editing (undo
 * works). `menu` is the rendered list; spread `inputProps` on the textarea and call `onKeyDown` first in its handler.
 */
export function useFileMention(o: FileMentionOptions) {
  const { t } = useTranslation();
  const [trigger, setTrigger] = useState<MentionTrigger | null>(null);
  const [active, setActive] = useState(0);
  // Esc closes the list for this `@` until the caret leaves it.
  const [dismissed, setDismissed] = useState<number | null>(null);
  const listId = useId();
  const { ref, onActivate } = o;
  const setValue = useRef(o.setValue);
  setValue.current = o.setValue;
  const ownInput = useMemo(() => textareaInput(ref, (v) => setValue.current(v)), [ref]);
  const input = o.input ?? ownInput;

  const sync = useCallback(() => {
    const at = o.disabled ? null : input.read();
    if (!at) {
      setTrigger(null);
      return;
    }
    const next = mentionAt(at.text, at.caret);
    setTrigger((prev) => (prev?.from === next?.from && prev?.query === next?.query ? prev : next));
    if (!next || next.from !== dismissed) setDismissed(null);
  }, [input, o.disabled, dismissed]);

  // The value changes on every keystroke (and when a pick is inserted): re-read the `@` before the caret.
  useEffect(() => {
    const id = requestAnimationFrame(sync);
    return () => cancelAnimationFrame(id);
  }, [o.value, sync]);

  const live = trigger && trigger.from !== dismissed ? trigger : null;
  // A folder picked from the list stays text while the list browses it; once that list closes, it becomes a chip.
  const folderAt = useRef<number | null>(null);
  useEffect(() => {
    const from = folderAt.current;
    if (from === null || live?.from === from) return;
    folderAt.current = null;
    input.chipAt?.(from);
  }, [live, input]);
  useEffect(() => {
    // `!` lists MRs only: no need to load the files.
    if (live && live.sigil !== '!') onActivate?.();
  }, [live, onActivate]);
  useEffect(() => setActive(0), [live?.query, live?.from]);
  const onQuery = o.onQuery;
  const peopleQuery = live && live.mode === 'repo' && live.sigil !== '!' ? live.query : null;
  useEffect(() => onQuery?.(peopleQuery), [onQuery, peopleQuery]);

  const localMode = !!o.local && live?.mode === 'local';
  const liveQuery = localMode ? (live?.query ?? null) : null;
  const parts = useMemo(() => (liveQuery === null ? null : localParts(liveQuery)), [liveQuery]);
  const dir = useLocalDir(parts?.dir ?? null);

  const { sections, status } = useMemo((): {
    sections: MentionSection[];
    status: MentionStatus | null;
  } => {
    if (!live) return { sections: [], status: null };
    const q = live.query;
    const out: MentionSection[] = [];

    if (live.mode === 'local') {
      if (!o.local) return { sections: [], status: null };
      const listing = dir.data;
      if (!listing)
        return {
          sections: [],
          status: dir.isError ? { kind: 'unsupported' } : { kind: 'loading' },
        };
      if (listing.status === 'not_allowed') return { sections: [], status: { kind: 'notAllowed' } };
      if (listing.status === 'not_found') return { sections: [], status: { kind: 'notFound' } };
      if (listing.status === 'unsupported')
        return { sections: [], status: { kind: 'unsupported', reason: listing.reason } };
      const prefix = normalize(parts!.prefix);
      const showHidden = prefix.startsWith('.');
      const rows = listing.entries
        .filter((e) => showHidden || !e.name.startsWith('.'))
        .map((e) => ({ e, n: normalize(e.name) }))
        .filter(({ n }) => !prefix || n.includes(prefix))
        .sort((a, b) => Number(b.n.startsWith(prefix)) - Number(a.n.startsWith(prefix)))
        .slice(0, LOCAL_MAX)
        .map(({ e }): MentionItem => {
          const path = `${parts!.dir}${e.name}${e.dir ? '/' : ''}`;
          return { kind: 'file', key: path, path, section: 'local', dir: e.dir };
        });
      out.push({ id: 'local', label: t('mention.sections.local'), items: rows });
      return {
        sections: out,
        status: rows.length === 0 ? { kind: 'empty', query: parts!.prefix || q } : null,
      };
    }

    const branchRows = (query: string, max: number): MentionItem[] =>
      (query
        ? (o.branches ?? [])
            .map((b) => ({ b, s: scorePath(query, b.name) }))
            .filter((x) => x.s > 0)
            .sort((a, b) => b.s - a.s)
            .map((x) => x.b)
        : (o.branches ?? [])
      )
        .slice(0, max)
        .map((b) => ({
          kind: 'branch',
          key: `branch:${b.name}`,
          name: b.name,
          remoteOnly: b.remoteOnly,
        }));

    const figmaRows = (query: string): MentionItem[] =>
      (o.figma ?? [])
        .filter((f) => {
          const nq = normalize(query).replace(/\s+/g, '-');
          return !nq || f.label.includes(nq) || 'figma'.startsWith(nq);
        })
        .map((f) => ({ kind: 'figma', key: `figma:${f.label}`, ...f }));

    if (live.mode === 'figma') {
      if (!o.figma) return { sections: [], status: null };
      const fq = q.slice(FIGMA_MENTION_PREFIX.length);
      const rows = figmaRows(fq);
      if (rows.length > 0)
        out.push({ id: 'figma', label: t('mention.sections.figma'), items: rows });
      return {
        sections: out,
        status: rows.length > 0 ? null : { kind: 'empty', query: fq || q },
      };
    }

    const notionRows = (query: string): MentionItem[] =>
      (o.notion ?? [])
        .filter((f) => {
          const nq = normalize(query).replace(/\s+/g, '-');
          return (
            !nq ||
            f.label.includes(nq) ||
            'notion'.startsWith(nq) ||
            (f.title ? normalize(f.title).includes(normalize(query)) : false)
          );
        })
        .map((f) => ({ kind: 'notion', key: `notion:${f.label}`, ...f }));

    if (live.mode === 'notion') {
      if (!o.notion) return { sections: [], status: null };
      const nq = q.slice(NOTION_MENTION_PREFIX.length);
      const rows = notionRows(nq);
      if (rows.length > 0)
        out.push({ id: 'notion', label: t('mention.sections.notion'), items: rows });
      return {
        sections: out,
        status: rows.length > 0 ? null : { kind: 'empty', query: nq || q },
      };
    }

    const mrRows = (query: string, max: number): MentionItem[] => {
      const nq = normalize(query);
      return (o.mrs ?? [])
        .filter((m) => !nq || String(m.iid).startsWith(nq) || normalize(m.title).includes(nq))
        .slice(0, max)
        .map((m) => ({
          kind: 'mr',
          key: `mr:${m.iid}`,
          iid: m.iid,
          title: m.title,
          state: m.state,
          draft: m.draft,
        }));
    };

    const sessionRows = (query: string, max: number): MentionItem[] => {
      const nq = normalize(query);
      const slug = nq.replace(/\s+/g, '-');
      return (o.sessions ?? [])
        .filter(
          (x) =>
            !nq ||
            normalize(x.title).includes(nq) ||
            normalize(x.where).includes(nq) ||
            x.token.includes(slug) ||
            'session'.startsWith(nq),
        )
        .slice(0, max)
        .map((x) => ({ kind: 'session', key: `session:${x.id}`, ...x }));
    };

    if (live.mode === 'session') {
      if (!o.sessions && !o.sessionsLoading) return { sections: [], status: null };
      const sq = q.slice(SESSION_MENTION_PREFIX.length);
      const rows = sessionRows(sq, SESSION_ONLY_MAX);
      if (rows.length > 0)
        out.push({ id: 'sessions', label: t('mention.sections.sessions'), items: rows });
      return {
        sections: out,
        status:
          rows.length > 0
            ? null
            : o.sessionsLoading
              ? { kind: 'loading' }
              : { kind: 'empty', query: sq || q },
      };
    }

    if (live.mode === 'mr') {
      if (!o.mrs && !o.mrsLoading) return { sections: [], status: null };
      const mq = live.sigil === '!' ? q : q.slice(MR_MENTION_PREFIX.length);
      const rows = mrRows(mq, MR_ONLY_MAX);
      if (rows.length > 0) out.push({ id: 'mrs', label: t('mention.sections.mrs'), items: rows });
      return {
        sections: out,
        status:
          rows.length > 0
            ? null
            : o.mrsLoading
              ? { kind: 'loading' }
              : { kind: 'empty', query: mq || q, what: 'mrs' },
      };
    }

    if (live.mode === 'branch') {
      // A box with no branch source keeps the list closed.
      if (!o.branches && !o.branchesLoading) return { sections: [], status: null };
      const bq = q.slice(BRANCH_MENTION_PREFIX.length);
      const rows = branchRows(bq, BRANCH_ONLY_MAX);
      if (rows.length > 0)
        out.push({ id: 'branches', label: t('mention.sections.branches'), items: rows });
      return {
        sections: out,
        status:
          rows.length > 0
            ? null
            : o.branchesLoading
              ? { kind: 'loading' }
              : { kind: 'empty', query: bq || q },
      };
    }

    const attached = o.attached ?? [];
    if (attached.length > 0) {
      const rows = (
        q
          ? attached
              .map((p) => ({ p, s: scorePath(q, p) }))
              .filter((x) => x.s > 0)
              .sort((a, b) => b.s - a.s)
              .map((x) => x.p)
          : attached
      ).map((p): MentionItem => ({
        kind: 'file',
        key: `attached:${p}`,
        path: p,
        section: 'attached',
      }));
      if (rows.length > 0)
        out.push({ id: 'attached', label: t('mention.sections.attached'), items: rows });
    }

    const pathy = /[/.]/.test(q);
    if (o.people?.length && !pathy) {
      const nq = normalize(q);
      const people = o.people
        .filter(
          (p) =>
            !nq ||
            normalize(p.username).includes(nq) ||
            (p.name ? normalize(p.name).includes(nq) : false),
        )
        .slice(0, PEOPLE_MAX)
        .map((p): MentionItem => ({ kind: 'person', key: p.username, person: p }));
      out.push({ id: 'people', label: t('mention.sections.people'), items: people });
    }

    if (o.figma?.length && !pathy) {
      const rows = figmaRows(q);
      if (rows.length > 0)
        out.push({ id: 'figma', label: t('mention.sections.figma'), items: rows });
    }
    if (o.notion?.length && !pathy) {
      const rows = notionRows(q);
      if (rows.length > 0)
        out.push({ id: 'notion', label: t('mention.sections.notion'), items: rows });
    }

    const conflicts = o.conflicts ?? [];
    if (conflicts.length > 0) {
      const conflictRows = (
        q
          ? conflicts
              .map((p) => ({ p, s: scorePath(q, p) }))
              .filter((x) => x.s > 0)
              .sort((a, b) => b.s - a.s)
              .map((x) => x.p)
          : conflicts
      )
        .slice(0, CONFLICT_MAX)
        .map((p): MentionItem => ({ kind: 'file', key: p, path: p, section: 'conflict' }));
      out.push({ id: 'conflict', label: t('mention.sections.conflict'), items: conflictRows });
    }

    const changed = o.changed ?? [];
    const changedRows = (
      q
        ? changed
            .map((c) => ({ c, s: scorePath(q, c.path) }))
            .filter((x) => x.s > 0)
            .sort((a, b) => b.s - a.s)
            .map((x) => x.c)
        : changed
    )
      .slice(0, CHANGED_MAX)
      .map((c): MentionItem => ({
        kind: 'file',
        key: c.path,
        path: c.path,
        section: 'changed',
        ...(o.changeStats === false ? {} : { change: c }),
      }));
    out.push({ id: 'changed', label: t('mention.sections.changed'), items: changedRows });

    if (q && o.repo?.length) {
      const skip = new Set([...conflicts, ...changed.map((c) => c.path)]);
      const repoRows = rankPaths(o.repo, q, REPO_MAX, skip).map((p): MentionItem => ({
        kind: 'file',
        key: p,
        path: p,
        section: 'repo',
      }));
      out.push({
        id: 'repo',
        label: o.repoLabel ?? t('mention.sections.repo'),
        items: repoRows,
      });
    }

    if (o.branches?.length) {
      const rows = branchRows(q, BRANCH_MAX);
      if (rows.length > 0)
        out.push({ id: 'branches', label: t('mention.sections.branches'), items: rows });
    }

    if (o.mrs?.length && !pathy) {
      const rows = mrRows(q, MR_MAX);
      if (rows.length > 0) out.push({ id: 'mrs', label: t('mention.sections.mrs'), items: rows });
    }

    if (o.sessions?.length && !pathy) {
      const rows = sessionRows(q, SESSION_MAX);
      if (rows.length > 0)
        out.push({ id: 'sessions', label: t('mention.sections.sessions'), items: rows });
    }

    if (o.local && !q) {
      out.push({
        id: 'local',
        label: t('mention.sections.local'),
        items: [{ kind: 'file', key: '~/', path: '~/', section: 'local', dir: true }],
      });
    }

    const count = out.reduce((n, s) => n + s.items.length, 0);
    const fileSources =
      attached.length > 0 ||
      conflicts.length > 0 ||
      changed.length > 0 ||
      (o.repo?.length ?? 0) > 0;
    let st: MentionStatus | null = null;
    if (count === 0 && o.loading) st = { kind: 'loading' };
    else if (count === 0 && q && (fileSources || o.local)) st = { kind: 'empty', query: q };
    else if (q && o.repoTruncated && count > 0) st = { kind: 'truncated' };
    return { sections: out, status: st };
  }, [
    live,
    o.local,
    o.attached,
    o.people,
    o.figma,
    o.notion,
    o.branches,
    o.branchesLoading,
    o.mrs,
    o.mrsLoading,
    o.sessions,
    o.sessionsLoading,
    o.conflicts,
    o.changed,
    o.changeStats,
    o.repo,
    o.repoLabel,
    o.repoTruncated,
    o.loading,
    dir.data,
    dir.isError,
    parts,
    t,
  ]);

  const flat = useMemo(() => sections.flatMap((s) => s.items), [sections]);
  const open = !!live && (flat.length > 0 || status !== null);
  const at = Math.min(active, Math.max(flat.length - 1, 0));

  const pick = (item: MentionItem) => {
    const at = input.read();
    if (!at || !live) return;
    // A folder completes in place and keeps the list open on its contents.
    const folder = item.kind === 'file' && item.dir;
    const text = folder
      ? `@${item.path}`
      : item.kind === 'mr' && live.sigil === '!'
        ? `!${item.iid} `
        : (o.insert ?? defaultInsert)(item);
    // A person is a plain `@username`, not a chip.
    const chip = folder || item.kind === 'person' ? null : text.trim();
    input.replace(live.from, at.caret, text, chip);
    folderAt.current = folder ? live.from : null;
    if (!folder) setTrigger(null);
    requestAnimationFrame(sync);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!open || e.nativeEvent.isComposing) return false;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (flat.length === 0) return false;
      e.preventDefault();
      const d = e.key === 'ArrowDown' ? 1 : -1;
      setActive((at + d + flat.length) % flat.length);
      return true;
    }
    if (((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') && flat[at]) {
      e.preventDefault();
      pick(flat[at]);
      return true;
    }
    if (e.key === 'Escape') {
      // Close the list, not the drawer or dialog around the box.
      e.preventDefault();
      e.stopPropagation();
      setDismissed(live!.from);
      return true;
    }
    return false;
  };

  /** The `@` button: types an `@` at the caret (with a space before it when needed) and opens the list. */
  const openFromButton = () => {
    if (o.disabled) return;
    const el = input.element();
    // The `@` button takes the click: give the box its focus (and caret) back first.
    if (el && !el.contains(document.activeElement)) el.focus();
    const at = input.read();
    if (!at) return;
    const c = at.caret;
    const lead = c > 0 && !/[\s([]/.test(at.text[c - 1]!) ? ' ' : '';
    input.replace(c, c, `${lead}@`, null);
    requestAnimationFrame(sync);
  };

  const menu = (
    <MentionMenu
      open={open}
      locate={input.point}
      caret={live?.from ?? 0}
      listId={listId}
      query={
        live?.mode === 'local'
          ? (parts?.prefix ?? '')
          : live?.mode === 'branch'
            ? live.query.slice(BRANCH_MENTION_PREFIX.length)
            : live?.mode === 'mr'
              ? live.sigil === '!'
                ? live.query
                : live.query.slice(MR_MENTION_PREFIX.length)
              : live?.mode === 'figma'
                ? live.query.slice(FIGMA_MENTION_PREFIX.length)
                : live?.mode === 'notion'
                  ? live.query.slice(NOTION_MENTION_PREFIX.length)
                  : live?.mode === 'session'
                    ? live.query.slice(SESSION_MENTION_PREFIX.length)
                    : (live?.query ?? '')
      }
      sections={sections}
      active={at}
      status={status}
      onPick={pick}
      onHover={setActive}
    />
  );

  return {
    open,
    menu,
    sync,
    onKeyDown,
    openFromButton,
    close: () => setTrigger(null),
    inputProps: {
      role: 'combobox' as const,
      'aria-autocomplete': 'list' as const,
      'aria-expanded': open,
      'aria-controls': open ? listId : undefined,
      'aria-activedescendant': open && flat.length > 0 ? `${listId}-${at}` : undefined,
      onSelect: sync,
      onClick: sync,
      onBlur: () => setTimeout(() => setTrigger(null), 120),
    },
  };
}
