import { ExternalLink } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CiJob } from '@relay/shared';
import { Button } from '@/components/ui/button';
import { useJobLog } from '@/lib/ciApi';
import { StatusMark } from './look';

const BOTTOM_SLACK_PX = 24;
// eslint-disable-next-line no-control-regex
const ANSI_RE = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|[@-Z\\^_])/g;
/** GitLab's collapsible-section markers: `section_start:1700000000:name[collapsed=true]\r`. */
const SECTION_RE = /section_(?:start|end):\d+:[^\r\n]*\r/g;

/** GitLab's raw job log as plain text: colours and section markers out, carriage-return redraws collapsed. */
export function cleanTrace(raw: string): string {
  return raw
    .replace(SECTION_RE, '')
    .replace(ANSI_RE, '')
    .split('\n')
    .map((line) => {
      const i = line.lastIndexOf('\r', line.length - 2);
      return (i >= 0 ? line.slice(i + 1) : line).replace(/\r$/, '');
    })
    .join('\n');
}

/** One job's log, followed as it is written. Plain text in a `pre`: nothing in the output can become markup. */
export function JobLog({ repo, job }: { repo: string; job: CiJob }) {
  const { t } = useTranslation();
  const log = useJobLog(repo, job.bridge ? null : job.id);
  const text = useMemo(() => cleanTrace(log.text), [log.text]);
  const box = useRef<HTMLPreElement>(null);
  const lastTop = useRef(0);
  const [paused, setPaused] = useState(false);

  useLayoutEffect(() => {
    const el = box.current;
    if (el && !paused) el.scrollTop = el.scrollHeight;
  }, [text, paused]);

  const onScroll = () => {
    const el = box.current;
    if (!el) return;
    const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < BOTTOM_SLACK_PX;
    if (!atEnd) setPaused(true);
    else if (el.scrollTop > lastTop.current) setPaused(false);
    lastTop.current = el.scrollTop;
  };

  return (
    <section className="grid gap-2" aria-label={t('pipelines.log.title', { name: job.name })}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="type-micro">{t('pipelines.log.title', { name: job.name })}</h3>
        {log.complete ? (
          <span className="text-xs text-muted-foreground">{t('pipelines.log.complete')}</span>
        ) : (
          <span className="flex items-center gap-2 text-xs text-emphasis">
            <StatusMark status="running" className="scale-75" />
            {t('pipelines.log.following')}
          </span>
        )}
      </div>
      {log.tooLarge && <p className="text-xs text-warning">{t('pipelines.log.tooLarge')}</p>}
      {log.dropped > 0 && <p className="text-xs text-warning">{t('pipelines.log.dropped')}</p>}
      <pre
        ref={box}
        onScroll={onScroll}
        role="log"
        aria-live="off"
        aria-label={t('pipelines.log.aria')}
        tabIndex={0}
        className="ci-log"
      >
        {text || t('pipelines.log.waiting')}
      </pre>
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" variant="outline" onClick={() => setPaused((p) => !p)}>
          {paused ? t('pipelines.log.resume') : t('pipelines.log.pause')}
        </Button>
        {job.webUrl && (
          <Button size="sm" variant="ghost" asChild>
            <a href={job.webUrl} target="_blank" rel="noreferrer">
              <ExternalLink className="size-3.5" />
              {t('pipelines.detail.open')}
            </a>
          </Button>
        )}
      </div>
      {log.error !== null && (
        <p role="alert" className="text-xs text-destructive">
          {t('pipelines.log.error')}
        </p>
      )}
    </section>
  );
}
