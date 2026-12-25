import {
  Ban,
  Bot,
  Check,
  CircleSlash,
  CornerDownRight,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { useState } from 'react';
import type { AcCheck, AcItem, AcState, Finding, TestBenchState } from '@relay/shared';
import { Badge } from '@/components/Badge';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { describeError } from '@/lib/api';
import { evidenceUrl, useDeleteFinding, useSetCheck, useUpdateFinding } from '@/lib/testBenchApi';
import { cn } from '@/lib/utils';
import { FindingDetailDialog } from './FindingDetailDialog';
import { FindingImages } from './FindingImages';
import {
  CheckMeta,
  FindingStatusActions,
  OriginBadge,
  SEVERITY_BADGE,
  STATUS_BADGE,
  isDone,
  opensDetail,
} from './findingBits';
import { FoldSection } from './FoldSection';

/**
 * The left column of the Test Bench: the card's Acceptance Criteria, the regression checks of
 * fixed findings, and the findings themselves. Every state has an icon and a word, never colour alone. Ticks are
 * stored in this app only; Notion's own checkbox is shown as "QA ticked" and never written.
 */

const STATES: {
  state: Exclude<AcState, 'untested' | 'excused'>;
  label: string;
  icon: typeof Check;
  on: string;
}[] = [
  { state: 'pass', label: 'Pass', icon: Check, on: 'bg-moss/15 text-success border-moss/50' },
  {
    state: 'fail',
    label: 'Fail',
    icon: X,
    on: 'bg-destructive/10 text-destructive border-destructive/40',
  },
  {
    state: 'blocked',
    label: 'Blocked',
    icon: Ban,
    on: 'bg-warning/15 text-warning border-warning/40',
  },
];

function StateButtons({
  current,
  onSet,
  disabled,
}: {
  current: AcState;
  onSet: (s: AcState) => void;
  disabled: boolean;
}) {
  return (
    <div role="group" aria-label="Result" className="flex shrink-0 gap-1">
      {STATES.map(({ state, label, icon: Icon, on }) => {
        const active = current === state;
        return (
          <button
            key={state}
            type="button"
            aria-pressed={active}
            disabled={disabled}
            onClick={() => onSet(active ? 'untested' : state)}
            className={cn(
              'tactile flex h-8 items-center gap-1 rounded-control border px-2 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50',
              active ? on : 'border-transparent text-muted-foreground hover:bg-muted',
            )}
          >
            <Icon aria-hidden className="size-3.5" />
            <span className={cn(!active && 'sr-only sm:not-sr-only')}>{label}</span>
          </button>
        );
      })}
    </div>
  );
}

function AcRow({
  item,
  check,
  headSha,
  selected,
  onSelect,
  onSet,
  busy,
  hasFrame,
}: {
  item: AcItem;
  check: AcCheck | undefined;
  headSha: string | null;
  selected: boolean;
  onSelect: () => void;
  onSet: (s: AcState, note?: string) => void;
  busy: boolean;
  hasFrame: boolean;
}) {
  const [excusing, setExcusing] = useState(false);
  const [reason, setReason] = useState(check?.state === 'excused' ? check.note : '');
  const state = check?.state ?? 'untested';
  return (
    <li
      className={cn(
        'grid grid-cols-[minmax(0,1fr)] gap-2 rounded-surface border p-3 transition-colors',
        selected ? 'border-primary bg-primary/5' : 'bg-card',
      )}
    >
      <div className="flex flex-wrap items-start gap-2">
        <button
          type="button"
          onClick={onSelect}
          aria-pressed={selected}
          className="min-w-0 flex-[1_1_12rem] text-left text-sm break-words focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {item.text}
          <span className="mt-1 flex flex-wrap gap-1.5">
            {item.notionChecked && <Badge variant="outline">QA ticked in Notion</Badge>}
            {hasFrame && <Badge variant="outline">Figma frame</Badge>}
            {state === 'excused' && (
              <Badge variant="outline">
                <CircleSlash aria-hidden /> Not applicable
              </Badge>
            )}
          </span>
        </button>
        <StateButtons current={state} onSet={(s) => onSet(s)} disabled={busy} />
      </div>
      <CheckMeta check={check} headSha={headSha} />
      {item.reason && <p className="text-xs text-muted-foreground">Notion note: {item.reason}</p>}
      {excusing ? (
        <form
          className="grid grid-cols-[minmax(0,1fr)] gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (reason.trim().length < 3) return;
            onSet('excused', reason.trim());
            setExcusing(false);
          }}
        >
          <Textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Why does this AC not apply to this branch?"
            className="min-h-14"
            maxLength={1000}
            autoFocus
          />
          <div className="flex gap-2">
            <Button size="sm" type="submit" disabled={reason.trim().length < 3}>
              Save reason
            </Button>
            <Button size="sm" variant="ghost" type="button" onClick={() => setExcusing(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        state !== 'excused' && (
          <button
            type="button"
            className="justify-self-start text-xs text-muted-foreground underline-offset-2 hover:underline"
            onClick={() => setExcusing(true)}
          >
            Not applicable…
          </button>
        )
      )}
    </li>
  );
}

function FindingRow({
  f,
  repo,
  branch,
  onEdit,
  onOpen,
  acText,
  parent,
}: {
  f: Finding;
  repo: string;
  branch: string;
  onEdit: () => void;
  /** Shows the whole finding. */
  onOpen: () => void;
  acText: string | null;
  /** The fixed finding this one follows up (its regression check failed). */
  parent: Finding | undefined;
}) {
  const update = useUpdateFinding(repo, branch);
  const remove = useDeleteFinding(repo, branch);
  const done = isDone(f);
  const { t } = useTranslation();
  const { confirm, confirmDialog } = useConfirm();
  return (
    <li
      role="button"
      tabIndex={0}
      aria-label={t('testBench.detail.open', { title: f.title })}
      onClick={(e) => opensDetail(e) && onOpen()}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
        e.preventDefault();
        onOpen();
      }}
      className={cn(
        'grid cursor-pointer grid-cols-[minmax(0,1fr)] gap-1.5 rounded-surface border bg-card p-3 transition-colors hover:border-foreground/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        done && 'opacity-70',
      )}
    >
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 pt-1 text-sm font-medium [overflow-wrap:anywhere]">
          {f.title}
        </p>
        <Badge variant={SEVERITY_BADGE[f.severity]} className="mt-0.5">
          {f.severity}
        </Badge>
        <span className="-my-0.5 -mr-1.5 flex shrink-0">
          <Button
            size="icon"
            variant="ghost"
            className="size-8"
            aria-label={t('testBench.finding.edit', { title: f.title })}
            title={t('testBench.finding.editShort')}
            onClick={onEdit}
          >
            <Pencil className="size-3.5" />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="size-8 hover:text-destructive"
            aria-label={t('testBench.finding.deleteLabel', { title: f.title })}
            title={t('testBench.finding.delete')}
            onClick={() => {
              void confirm({
                title: t('testBench.finding.deleteTitle', { title: f.title }),
                confirmLabel: t('testBench.finding.delete'),
                destructive: true,
              }).then((ok) => ok && remove.mutate(f.id));
            }}
          >
            <Trash2 className="size-3.5" />
          </Button>
        </span>
      </div>
      <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <Badge variant={STATUS_BADGE[f.status]}>{t(`testBench.status.${f.status}`)}</Badge>
        {f.source === 'ai' && (
          <Badge variant="outline">
            <Bot aria-hidden /> {t('testBench.finding.foundByAi')}
          </Badge>
        )}
        <OriginBadge f={f} />
        {acText && <span className="min-w-0 truncate">· AC: {acText}</span>}
      </p>
      {done && f.closeNote && (
        <p className="line-clamp-2 text-xs [overflow-wrap:anywhere] text-muted-foreground">
          {t('testBench.finding.closedBecause', { reason: f.closeNote })}
        </p>
      )}
      {parent && (
        <p className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
          <CornerDownRight aria-hidden className="size-3.5 shrink-0" />
          <span className="min-w-0 truncate">
            {t('testBench.finding.followUpOf', { title: parent.title })}
          </span>
        </p>
      )}
      {f.description && (
        <p className="line-clamp-2 text-xs [overflow-wrap:anywhere] text-muted-foreground">
          {f.description}
        </p>
      )}
      {f.actual && (
        <p className="line-clamp-3 text-xs [overflow-wrap:anywhere]">Actual: {f.actual}</p>
      )}
      {f.screenshotPath && (
        <a
          href={evidenceUrl(f.screenshotPath)}
          target="_blank"
          rel="noopener noreferrer"
          className="justify-self-start text-xs underline"
        >
          Screen when found
        </a>
      )}
      <FindingImages f={f} />
      {f.imagesCleaned && f.images.length === 0 && (
        <p className="text-2xs text-muted-foreground">{t('testBench.finding.imagesCleaned')}</p>
      )}
      <FindingStatusActions f={f} update={update} />
      {(update.error || remove.error) && (
        <p className="text-xs text-destructive">{describeError(update.error ?? remove.error)}</p>
      )}
      {confirmDialog}
    </li>
  );
}

export function AcChecklist({
  repo,
  branch,
  st,
  selectedKey,
  onSelect,
  onAddFinding,
  onEditFinding,
  onFailRegression,
}: {
  repo: string;
  branch: string;
  st: TestBenchState;
  selectedKey: string | null;
  onSelect: (key: string) => void;
  onAddFinding: (acKey: string | null) => void;
  onEditFinding: (f: Finding) => void;
  /** Fail on a regression check: log a follow-up finding (the Fail is saved with it). */
  onFailRegression: (f: Finding) => void;
}) {
  const { t } = useTranslation();
  const setCheck = useSetCheck(repo, branch);
  const checks = new Map(st.checks.map((c) => [c.target, c]));
  const ac = st.body?.ac ?? [];
  const sections = new Map<string, AcItem[]>();
  for (const item of ac) {
    const k = item.section ?? 'Acceptance Criteria';
    sections.set(k, [...(sections.get(k) ?? []), item]);
  }
  // New work, retests and closed findings each get their own list, so a done label never sits among open ones.
  const regressions = st.findings.filter((f) => f.status === 'fixed');
  const openFindings = st.findings.filter((f) => f.status === 'open' || f.status === 'fixing');
  const doneFindings = st.findings.filter((f) => f.status === 'verified' || f.status === 'wontfix');
  const byId = new Map(st.findings.map((f) => [f.id, f]));
  const acText = (key: string | null) =>
    key ? (ac.find((a) => a.key === key)?.text ?? null) : null;
  const row = (f: Finding) => (
    <FindingRow
      key={f.id}
      f={f}
      repo={repo}
      branch={branch}
      acText={acText(f.acKey)}
      parent={f.parentId ? byId.get(f.parentId) : undefined}
      onEdit={() => onEditFinding(f)}
      onOpen={() => setDetail(f.id)}
    />
  );
  /** The finding shown whole (its card was clicked). */
  const [detail, setDetail] = useState<string | null>(null);
  const shown = detail ? byId.get(detail) : undefined;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-5">
      {ac.length === 0 && st.body && (
        <p className="rounded-surface border border-dashed p-4 text-sm text-muted-foreground">
          No Acceptance Criteria found in the card. Add to-dos under an “Acceptance Criteria”
          heading in Notion, then refresh.
        </p>
      )}
      {[...sections].map(([title, items]) => (
        <section key={title} className="grid grid-cols-[minmax(0,1fr)] gap-2">
          <h2 className="font-mono text-xs tracking-wide text-muted-foreground uppercase">
            {title}
          </h2>
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-2">
            {items.map((item) => (
              <AcRow
                key={item.key}
                item={item}
                check={checks.get(`ac:${item.key}`)}
                headSha={st.headSha}
                selected={selectedKey === item.key}
                onSelect={() => onSelect(item.key)}
                hasFrame={!!st.frames[item.key]}
                busy={setCheck.isPending && setCheck.variables?.target === `ac:${item.key}`}
                onSet={(state, note) => {
                  setCheck.mutate({ target: `ac:${item.key}`, state, ...(note ? { note } : {}) });
                  if (state === 'fail') onAddFinding(item.key);
                }}
              />
            ))}
          </ul>
        </section>
      ))}

      <FoldSection
        id="open"
        title={t('testBench.list.open')}
        count={openFindings.length}
        action={
          <Button size="sm" variant="outline" onClick={() => onAddFinding(selectedKey)}>
            <Plus className="size-4" /> {t('testBench.list.log')}
          </Button>
        }
      >
        {openFindings.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('testBench.list.nothingOpen')}</p>
        ) : (
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-2">{openFindings.map(row)}</ul>
        )}
      </FoldSection>

      {regressions.length > 0 && (
        <FoldSection
          id="regressions"
          title={t('testBench.list.regressions')}
          count={regressions.length}
        >
          <p className="text-xs text-muted-foreground">{t('testBench.list.regressionsHint')}</p>
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-2">
            {regressions.map((f) => {
              const check = checks.get(`finding:${f.id}`);
              const followUps = st.findings.filter((c) => c.parentId === f.id);
              return (
                <li
                  key={f.id}
                  role="button"
                  tabIndex={0}
                  aria-label={t('testBench.detail.open', { title: f.title })}
                  onClick={(e) => opensDetail(e) && setDetail(f.id)}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' '))
                      return;
                    e.preventDefault();
                    setDetail(f.id);
                  }}
                  className="grid cursor-pointer gap-2 rounded-surface border bg-card p-3 transition-colors hover:border-foreground/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <div className="flex items-start gap-2">
                    <p className="min-w-0 flex-1 text-sm [overflow-wrap:anywhere]">{f.title}</p>
                    <StateButtons
                      current={check?.state ?? 'untested'}
                      disabled={setCheck.isPending}
                      onSet={(state) =>
                        state === 'fail'
                          ? onFailRegression(f)
                          : setCheck.mutate({ target: `finding:${f.id}`, state })
                      }
                    />
                  </div>
                  <CheckMeta check={check} headSha={st.headSha} />
                  {followUps.map((c) => (
                    <p
                      key={c.id}
                      className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground"
                    >
                      <CornerDownRight aria-hidden className="size-3.5 shrink-0" />
                      <span className="min-w-0 truncate">
                        {t('testBench.finding.followUp', {
                          title: c.title,
                          status: t(`testBench.status.${c.status}`),
                        })}
                      </span>
                    </p>
                  ))}
                  {check?.state === 'fail' && followUps.length === 0 && (
                    <button
                      type="button"
                      className="justify-self-start text-xs text-muted-foreground underline-offset-2 hover:underline"
                      onClick={() => onFailRegression(f)}
                    >
                      {t('testBench.finding.logFollowUp')}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </FoldSection>
      )}

      {doneFindings.length > 0 && (
        <FoldSection
          id="done"
          title={t('testBench.list.done')}
          count={doneFindings.length}
          defaultOpen={false}
        >
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-2">{doneFindings.map(row)}</ul>
        </FoldSection>
      )}
      {setCheck.error && (
        <p className="text-sm text-destructive">{describeError(setCheck.error)}</p>
      )}
      {shown && (
        <FindingDetailDialog
          key={shown.id}
          f={shown}
          repo={repo}
          branch={branch}
          acText={acText(shown.acKey)}
          parent={shown.parentId ? byId.get(shown.parentId) : undefined}
          followUps={st.findings.filter((c) => c.parentId === shown.id)}
          check={checks.get(`finding:${shown.id}`)}
          headSha={st.headSha}
          onOpenChange={(o) => !o && setDetail(null)}
          onOpenFinding={setDetail}
          onEdit={() => {
            setDetail(null);
            onEditFinding(shown);
          }}
        />
      )}
    </div>
  );
}
