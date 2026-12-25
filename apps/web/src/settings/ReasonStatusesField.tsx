import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { GlobalConfigPublic } from '@relay/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/Field';
import { describeError } from '@/lib/api';
import { useSaveGlobal } from '@/lib/settingsApi';

const parse = (s: string) =>
  [
    ...new Set(
      s
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
    ),
  ].slice(0, 20);

/** Settings → Notion: the statuses a card can only be moved to with a reason (`notion.reasonStatuses`). */
export function ReasonStatusesField({ settings }: { settings: GlobalConfigPublic }) {
  const { t } = useTranslation();
  const id = useId();
  const saved = settings.notion.reasonStatuses.join(', ');
  const [draft, setDraft] = useState(saved);
  const save = useSaveGlobal();
  const dirty = parse(draft).join(', ') !== saved;

  return (
    <Field
      label={t('settings.reasonStatuses.label')}
      htmlFor={id}
      hint={t('settings.reasonStatuses.hint')}
      error={save.isError ? describeError(save.error) : undefined}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id={id}
          className="max-w-sm"
          value={draft}
          aria-label={t('settings.reasonStatuses.inputLabel')}
          placeholder={t('settings.reasonStatuses.placeholder')}
          onChange={(e) => {
            setDraft(e.target.value);
            save.reset();
          }}
        />
        <Button
          size="sm"
          variant="outline"
          disabled={!dirty || save.isPending}
          onClick={() =>
            save.mutate({
              patch: (cur) => ({
                ...cur,
                notion: { ...cur.notion, reasonStatuses: parse(draft) },
              }),
            })
          }
        >
          {t('settings.reasonStatuses.save')}
        </Button>
        {save.isSuccess && !dirty && (
          <span className="text-xs text-muted-foreground">
            {t('settings.reasonStatuses.saved')}
          </span>
        )}
      </div>
    </Field>
  );
}
