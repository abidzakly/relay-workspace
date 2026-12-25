import { Extension } from '@tiptap/core';
import type { Node as PmNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { LANGS, languageFor, type Lang } from '@/review/languageFor';
import { tokenize } from '@/review/highlight';
import type { Token } from '@/review/intraline';

/**
 * Colours code blocks in the composer with the Code Reviewer's shiki highlighter. Tokenizing is async: a block shows
 * plain until its tokens arrive, then a meta transaction redraws it. Results are cached by language and text, so
 * typing only re-tokenizes the block being edited. Long blocks stay plain.
 */

const MAX = 20_000;
const ALIAS: Record<string, Lang> = {
  sh: 'shellscript',
  bash: 'shellscript',
  zsh: 'shellscript',
  shell: 'shellscript',
  console: 'shellscript',
  yml: 'yaml',
  md: 'markdown',
  html: 'html',
  kt: 'kotlin',
  py: 'python',
  rb: 'ruby',
  rs: 'rust',
  cs: 'csharp',
};

/** A fence label (`ts`, `bash`, `typescript`) as a language the highlighter loads, or null. */
export function langOf(label: string | null | undefined): Lang | null {
  const l = (label ?? '').trim().toLowerCase();
  if (!l) return null;
  if ((LANGS as readonly string[]).includes(l)) return l as Lang;
  return ALIAS[l] ?? languageFor(`x.${l}`);
}

const key = new PluginKey<DecorationSet>('rcHighlight');
const cache = new Map<string, Token[][]>();
const pending = new Set<string>();

function decorate(doc: PmNode): DecorationSet {
  const out: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== 'codeBlock') return true;
    const lang = langOf(node.attrs.language as string | null);
    const text = node.textContent;
    if (!lang || !text || text.length > MAX) return false;
    const lines = cache.get(`${lang}\n${text}`);
    if (!lines) return false;
    let at = pos + 1;
    lines.forEach((line, i) => {
      for (const tok of line) {
        const end = at + tok.content.length;
        if (tok.style && end > at) {
          const style = Object.entries(tok.style)
            .map(([k, v]) => `${k}:${v}`)
            .join(';');
          out.push(Decoration.inline(at, end, { class: 'rc-tok', style }));
        }
        at = end;
      }
      if (i < lines.length - 1) at += 1; // the newline
    });
    return false;
  });
  return DecorationSet.create(doc, out);
}

export const CodeHighlight = Extension.create({
  name: 'rcHighlight',
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key,
        state: {
          init: (_, { doc }) => decorate(doc),
          apply: (tr, old) =>
            tr.docChanged || tr.getMeta(key) ? decorate(tr.doc) : old.map(tr.mapping, tr.doc),
        },
        props: { decorations: (state) => key.getState(state) },
        view: (view) => {
          let alive = true;
          const load = () => {
            view.state.doc.descendants((node) => {
              if (node.type.name !== 'codeBlock') return true;
              const lang = langOf(node.attrs.language as string | null);
              const text = node.textContent;
              const id = `${lang}\n${text}`;
              if (!lang || !text || text.length > MAX || cache.has(id) || pending.has(id))
                return false;
              pending.add(id);
              void tokenize(text, lang)
                .then((lines) => {
                  if (cache.size > 200) cache.clear();
                  cache.set(id, lines);
                })
                .catch(() => undefined)
                .finally(() => {
                  pending.delete(id);
                  if (alive && !view.isDestroyed) view.dispatch(view.state.tr.setMeta(key, true));
                });
              return false;
            });
          };
          load();
          return {
            update: (v, prev) => {
              if (!v.state.doc.eq(prev.doc)) load();
            },
            destroy: () => {
              alive = false;
            },
          };
        },
      }),
    ];
  },
});
