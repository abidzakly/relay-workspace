import {
  figmaLinksFromText,
  isSafeBranchName,
  suggestBranchName,
  type AgentKind,
  type StateCard,
} from '@relay/shared';
import { EMPTY_FIGMA_ROWS, figmaRowsOf, type FigmaRow } from '@/components/figma/FigmaLinksField';
import { useMemo, useSyncExternalStore } from 'react';
import type { NotionRow } from '@/components/notion/NotionDocsField';
import type { AttachFile } from './attachments';
import { clearDraftFiles, loadDraftFiles, syncDraftFiles } from './draftFiles';
import type { OrderMode } from './RunningOrder';

/**
 * What a card start keeps while it is not done yet, in this browser: everything the Start dialogs ask (workspace,
 * agent, base, order, branch fix, the brief and its files), so a closed dialog or a reload loses nothing. It is saved as
 * the user goes and forgotten once the card has started or the user discards it. The single and the bulk Start share
 * one draft per card. Files live in IndexedDB (`draftFiles.ts`), the rest in localStorage.
 */

/** The brief without its files (those are stored apart, by id). */
export interface DraftBrief {
  extraPrompt: string;
  /** Figma links with their `@figma:` labels. */
  figma: FigmaRow[];
  figmaWrite: boolean;
  /** Notion docs with their `@notion:` labels. Missing in drafts saved before Notion docs. */
  notion?: NotionRow[];
}

export interface StartDraft {
  v: 1;
  updatedAt: number;
  workspaceId?: string;
  /** '' = no agent (Start card only). */
  agent?: AgentKind | '';
  base?: string;
  /** Start card: where in the running order. */
  mode?: OrderMode;
  /** Start card: "Grill me first". */
  grill?: boolean;
  targetCardId?: string | null;
  /** Bulk start: the row this card is stacked on. */
  parentCardId?: string | null;
  branchOverride?: string | null;
  brief: DraftBrief;
  fileIds: string[];
}

export interface OrderDraft {
  v: 1;
  updatedAt: number;
  brief: DraftBrief;
  fileIds: string[];
}

const PREFIX = 'relay.cardStart.draft.';
const ORDER_PREFIX = 'relay.cardStart.orderDraft.';
/** Before full drafts: only the instructions text. Read once, then replaced. */
const LEGACY_PREFIX = 'relay.cardBrief.draft.';

const cardKey = (cardId: string) => `${PREFIX}${cardId}`;
const orderKey = (rootCardId: string) => `${ORDER_PREFIX}${rootCardId}`;
const legacyKey = (cardId: string) => `${LEGACY_PREFIX}${cardId}`;
export const cardFilesOwner = (cardId: string) => `card:${cardId}`;
export const orderFilesOwner = (rootCardId: string) => `order:${rootCardId}`;

function get(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function set(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Storage full or blocked: the draft is only a convenience.
  }
}

/** A draft saved before labels kept its Figma links as one newline-separated `figmaUrl`. */
function withFigmaRows(b: DraftBrief & { figmaUrl?: string }): DraftBrief {
  const { figmaUrl, ...rest } = b;
  if (Array.isArray(rest.figma)) return rest;
  return { ...rest, figma: figmaRowsOf(figmaLinksFromText(figmaUrl)) };
}

function parse<T extends { v: 1 }>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    const d = JSON.parse(raw) as T;
    return d && d.v === 1 ? d : null;
  } catch {
    return null;
  }
}

/** Nothing written, linked or picked in the brief. */
export function draftBriefIsEmpty(b: DraftBrief, files: readonly unknown[]): boolean {
  return (
    !b.extraPrompt.trim() &&
    !b.figma.some((r) => r.url.trim()) &&
    !(b.notion ?? []).some((r) => r.input.trim()) &&
    files.length === 0 &&
    !b.figmaWrite
  );
}

export function toDraftBrief(b: DraftBrief): DraftBrief {
  return {
    extraPrompt: b.extraPrompt,
    figma: b.figma,
    figmaWrite: b.figmaWrite,
    notion: b.notion ?? [],
  };
}

// ── Change notices: the Board's Draft badges follow saves in this tab and in others ──

const listeners = new Set<() => void>();
let snapshot: string | null = null;

function emit(): void {
  snapshot = null;
  for (const l of listeners) l();
}

function onStorage(e: StorageEvent): void {
  if (
    e.key === null ||
    e.key.startsWith(PREFIX) ||
    e.key.startsWith(LEGACY_PREFIX) ||
    e.key.startsWith(ORDER_PREFIX)
  )
    emit();
}

function subscribe(l: () => void): () => void {
  if (listeners.size === 0) window.addEventListener('storage', onStorage);
  listeners.add(l);
  return () => {
    listeners.delete(l);
    if (listeners.size === 0) window.removeEventListener('storage', onStorage);
  };
}

/** The card ids with a draft, one per line (a string, so the snapshot compares by value). */
function getSnapshot(): string {
  if (snapshot !== null) return snapshot;
  const ids = new Set<string>();
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(PREFIX)) ids.add(k.slice(PREFIX.length));
      else if (k?.startsWith(LEGACY_PREFIX)) ids.add(k.slice(LEGACY_PREFIX.length));
    }
  } catch {
    // No storage: no drafts.
  }
  snapshot = [...ids].sort().join('\n');
  return snapshot;
}

/** The cards that have a saved Start draft in this browser. */
export function useDraftCardIds(): ReadonlySet<string> {
  const s = useSyncExternalStore(subscribe, getSnapshot, () => '');
  return useMemo(() => new Set(s ? s.split('\n') : []), [s]);
}

// ── Card drafts ──

/** The card's draft, or null. A legacy draft (instructions only) comes back as one. */
export function readStartDraft(cardId: string): StartDraft | null {
  const d = parse<StartDraft>(get(cardKey(cardId)));
  if (d) return { ...d, brief: withFigmaRows(d.brief) };
  const text = get(legacyKey(cardId));
  if (!text?.trim()) return null;
  return {
    v: 1,
    updatedAt: 0,
    brief: {
      extraPrompt: text,
      figma: EMPTY_FIGMA_ROWS,
      figmaWrite: false,
    },
    fileIds: [],
  };
}

/**
 * Saves the card's draft, merged over the one stored (the single and the bulk Start each know only their own fields),
 * with its files. `null` forgets it.
 */
export function writeStartDraft(
  cardId: string,
  draft: Omit<StartDraft, 'v' | 'updatedAt' | 'fileIds'> | null,
  files: readonly AttachFile[] = [],
): void {
  if (draft === null) return clearStartDraft(cardId);
  const prev = parse<StartDraft>(get(cardKey(cardId)));
  const next: StartDraft = {
    ...prev,
    ...draft,
    v: 1,
    updatedAt: Date.now(),
    fileIds: files.map((f) => f.id),
  };
  const had = get(cardKey(cardId)) !== null || get(legacyKey(cardId)) !== null;
  set(cardKey(cardId), JSON.stringify(next));
  set(legacyKey(cardId), null);
  void syncDraftFiles(cardFilesOwner(cardId), files);
  if (!had) emit();
}

/** Forgets the card's draft and its files: it has started, or the user discarded it. */
export function clearStartDraft(cardId: string): void {
  const had = get(cardKey(cardId)) !== null || get(legacyKey(cardId)) !== null;
  set(cardKey(cardId), null);
  set(legacyKey(cardId), null);
  void clearDraftFiles(cardFilesOwner(cardId));
  if (had) emit();
}

export const loadCardDraftFiles = (cardId: string, d: StartDraft | null) =>
  loadDraftFiles(cardFilesOwner(cardId), d?.fileIds ?? []);

// ── Order drafts (bulk start: one brief for every card of a stack, keyed by its root card) ──

export function readOrderDraft(rootCardId: string): OrderDraft | null {
  const d = parse<OrderDraft>(get(orderKey(rootCardId)));
  return d ? { ...d, brief: withFigmaRows(d.brief) } : null;
}

/** Saves the order's brief with its files, or forgets it when empty. */
export function writeOrderDraft(
  rootCardId: string,
  brief: DraftBrief,
  files: readonly AttachFile[],
): void {
  if (draftBriefIsEmpty(brief, files)) return clearOrderDraft(rootCardId);
  const d: OrderDraft = {
    v: 1,
    updatedAt: Date.now(),
    brief: toDraftBrief(brief),
    fileIds: files.map((f) => f.id),
  };
  set(orderKey(rootCardId), JSON.stringify(d));
  void syncDraftFiles(orderFilesOwner(rootCardId), files);
}

export function clearOrderDraft(rootCardId: string): void {
  if (get(orderKey(rootCardId)) === null) return;
  set(orderKey(rootCardId), null);
  void clearDraftFiles(orderFilesOwner(rootCardId));
}

export const loadOrderDraftFiles = (rootCardId: string, d: OrderDraft | null) =>
  loadDraftFiles(orderFilesOwner(rootCardId), d?.fileIds ?? []);

/**
 * The branch to start on in place of the card's own (a Notion formula ending in ".", say): the closest valid name, or
 * '' when none is left. null = the card's name is fine.
 */
export function branchOverrideFor(card: StateCard | null | undefined): string | null {
  const name = card?.branchName?.trim();
  if (!name || isSafeBranchName(name)) return null;
  return suggestBranchName(name) ?? '';
}
