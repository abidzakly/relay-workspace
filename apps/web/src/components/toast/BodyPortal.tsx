import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * Floating layers (the island, the toasts, the drop targets) render at the end of <body>, so no page's stacking
 * context can hold them below the sidebar or a sticky header, wherever in the tree they are mounted.
 */
export function BodyPortal({ children }: { children: ReactNode }) {
  return createPortal(children, document.body);
}
