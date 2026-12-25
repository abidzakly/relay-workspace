/**
 * Where a character of a textarea sits on screen, so the `@` list opens right under the word being typed. Copies the
 * textarea's text styles into a hidden mirror `div`, puts a marker at the index and measures it (the usual
 * "textarea caret position" technique).
 */

const COPIED = [
  'boxSizing',
  'width',
  'borderTopWidth',
  'borderRightWidth',
  'borderBottomWidth',
  'borderLeftWidth',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'fontStyle',
  'fontVariant',
  'fontWeight',
  'fontStretch',
  'fontSize',
  'fontSizeAdjust',
  'lineHeight',
  'fontFamily',
  'textAlign',
  'textTransform',
  'textIndent',
  'letterSpacing',
  'wordSpacing',
  'tabSize',
] as const;

/** Viewport position of the character at `index`: its left edge, line top and line height. */
export function caretPoint(
  el: HTMLTextAreaElement,
  index: number,
): { x: number; top: number; height: number } {
  const cs = getComputedStyle(el);
  const div = document.createElement('div');
  const st = div.style;
  for (const k of COPIED) st[k] = cs[k];
  st.position = 'absolute';
  st.visibility = 'hidden';
  st.top = '0';
  st.left = '-9999px';
  st.whiteSpace = 'pre-wrap';
  st.overflowWrap = 'break-word';
  st.overflow = 'hidden';
  div.textContent = el.value.slice(0, index);
  const mark = document.createElement('span');
  mark.textContent = el.value.slice(index) || '.';
  div.appendChild(mark);
  document.body.appendChild(div);
  const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.4;
  const rect = el.getBoundingClientRect();
  const out = {
    x: rect.left + mark.offsetLeft - el.scrollLeft,
    top: rect.top + mark.offsetTop - el.scrollTop,
    height: lh,
  };
  div.remove();
  return out;
}
