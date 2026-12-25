import { useState, type PointerEvent, type ReactNode } from 'react';
import { KeyPointsPeek } from './KeyPointsPeek';
import { usePendingJump } from './keyPointsApi';
import { useLongPress } from './useLongPress';

type Handle = { onPointerDown?: (e: PointerEvent<HTMLElement>) => void } & Record<string, unknown>;

/**
 * Hold a sidebar chat row to see its key points; pick one to open the chat there. `bind` merges the hold into the
 * row's drag handle (both listen to the same press). A hold drops a touch drag that started meanwhile, so the row
 * does not stay picked up under the card.
 */
export function useRowPeek({
  sessionId,
  name,
  onOpen,
  disabled,
}: {
  sessionId: string;
  name: string;
  onOpen: () => void;
  disabled: boolean;
}): {
  bind: <H extends Handle>(handle: H) => H;
  holding: boolean;
  justHeld: () => boolean;
  peek: ReactNode;
} {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const press = useLongPress((el) => {
    // A touch hold has picked the row up by now (dnd-kit marks it pressed); its sensors cancel on Escape.
    if (el.getAttribute('aria-pressed') === 'true')
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape' }));
    setAnchor(el);
  }, disabled);
  const bind = <H extends Handle>(handle: H): H => ({
    ...handle,
    ...press.handlers,
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      handle.onPointerDown?.(e);
      press.handlers.onPointerDown(e);
    },
  });
  const peek = anchor ? (
    <KeyPointsPeek
      sessionId={sessionId}
      name={name}
      anchor={anchor}
      onClose={() => setAnchor(null)}
      onPick={(p) => {
        setAnchor(null);
        usePendingJump.getState().set({ sessionId, turn: p.turnFrom, to: p.turnTo });
        onOpen();
      }}
    />
  ) : null;
  return { bind, holding: press.holding, justHeld: press.justHeld, peek };
}
