/**
 * Let portalled floating cards scroll while a dialog is open.
 *
 * Radix dialogs lock page scroll with react-remove-scroll, which listens for `wheel` and `touchmove` on `document` and
 * cancels any that start outside the dialog content. Floating menus and cards (`Dropdown`, `Combobox`, `AiInfo`, …)
 * are portalled to `body`, so they count as outside and their own scroll was cancelled too. Such an event is stopped
 * before it reaches `document`; the browser still scrolls the card natively. Installed once; it does nothing while no
 * dialog is open.
 */
if (typeof window !== 'undefined') {
  const keepFloatingScroll = (e: Event) => {
    if (!(e.target instanceof Element) || e.target.closest('[data-floating-menu]') === null) return;
    if (document.querySelector('[role="dialog"][data-state="open"]')) e.stopPropagation();
  };
  for (const type of ['wheel', 'touchmove'] as const) {
    window.addEventListener(type, keepFloatingScroll, { capture: true, passive: true });
  }
}

export {};
