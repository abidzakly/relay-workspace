import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { COMMAND_ACTIONS, commandSlug, normalizeWord, type CommandAction } from '@relay/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useSaveVoiceSettings, useVoice, type VoiceSettings } from '@/lib/voiceApi';

const KEY = {
  stop: 'stopWords',
  pause: 'pauseWords',
  continue: 'continueWords',
  skip: 'skipWords',
} as const satisfies Record<CommandAction, keyof VoiceSettings>;

/**
 * What the user's words do while Jarvis talks: four lists (stop, pause, continue, skip), each with the built-in words
 * and any the user types. A word with no recording works through the speech model only, and says so.
 */
export function CommandWords({ onRecord }: { onRecord: () => void }) {
  const { t } = useTranslation();
  const q = useVoice();
  const save = useSaveVoiceSettings();
  const [draft, setDraft] = useState<Partial<Record<CommandAction, string>>>({});
  const s = q.data?.settings;
  if (!s || !q.data) return null;
  const taken = q.data.clips.words;
  const target = q.data.clips.target.word;
  const all = COMMAND_ACTIONS.flatMap((a) => s[KEY[a]]).map(commandSlug);

  const write = (action: CommandAction, words: string[]) =>
    save.mutate({ [KEY[action]]: words } as Partial<VoiceSettings>);
  const add = (action: CommandAction) => {
    const w = normalizeWord(draft[action] ?? '');
    setDraft((d) => ({ ...d, [action]: '' }));
    if (!w || !commandSlug(w) || all.includes(commandSlug(w))) return;
    write(action, [...s[KEY[action]], w]);
  };

  return (
    <div className="grid gap-3 rounded-control border border-hairline px-4 py-3 text-sm">
      <p className="font-medium">{t('voice.words.title')}</p>
      <p className="text-muted-foreground">{t('voice.words.body')}</p>
      {COMMAND_ACTIONS.map((action) => (
        <div key={action} className="grid gap-1.5">
          <p className="font-medium">{t(`voice.words.action.${action}`)}</p>
          <p className="text-xs text-muted-foreground">{t(`voice.words.hint.${action}`)}</p>
          <ul className="flex flex-wrap gap-1.5">
            {s[KEY[action]].map((w) => {
              const recorded = (taken[commandSlug(w)] ?? 0) >= target;
              return (
                <li
                  key={w}
                  className="flex items-center gap-1 rounded-full border border-hairline py-0.5 pr-1 pl-2.5"
                >
                  <span>{w}</span>
                  {!recorded && (
                    <span className="text-xs text-muted-foreground">
                      {t('voice.words.notRecorded')}
                    </span>
                  )}
                  <button
                    type="button"
                    aria-label={t('voice.words.remove', { word: w })}
                    className="rounded-full p-0.5 text-muted-foreground hover:bg-muted"
                    onClick={() =>
                      write(
                        action,
                        s[KEY[action]].filter((x) => x !== w),
                      )
                    }
                  >
                    <X className="size-3" />
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="flex gap-2">
            <Input
              aria-label={t('voice.words.add', { action: t(`voice.words.action.${action}`) })}
              placeholder={t('voice.words.placeholder')}
              className="w-48"
              maxLength={30}
              value={draft[action] ?? ''}
              onChange={(e) => setDraft((d) => ({ ...d, [action]: e.target.value }))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') add(action);
              }}
            />
            <Button size="sm" variant="outline" onClick={() => add(action)}>
              {t('voice.words.addButton')}
            </Button>
          </div>
        </div>
      ))}
      {all.some((slug) => (taken[slug] ?? 0) < target) && (
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">{t('voice.words.recordHint')}</p>
          <Button size="sm" variant="outline" onClick={onRecord}>
            {t('voice.words.record')}
          </Button>
        </div>
      )}
    </div>
  );
}
