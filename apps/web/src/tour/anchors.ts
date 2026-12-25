import type { HomeMode, TourAnchor } from './types';

/** The `data-tour` value for the current home mode. */
export const anchorId = (anchor: TourAnchor, mode: HomeMode): string => anchor[mode];

/**
 * The element a step spotlights. Only a visible one counts: a hidden or zero-size match (a collapsed sidebar, a
 * menu not drawn yet) resolves to null, and the step falls back to a centred card.
 */
export function findAnchor(
  anchor: TourAnchor,
  mode: HomeMode,
  root: ParentNode = document,
): HTMLElement | null {
  const id = anchorId(anchor, mode);
  const el = root.querySelector<HTMLElement>(`[data-tour="${CSS.escape(id)}"]`);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? el : null;
}
