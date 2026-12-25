import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { get, put } from '@/lib/api';
import { ErrorAlert, SectionCard } from './SectionCard';

interface MentionRoots {
  /** Saved folders as typed; null = the default. */
  roots: string[] | null;
  /** The workspace roots used by default; null when they live on the host agent's Mac. */
  defaults: string[] | null;
}

const KEY = ['settings', 'mention-roots'] as const;
const WHOLE = '/';
const looksAbsolute = (p: string) => p === '~' || p.startsWith('~/') || p.startsWith('/');

/** Where `@` mentions may reach on this computer (`/api/settings/mention-roots`). Saves on each change. */
export function MentionFoldersCard() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: KEY,
    queryFn: () => get<MentionRoots>('/api/settings/mention-roots'),
  });
  const save = useMutation({
    mutationFn: (roots: string[] | null) =>
      put<MentionRoots>('/api/settings/mention-roots', { roots }),
    onSuccess: (d) => {
      qc.setQueryData(KEY, d);
      // Folder listings cached under the old roots are stale now.
      void qc.invalidateQueries({ queryKey: ['mention', 'dir'] });
    },
  });
  const [draft, setDraft] = useState('');
  const [bad, setBad] = useState(false);

  const roots = q.data?.roots ?? null;
  const whole = roots?.includes(WHOLE) ?? false;
  const busy = save.isPending || q.isLoading;

  const addFolder = () => {
    const p = draft.trim();
    if (!p) return;
    if (!looksAbsolute(p)) {
      setBad(true);
      return;
    }
    setBad(false);
    setDraft('');
    save.mutate([...new Set([...(roots ?? q.data?.defaults ?? []), p])]);
  };

  return (
    <SectionCard
      id="mention-folders"
      title={t('settings.sections.mention-folders')}
      description={t('settings.descriptions.mention-folders')}
    >
      <div className="flex items-center justify-between gap-4">
        <div className="grid gap-1">
          <Label htmlFor="mention-whole">{t('settings.mentionFolders.wholeComputer')}</Label>
          <p className="text-xs text-muted-foreground">
            {t('settings.mentionFolders.wholeComputerHint')}
          </p>
        </div>
        <Switch
          id="mention-whole"
          checked={whole}
          disabled={busy}
          onCheckedChange={(on) =>
            save.mutate(on ? [WHOLE] : (roots ?? []).filter((r) => r !== WHOLE))
          }
        />
      </div>

      {!whole && (
        <div className="grid gap-2">
          <Label>{t('settings.mentionFolders.current')}</Label>
          {roots ? (
            <ul className="flex flex-wrap gap-1.5">
              {roots.map((r) => (
                <li
                  key={r}
                  className="flex items-center gap-1 rounded-control border border-hairline px-2 py-0.5 font-mono text-xs"
                >
                  {r}
                  <button
                    type="button"
                    aria-label={t('settings.mentionFolders.remove', { folder: r })}
                    className="text-muted-foreground hover:text-foreground"
                    disabled={busy}
                    onClick={() => {
                      const next = roots.filter((x) => x !== r);
                      save.mutate(next.length ? next : null);
                    }}
                  >
                    <X className="size-3" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">
              {t('settings.mentionFolders.usingDefault')}{' '}
              {q.data?.defaults
                ? t('settings.mentionFolders.default', { roots: q.data.defaults.join(', ') })
                : t('settings.mentionFolders.defaultRemote')}
            </p>
          )}
          <form
            className="flex max-w-md items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              addFolder();
            }}
          >
            <Input
              aria-label={t('settings.mentionFolders.addLabel')}
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                setBad(false);
              }}
              placeholder={t('settings.mentionFolders.addPlaceholder')}
              className="font-mono text-xs"
              maxLength={1000}
              disabled={busy}
            />
            <Button type="submit" size="sm" variant="outline" disabled={busy || !draft.trim()}>
              {t('settings.mentionFolders.add')}
            </Button>
          </form>
          {bad && (
            <p className="text-xs text-destructive">{t('settings.mentionFolders.absolute')}</p>
          )}
        </div>
      )}

      {roots && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="justify-self-start"
          disabled={busy}
          onClick={() => save.mutate(null)}
        >
          {t('settings.mentionFolders.reset')}
        </Button>
      )}
      {(q.error ?? save.error) && <ErrorAlert error={q.error ?? save.error} />}
    </SectionCard>
  );
}
