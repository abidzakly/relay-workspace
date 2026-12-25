import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ErrorAlert } from '@/settings/SectionCard';
import {
  useAddJarvisNote,
  useDeleteJarvisNote,
  useEditJarvisNote,
  useJarvisNotes,
} from '@/lib/jarvisNotesApi';

const MAX = 500;

/**
 * What Jarvis remembers: the notes it follows in every conversation. Jarvis adds them itself ("remember…", a correction);
 * here the user adds, edits and deletes them.
 */
export function JarvisNotesEditor() {
  const { t } = useTranslation();
  const q = useJarvisNotes();
  const add = useAddJarvisNote();
  const edit = useEditJarvisNote();
  const remove = useDeleteJarvisNote();
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const notes = q.data?.notes ?? [];

  const submit = () => {
    const text = draft.trim();
    if (!text) return;
    add.mutate(text, { onSuccess: () => setDraft('') });
  };
  const saveEdit = () => {
    if (!editing) return;
    const text = editing.text.trim();
    if (!text) return;
    edit.mutate({ id: editing.id, text }, { onSuccess: () => setEditing(null) });
  };

  return (
    <div className="grid gap-3 rounded-control border border-hairline px-4 py-3 text-sm">
      <p className="font-medium">{t('voice.notes.title')}</p>
      <p className="text-muted-foreground">{t('voice.notes.body')}</p>
      {q.data && notes.length === 0 && (
        <p className="text-xs text-muted-foreground">{t('voice.notes.empty')}</p>
      )}
      {notes.length > 0 && (
        <ul className="grid gap-1.5">
          {notes.map((n) =>
            editing?.id === n.id ? (
              <li key={n.id} className="flex gap-2">
                <Input
                  aria-label={t('voice.notes.edit')}
                  value={editing.text}
                  maxLength={MAX}
                  autoFocus
                  onChange={(e) => setEditing({ id: n.id, text: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') saveEdit();
                    if (e.key === 'Escape') setEditing(null);
                  }}
                />
                <Button size="sm" onClick={saveEdit} disabled={edit.isPending}>
                  {t('voice.notes.save')}
                </Button>
                <Button size="sm" variant="outline" onClick={() => setEditing(null)}>
                  {t('voice.notes.cancel')}
                </Button>
              </li>
            ) : (
              <li
                key={n.id}
                className="flex items-start justify-between gap-2 rounded-control border border-hairline px-3 py-2"
              >
                <span>
                  {n.text}
                  {n.source === 'correction' && (
                    <span className="ml-2 text-xs text-muted-foreground">
                      {t('voice.notes.fromCorrection')}
                    </span>
                  )}
                </span>
                <span className="flex shrink-0 gap-1">
                  <button
                    type="button"
                    aria-label={t('voice.notes.edit')}
                    title={t('voice.notes.edit')}
                    className="rounded-full p-1 text-muted-foreground hover:bg-muted"
                    onClick={() => setEditing({ id: n.id, text: n.text })}
                  >
                    <Pencil className="size-3" />
                  </button>
                  <button
                    type="button"
                    aria-label={t('voice.notes.remove', { text: n.text })}
                    title={t('voice.notes.remove', { text: n.text })}
                    className="rounded-full p-1 text-muted-foreground hover:bg-muted"
                    onClick={() => remove.mutate(n.id)}
                  >
                    <X className="size-3" />
                  </button>
                </span>
              </li>
            ),
          )}
        </ul>
      )}
      <div className="flex gap-2">
        <Input
          aria-label={t('voice.notes.addLabel')}
          placeholder={t('voice.notes.placeholder')}
          maxLength={MAX}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit();
          }}
        />
        <Button size="sm" variant="outline" onClick={submit} disabled={add.isPending}>
          {t('voice.notes.add')}
        </Button>
      </div>
      <ErrorAlert error={q.error ?? add.error ?? edit.error ?? remove.error} />
    </div>
  );
}
