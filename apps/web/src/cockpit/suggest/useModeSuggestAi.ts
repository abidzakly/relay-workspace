import { useEffect, useState } from 'react';
import type { AiGeneratedBy } from '@relay/shared';
import { post } from '@/lib/api';
import type { ComposerMode } from '@/lib/chatApi';
import { useSettings } from '@/lib/settingsApi';
import { draftUnsure, replyUnsure, type SuggestInput } from './heuristics';

/** How long the draft must rest before the AI check looks at it. */
const DRAFT_PAUSE_MS = 1_500;

type Pick = NonNullable<SuggestInput['ai']>;

/** Answers already had, by source + mode + text: the same text is never asked twice (this tab). */
const answers = new Map<string, { mode: ComposerMode; by?: AiGeneratedBy } | null>();

/**
 * The opt-in AI check (Settings → AI → "Suggest modes with AI when the rules are unsure"): when the rules saw a long
 * draft or reply they could not read, it asks the `mode-suggest` template once, after a typing pause for a draft. Off,
 * or with the rules sure, it does nothing.
 */
export function useModeSuggestAi(input: SuggestInput): Pick | null {
  const on = useSettings().data?.agentModels.modeSuggestAi === true;
  const source = on ? (draftUnsure(input) ? 'draft' : replyUnsure(input) ? 'reply' : null) : null;
  const text = source === 'draft' ? input.text.trim() : source === 'reply' ? input.reply!.text : '';
  const key = source ? `${source}:${input.mode}:${text}` : '';
  const [pick, setPick] = useState<Pick | null>(null);

  useEffect(() => {
    setPick(null);
    if (!source) return;
    const show = (a: { mode: ComposerMode; by?: AiGeneratedBy } | null) =>
      setPick(a ? { ...a, source, key: `${source}:${hash(text)}` } : null);
    if (answers.has(key)) {
      show(answers.get(key)!);
      return;
    }
    let live = true;
    const timer = setTimeout(
      () => {
        void post<{ mode?: ComposerMode | 'none'; generatedBy?: AiGeneratedBy; disabled?: true }>(
          '/api/cockpit/mode-suggest',
          {
            text,
            mode: input.mode,
            source,
          },
        )
          .then((r) => {
            const a =
              r.mode && r.mode !== 'none'
                ? { mode: r.mode, ...(r.generatedBy ? { by: r.generatedBy } : {}) }
                : null;
            answers.set(key, a);
            if (live) show(a);
          })
          // A failed check shows nothing: the rules still run.
          .catch(() => answers.set(key, null));
      },
      source === 'draft' ? DRAFT_PAUSE_MS : 0,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // `key` covers the source, the mode and the text.
  }, [key]);

  return pick;
}

/** A short, stable id for a text (dismiss keys). */
function hash(text: string): string {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (Math.imul(31, h) + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}
