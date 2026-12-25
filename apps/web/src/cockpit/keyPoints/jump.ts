/**
 * Finding turns in the chat column. Each item's wrapper carries `data-turn` (its turn number) and the wrapper of a
 * developer message also `data-turn-start`. A wrapper may be `display: contents`, so its children are the boxes.
 */

function boxesOf(el: Element): HTMLElement[] {
  return Array.from(el.children).filter((c): c is HTMLElement => c instanceof HTMLElement);
}

/** Scrolls to the start of `from` and flashes every block of turns `from`–`to`. False when the turn is not shown. */
export function jumpToTurn(root: HTMLElement, from: number, to: number): boolean {
  const start = root.querySelector(`[data-turn-start="${from}"]`);
  const first = start ? boxesOf(start)[0] : undefined;
  if (!first) return false;
  first.scrollIntoView({ block: 'start', behavior: 'smooth' });
  const boxes: HTMLElement[] = [];
  root.querySelectorAll<HTMLElement>('[data-turn]').forEach((w) => {
    const n = Number(w.dataset.turn);
    if (n >= from && n <= to) boxes.push(...boxesOf(w));
  });
  for (const b of boxes) {
    b.classList.remove('ck-flash');
    // Restart the animation when the same turn is picked twice.
    void b.offsetWidth;
    b.classList.add('ck-flash');
    setTimeout(() => b.classList.remove('ck-flash'), 1_700);
  }
  return true;
}

/** The turn being read: the last one whose message starts above the top part of the scroller. */
export function turnInView(root: HTMLElement, scroller: HTMLElement): number {
  const line = scroller.getBoundingClientRect().top + Math.min(160, scroller.clientHeight / 3);
  let current = 0;
  for (const w of root.querySelectorAll<HTMLElement>('[data-turn-start]')) {
    const box = boxesOf(w)[0];
    if (!box) continue;
    if (box.getBoundingClientRect().top > line) break;
    current = Number(w.dataset.turnStart);
  }
  return current;
}
