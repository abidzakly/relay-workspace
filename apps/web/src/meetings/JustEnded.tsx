import { History } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Meeting } from '@relay/shared';
import { useAiOn } from './BriefDialog';
import { FollowupAction } from './FollowupDialog';
import { whenText } from './invite';

/**
 * "Just ended": meetings that ended in the last hours, so a follow-up (from notes or the call transcript) is still one
 * click away after the meeting leaves the list. Hidden without AI or when nothing ended.
 */
export function JustEnded({ meetings }: { meetings: Meeting[] }) {
  const { t, i18n } = useTranslation();
  const ai = useAiOn();
  if (!ai || meetings.length === 0) return null;
  return (
    <section aria-labelledby="just-ended" className="grid gap-2">
      <h2 id="just-ended" className="type-micro text-muted-foreground">
        {t('meetings.ended.title')}
      </h2>
      <ul className="grid gap-1.5">
        {meetings.map((m) => (
          <li
            key={m.id}
            className="flex items-center gap-3 rounded-control border border-hairline px-3 py-2"
          >
            <History className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <div className="grid min-w-0 flex-1 gap-0.5">
              <span className="truncate text-sm text-foreground">{m.title}</span>
              <span className="text-xs text-muted-foreground">
                {whenText(i18n.language, m.start, m.end)}
              </span>
            </div>
            <span className="hidden text-xs text-muted-foreground sm:inline">
              {t('meetings.ended.hint')}
            </span>
            <FollowupAction m={m} />
          </li>
        ))}
      </ul>
    </section>
  );
}
