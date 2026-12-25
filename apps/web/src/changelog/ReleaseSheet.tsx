import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Copy, Link2 } from 'lucide-react';
import { renderReaderMarkdown } from '@/lib/markdown';
import { cn } from '@/lib/utils';
import type { Lang } from '@/store/ui';
import type { AreaId, Release, ReleaseItem, ReleaseSection } from './releases';
import { toastCopied } from '@/components/toast';

const DAY = 86_400_000;
const locale = (lang: Lang) => (lang === 'id' ? 'id-ID' : 'en-GB');
const toDate = (iso: string) => new Date(`${iso}T00:00:00`);

export function formatDay(iso: string, lang: Lang): string {
  if (!iso) return '';
  return new Intl.DateTimeFormat(locale(lang), {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(toDate(iso));
}

function relativeDay(iso: string, lang: Lang): string {
  const days = Math.round((toDate(iso).getTime() - toDate(todayIso()).getTime()) / DAY);
  const rtf = new Intl.RelativeTimeFormat(locale(lang), { numeric: 'auto' });
  if (Math.abs(days) < 30) return rtf.format(days, 'day');
  if (Math.abs(days) < 365) return rtf.format(Math.round(days / 30), 'month');
  return rtf.format(Math.round(days / 365), 'year');
}

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Sanitized Markdown (marked → DOMPurify), the Reader's flavour. */
function Md({ source, className }: { source: string; className?: string }) {
  const html = useMemo(() => renderReaderMarkdown(source), [source]);
  return <div className={cn('md cl-md', className)} dangerouslySetInnerHTML={{ __html: html }} />;
}

/** Copies `text`, then says so for a moment. */
export function CopyButton({
  text,
  label,
  done,
  icon,
  className,
  children,
}: {
  text: string;
  label: string;
  done: string;
  icon?: 'copy' | 'link';
  className?: string;
  children?: ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  const Icon = copied ? Check : icon === 'link' ? Link2 : Copy;
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          toastCopied();
          window.setTimeout(() => setCopied(false), 1600);
        });
      }}
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 rounded-control transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
        className,
      )}
    >
      <Icon aria-hidden className="size-3.5" />
      {children ? <span aria-live="polite">{copied ? done : children}</span> : null}
    </button>
  );
}

export interface SheetFilter {
  /** Lowercase search text; empty = no search. */
  query: string;
  /** One area to show alone; null = every area. */
  area: AreaId | null;
  /** Only fixes. */
  fixesOnly: boolean;
}

export const isFiltering = (f: SheetFilter) => f.query !== '' || f.area !== null || f.fixesOnly;

export function itemMatches(f: SheetFilter, section: ReleaseSection, item: ReleaseItem) {
  return (
    (f.area === null || section.area === f.area) &&
    (!f.fixesOnly || section.kind === 'fix') &&
    (!f.query || item.text.includes(f.query))
  );
}

/** One release, set as a printed sheet: its version, headline, and what it brought by area. */
export function ReleaseSheet({
  release,
  previous,
  index,
  total,
  lang,
  isCurrent,
  isNew,
  filter,
}: {
  release: Release;
  previous: Release | null;
  index: number;
  total: number;
  lang: Lang;
  isCurrent: boolean;
  isNew: boolean;
  filter: SheetFilter;
}) {
  const { t } = useTranslation();
  const filtering = isFiltering(filter);
  const sections = release.sections
    .map((s) => ({ ...s, items: s.items.filter((it) => itemMatches(filter, s, it)) }))
    .filter((s) => (filtering ? s.items.length > 0 : s.items.length > 0 || s.extra));
  const gap = previous
    ? Math.round((toDate(release.date).getTime() - toDate(previous.date).getTime()) / DAY)
    : null;
  const link = `${window.location.origin}/changelog#${release.version}`;

  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
        <h2 className="type-display text-[clamp(2.75rem,6.2vw,5.75rem)] tabular-nums">
          {release.version.toUpperCase()}
        </h2>
        <p className="flex flex-col gap-1 type-micro text-muted-foreground sm:items-end sm:text-right">
          <time dateTime={release.date} className="text-foreground">
            {formatDay(release.date, lang)}
          </time>
          <span>
            {relativeDay(release.date, lang)}
            {' · '}
            {gap === null
              ? t('changelog.first')
              : gap === 0
                ? t('changelog.sameDay', { version: previous!.version })
                : t('changelog.after', { count: gap, version: previous!.version })}
          </span>
        </p>
      </header>

      {release.headline ? (
        <p className="mt-4 max-w-[24ch] type-accent text-[clamp(1.75rem,3.4vw,2.75rem)] leading-[1.02] text-balance">
          {release.headline}
        </p>
      ) : null}

      <div className="mt-6 flex flex-wrap items-center gap-2">
        {isCurrent ? (
          <span className="rounded-full bg-primary px-2.5 py-1 type-micro text-primary-foreground">
            {t('changelog.onThis')}
          </span>
        ) : null}
        {isNew ? (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emphasis/40 px-2.5 py-1 type-micro text-emphasis">
            <span aria-hidden className="size-1.5 rounded-full bg-emphasis" />
            {t('changelog.newTag')}
          </span>
        ) : null}
        {release.edition ? (
          <span className="rounded-full border border-hairline px-2.5 py-1 type-micro text-muted-foreground">
            {release.edition}
          </span>
        ) : null}
        <span className="type-micro text-muted-foreground tabular-nums">
          {[
            release.counts.new ? t('changelog.counts.new', { count: release.counts.new }) : null,
            release.counts.fix ? t('changelog.counts.fix', { count: release.counts.fix }) : null,
            release.counts.areas
              ? t('changelog.counts.areas', { count: release.counts.areas })
              : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </div>

      {release.intro && !filtering ? (
        <Md source={release.intro} className="mt-8 max-w-[62ch] text-[1.0625rem] leading-relaxed" />
      ) : null}

      {filtering && sections.length === 0 ? (
        <p className="mt-8 type-micro text-muted-foreground">{t('changelog.folded')}</p>
      ) : null}

      {sections.map((s) => (
        <section key={s.title} className="mt-10 first-of-type:mt-9">
          <h3 className="flex items-baseline justify-between gap-4 border-b border-foreground pb-2 type-micro">
            <span>{s.title}</span>
            {s.items.length ? (
              <span className="tabular-nums text-muted-foreground">{s.items.length}</span>
            ) : null}
          </h3>
          {s.items.length ? (
            <ul>
              {s.items.map((it, i) => (
                <li
                  key={i}
                  className="grid gap-x-8 gap-y-1.5 py-4 not-first:rule-row md:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]"
                >
                  {it.lead ? (
                    <p className="text-[0.9375rem] leading-snug font-semibold text-balance">
                      {it.lead}
                    </p>
                  ) : null}
                  <Md
                    source={it.body}
                    className={cn(
                      'text-[0.9375rem] leading-relaxed text-foreground/85',
                      !it.lead && 'md:col-span-2',
                    )}
                  />
                </li>
              ))}
            </ul>
          ) : null}
          {s.extra && !filtering ? (
            <Md source={s.extra} className="mt-4 text-[0.9375rem] leading-relaxed" />
          ) : null}
        </section>
      ))}

      {release.update && !filtering ? (
        <section className="mt-10">
          <h3 className="border-b border-foreground pb-2 type-micro">{t('changelog.update')}</h3>
          {release.update.command ? (
            <div className="mt-4 flex items-start gap-3 rounded-surface bg-terminal px-4 py-3 font-mono text-[0.8125rem] leading-6 text-terminal-foreground">
              <span aria-hidden className="select-none opacity-50">
                $
              </span>
              <code className="min-w-0 flex-1 break-words whitespace-pre-wrap">
                {release.update.command}
              </code>
              <CopyButton
                text={release.update.command}
                label={t('changelog.copyCommand')}
                done={t('changelog.copied')}
                className="mt-0.5 px-1.5 py-0.5 text-[0.75rem] text-terminal-foreground/70 hover:text-terminal-foreground"
              >
                {t('changelog.copy')}
              </CopyButton>
            </div>
          ) : null}
          {release.update.notes ? (
            <Md
              source={release.update.notes}
              className="mt-3 text-[0.9375rem] leading-relaxed text-foreground/85"
            />
          ) : null}
        </section>
      ) : null}

      <footer className="mt-12 flex items-center justify-between gap-4 font-mono text-[0.6875rem] tracking-[0.08em] text-muted-foreground">
        <span className="tabular-nums">
          {t('changelog.sheet', {
            n: String(index + 1).padStart(2, '0'),
            total: String(total).padStart(2, '0'),
          })}
        </span>
        <CopyButton
          text={link}
          icon="link"
          label={t('changelog.copyLink', { version: release.version })}
          done={t('changelog.linkCopied')}
          className="px-1.5 py-1 hover:text-foreground"
        >
          {release.version}
        </CopyButton>
      </footer>
    </>
  );
}
