import { AlertTriangle, ExternalLink } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { PeopleResult } from '@relay/shared';
import { Button } from '@/components/ui/button';

/**
 * Google refused to search contacts although Relay is allowed: what is wrong, in plain words, and one button to the
 * console page that fixes it (the People API switch of Relay's own Cloud project, or its scopes page).
 */
export function PeopleProblem({
  problem,
  fixUrl,
}: {
  problem: PeopleResult['problem'];
  fixUrl: string | null | undefined;
}) {
  const { t } = useTranslation();
  if (!problem) return null;
  const off = problem === 'api_off';
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-warning/30 bg-warning/[0.06] px-3 py-2"
    >
      <p className="flex min-w-0 flex-1 items-start gap-2 text-xs">
        <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        <span>{t(off ? 'meetings.people.apiOff' : 'meetings.people.scopeMissing')}</span>
      </p>
      {fixUrl ? (
        <Button asChild size="sm" variant="outline">
          <a href={fixUrl} target="_blank" rel="noopener noreferrer">
            <ExternalLink className="size-3.5" aria-hidden />
            {t(off ? 'meetings.people.turnOn' : 'meetings.people.addScopes')}
          </a>
        </Button>
      ) : null}
    </div>
  );
}
