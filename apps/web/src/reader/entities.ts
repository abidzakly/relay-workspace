import type { StateCard, StateMr, StateSnapshot } from '@relay/shared';

/**
 * Board cards and merge requests a document mentions, looked up in the state snapshot the app already holds
 * (`useStateSnapshot`). Nothing is fetched for the Reader. A mention that resolves to nothing stays plain text.
 */

/** A ticket key such as `CRD-35687`; the same shape `promoteLabel` (`@relay/shared` promote.ts) reads. */
const KEY = /\b([A-Z][A-Z0-9]{1,9}-\d{1,7})\b/g;
/** The same, without the global flag's `lastIndex` state, for one-off tests. */
const KEY_ONE = new RegExp(KEY.source);

export interface EntityIndex {
  cardsByKey: Map<string, StateCard>;
  mrsByBranch: Map<string, StateMr>;
  mrsByUrl: Map<string, StateMr>;
  /** A card's MRs, through the card ↔ MR links and else through its branch name. */
  mrsOfCard: (card: StateCard) => StateMr[];
  /** An MR's card, through the links and else through the ticket key in its branch. */
  cardOfMr: (mr: StateMr) => StateCard | null;
}

const mrRef = (repoId: string, iid: number) => `${repoId}!${iid}`;
const normUrl = (u: string) => u.replace(/[?#].*$/, '').replace(/\/+$/, '');

/** Open beats draft beats merged beats closed; then the most recently touched. */
const rank = (m: StateMr) =>
  (m.state === 'opened' ? 3 : m.state === 'merged' ? 1 : 0) * 1e15 + (m.updatedAt ?? m.createdAt);

export function buildIndex(snap: StateSnapshot): EntityIndex {
  const cardsByKey = new Map<string, StateCard>();
  for (const card of snap.cards) {
    for (const m of `${card.branchName ?? ''} ${card.title}`.matchAll(KEY)) {
      const key = m[1]!;
      const had = cardsByKey.get(key);
      // A key in a card's own branch name is a stronger claim than one in another card's title.
      if (!had || (!had.branchName?.includes(key) && card.branchName?.includes(key)))
        cardsByKey.set(key, card);
    }
  }
  const mrsByBranch = new Map<string, StateMr>();
  const mrsByUrl = new Map<string, StateMr>();
  const byRef = new Map<string, StateMr>();
  for (const mr of snap.mrs) {
    const had = mrsByBranch.get(mr.sourceBranch);
    if (!had || rank(mr) > rank(had)) mrsByBranch.set(mr.sourceBranch, mr);
    if (mr.webUrl) mrsByUrl.set(normUrl(mr.webUrl), mr);
    byRef.set(mrRef(mr.repoId, mr.iid), mr);
  }
  const linked = new Map<string, StateMr[]>();
  const cardsById = new Map(snap.cards.map((c) => [c.id, c]));
  const cardByMr = new Map<string, StateCard>();
  for (const l of snap.links) {
    const mr = byRef.get(mrRef(l.repoId, l.mrIid));
    if (mr) linked.set(l.cardId, [...(linked.get(l.cardId) ?? []), mr]);
    const card = cardsById.get(l.cardId);
    if (card) cardByMr.set(mrRef(l.repoId, l.mrIid), card);
  }
  const cardOfMr = (mr: StateMr) => {
    const viaLinks = cardByMr.get(mrRef(mr.repoId, mr.iid));
    if (viaLinks) return viaLinks;
    const key = KEY_ONE.exec(mr.sourceBranch)?.[1];
    return (key && cardsByKey.get(key)) || null;
  };
  const mrsOfCard = (card: StateCard) => {
    const viaLinks = linked.get(card.id);
    if (viaLinks?.length) return [...viaLinks].sort((a, b) => rank(b) - rank(a));
    const viaBranch = card.branchName ? mrsByBranch.get(card.branchName) : undefined;
    return viaBranch ? [viaBranch] : [];
  };
  return { cardsByKey, mrsByBranch, mrsByUrl, mrsOfCard, cardOfMr };
}

export type Entity = { kind: 'ticket'; card: StateCard } | { kind: 'mr'; mr: StateMr };

/** What an inline code span names: an MR by its branch, else a card by its branch or key. */
function resolveCode(text: string, ix: EntityIndex): Entity | null {
  const t = text.trim();
  const mr = ix.mrsByBranch.get(t);
  if (mr) return { kind: 'mr', mr };
  const key = KEY_ONE.exec(t)?.[1];
  const card = key ? ix.cardsByKey.get(key) : undefined;
  return card ? { kind: 'ticket', card } : null;
}

/** What a marked element stands for, read back from its data attributes. */
export function entityOf(el: Element, ix: EntityIndex): Entity | null {
  if (!(el instanceof HTMLElement)) return null;
  const { raEntity, raValue } = el.dataset;
  if (!raEntity || raValue === undefined) return null;
  if (raEntity === 'ticket') {
    const card = ix.cardsByKey.get(raValue);
    return card ? { kind: 'ticket', card } : null;
  }
  if (raEntity === 'branch') {
    const mr = ix.mrsByBranch.get(raValue);
    return mr ? { kind: 'mr', mr } : resolveCode(raValue, ix);
  }
  const mr = ix.mrsByUrl.get(raValue);
  return mr ? { kind: 'mr', mr } : null;
}

const SKIP = 'pre, .shiki, a, code, [data-ra-entity], [data-mention-slot], [data-react-host]';

/**
 * Marks the mentions in `root` that resolve: ticket keys in running text (wrapped in a span, text unchanged), inline
 * code naming a branch or a key, and links to a GitLab MR. Idempotent, so it can run again after every change.
 */
export function markEntities(root: HTMLElement, ix: EntityIndex) {
  for (const code of root.querySelectorAll<HTMLElement>(':not(pre) > code:not([data-ra-entity])')) {
    if (code.closest('pre, .shiki, a')) continue;
    const text = (code.textContent ?? '').trim();
    if (resolveCode(text, ix)) {
      code.dataset.raEntity = 'branch';
      code.dataset.raValue = text;
    }
  }
  for (const a of root.querySelectorAll<HTMLAnchorElement>('a[href]:not([data-ra-entity])')) {
    const url = normUrl(a.href);
    if (/\/-\/merge_requests\/\d+$/.test(url) && ix.mrsByUrl.has(url)) {
      a.dataset.raEntity = 'mr-link';
      a.dataset.raValue = url;
    }
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) =>
      n.parentElement?.closest(SKIP) || !KEY_ONE.test(n.nodeValue ?? '')
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT,
  });
  const nodes: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);
  for (const node of nodes) {
    const text = node.nodeValue ?? '';
    const parts: (string | HTMLElement)[] = [];
    let last = 0;
    for (const m of text.matchAll(KEY)) {
      const key = m[1]!;
      if (!ix.cardsByKey.has(key)) continue;
      parts.push(text.slice(last, m.index));
      const span = document.createElement('span');
      span.className = 'ra-entity';
      span.dataset.raEntity = 'ticket';
      span.dataset.raValue = key;
      span.textContent = key;
      parts.push(span);
      last = m.index + key.length;
    }
    if (!last) continue;
    parts.push(text.slice(last));
    node.replaceWith(...parts.filter((p) => p !== ''));
  }
}
