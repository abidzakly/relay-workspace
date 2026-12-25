import { AlertTriangle, ArrowDown, ArrowUp, ExternalLink, Link2, X } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  suggestLaneVersion,
  pickBranchName,
  type PickPrediction,
  type PickRun,
  type PickStepState,
  type PromoteCandidate,
  type PromoteChain,
} from '@relay/shared';
import { TimeAgo } from '@/components/TimeAgo';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useNow } from '@/lib/useNow';
import { cn } from '@/lib/utils';
import { StatusMark } from '@/pipelines/look';

const matches = (c: PromoteCandidate, q: string): boolean => {
  const s = q.trim().toLowerCase();
  if (!s) return true;
  return [c.label, c.title, c.author ?? '', c.sourceBranch].some((x) =>
    x.toLowerCase().includes(s),
  );
};

interface Cable {
  key: string;
  d: string;
  end: { x: number; y: number };
  kink: string | null;
  risky: boolean;
  ghost: boolean;
  hotKey: number;
  step: PickStepState | null;
}

/** A cable's sag: out of the jack, across the field, into the socket. */
function cablePath(x1: number, y1: number, x2: number, y2: number): string {
  const dx = Math.max(36, Math.abs(x2 - x1) * 0.55);
  const sag = Math.min(42, Math.abs(y2 - y1) * 0.18 + 10);
  return `M ${x1} ${y1} C ${x1 + dx} ${y1 + sag}, ${x2 - dx} ${y2 + sag}, ${x2} ${y2}`;
}

/** A small zigzag at the cable's middle: the mark of a pick that may not apply cleanly. */
function kinkAt(x1: number, y1: number, x2: number, y2: number): string {
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2 + Math.min(42, Math.abs(y2 - y1) * 0.18 + 10) * 0.75;
  return `${mx - 9},${my} ${mx - 4.5},${my - 6} ${mx},${my + 6} ${mx + 4.5},${my - 6} ${mx + 9},${my}`;
}

/** Status mark for a run step, in the same vocabulary as Pipelines. */
const STEP_STATUS: Record<PickStepState, string> = {
  pending: 'created',
  running: 'running',
  done: 'success',
  conflict: 'failed',
  skipped: 'skipped',
  empty: 'skipped',
  failed: 'failed',
};

/**
 * The patch bay. Merged MRs on the merge branch are jacks on the left; the new pick branch is a strip of numbered
 * sockets on the right, its version bump plugged in at the bottom. Pressing a jack draws a cable to the next socket;
 * the socket order is the pick order. A cable that may not apply cleanly kinks red and names the file; an earlier MR it
 * may need shows as a dashed ghost cable. While a run works, the bay becomes its picture: the cable being picked crawls,
 * a picked one settles to ink, a conflict snaps red.
 */
export function PickBay({
  chain,
  picks,
  onChange,
  predictions,
  predicting,
  run,
  initialAll = false,
}: {
  chain: PromoteChain;
  picks: readonly number[];
  onChange: (next: number[]) => void;
  predictions: ReadonlyMap<number, PickPrediction>;
  predicting: boolean;
  run: PickRun | null;
  /** Start with the MRs already on target shown (`?all=1`). */
  initialAll?: boolean;
}) {
  const { t } = useTranslation();
  const now = useNow();
  const source = chain.source.name;
  const target = chain.target?.name ?? '';
  const [q, setQ] = useState('');
  const [all, setAll] = useState(initialAll);
  const [hot, setHot] = useState<number | null>(null);
  const locked = run !== null;

  const byIid = useMemo(() => new Map(chain.candidates.map((c) => [c.iid, c])), [chain.candidates]);
  const stepOf = useMemo(
    () => new Map((run?.steps ?? []).filter((s) => s.iid !== null).map((s) => [s.iid!, s])),
    [run],
  );
  const order = locked ? run.steps.filter((s) => s.kind === 'pick').map((s) => s.iid!) : picks;
  const patched = new Set(order);
  const jacks = chain.candidates.filter(
    (c) => patched.has(c.iid) || ((all || c.onTarget === null) && matches(c, q)),
  );

  const toggle = (c: PromoteCandidate) => {
    if (locked || c.onTarget !== null) return;
    onChange(patched.has(c.iid) ? picks.filter((i) => i !== c.iid) : [...picks, c.iid]);
  };
  const move = (iid: number, by: -1 | 1) => {
    const i = picks.indexOf(iid);
    const j = i + by;
    if (i < 0 || j < 0 || j >= picks.length) return;
    const next = [...picks];
    [next[i], next[j]] = [next[j]!, next[i]!];
    onChange(next);
  };

  // ── cables: measured from the ports' centres, re-measured on every layout change.
  const bay = useRef<HTMLDivElement>(null);
  const jackPorts = useRef(new Map<number, HTMLElement>());
  const socketPorts = useRef(new Map<number, HTMLElement>());
  const [cables, setCables] = useState<Cable[]>([]);
  const seen = useRef(new Set<string>());

  const measure = useCallback(() => {
    const box = bay.current?.getBoundingClientRect();
    if (!box) return;
    const centre = (el: HTMLElement | undefined) => {
      const r = el?.getBoundingClientRect();
      if (!r || r.width === 0) return null;
      return { x: r.left + r.width / 2 - box.left, y: r.top + r.height / 2 - box.top };
    };
    const out: Cable[] = [];
    for (const iid of order) {
      const a = centre(jackPorts.current.get(iid));
      const b = centre(socketPorts.current.get(iid));
      if (!a || !b) continue;
      const p = predictions.get(iid);
      const risky = !locked && (p?.overlap.length ?? 0) > 0;
      out.push({
        key: `c${iid}`,
        d: cablePath(a.x, a.y, b.x, b.y),
        end: b,
        kink: risky ? kinkAt(a.x, a.y, b.x, b.y) : null,
        risky,
        ghost: false,
        hotKey: iid,
        step: stepOf.get(iid)?.state ?? null,
      });
      if (locked) continue;
      for (const need of p?.needs ?? []) {
        if (patched.has(need.iid)) continue;
        const g = centre(jackPorts.current.get(need.iid));
        if (g) {
          out.push({
            key: `g${need.iid}-${iid}`,
            d: cablePath(g.x, g.y, b.x, b.y),
            end: b,
            kink: null,
            risky: false,
            ghost: true,
            hotKey: iid,
            step: null,
          });
        }
      }
    }
    setCables(out);
  }, [order.join(','), predictions, stepOf, locked, jacks.length]);

  useLayoutEffect(() => {
    measure();
  }, [measure]);
  useEffect(() => {
    const el = bay.current;
    if (!el) return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure]);
  // Only a cable that just appeared draws itself in; the rest re-route quietly.
  useEffect(() => {
    for (const c of cables) seen.current.add(c.key);
  }, [cables]);

  const versionFrom = run?.versionFrom ?? chain.target?.version ?? null;
  const versionTo =
    run?.versionTo ??
    (versionFrom && chain.config.bump === 'patch'
      ? suggestLaneVersion({ target: versionFrom, source: chain.source.version, lane: chain.lane })
      : null);
  const branch = run?.branch ?? pickBranchName(chain.config.pickBranchPrefix, new Date(now));
  const bumpStep = run?.steps.find((s) => s.kind === 'bump') ?? null;

  return (
    <section className="grid gap-4" aria-label={t('promote.bay.label')}>
      <div ref={bay} className="pb-bay">
        <svg className="pb-cables" aria-hidden>
          {cables.map((c) => (
            <g
              key={c.key}
              data-new={!seen.current.has(c.key)}
              data-risky={c.risky}
              data-ghost={c.ghost}
              data-hot={hot === c.hotKey}
              data-step={c.step ?? undefined}
            >
              {!c.ghost && <path className="pb-cable-shadow" d={c.d} />}
              <path className="pb-cable" d={c.d} pathLength={c.ghost ? undefined : 1} />
              {c.kink && <polyline className="pb-kink" points={c.kink} />}
              {!c.ghost && (
                <rect
                  className="pb-plug-head"
                  x={c.end.x - 15}
                  y={c.end.y - 3.5}
                  width={9}
                  height={7}
                  rx={1.5}
                />
              )}
            </g>
          ))}
        </svg>

        {/* Jacks */}
        <div className="pb-col">
          <div className="pb-col-head">
            <h3 className="text-base">{t('promote.bay.jacks', { source, target })}</h3>
            {chain.truncated && (
              <p className="text-xs text-muted-foreground">{t('promote.chain.truncated')}</p>
            )}
            {!locked && (
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  className="h-8 max-w-64 text-xs"
                  value={q}
                  placeholder={t('promote.list.search')}
                  aria-label={t('promote.list.search')}
                  onChange={(e) => setQ(e.target.value)}
                />
                <Button size="sm" variant="ghost" className="h-8" onClick={() => setAll((a) => !a)}>
                  {all
                    ? t('promote.list.hideDone', { target })
                    : t('promote.list.showAll', { target })}
                </Button>
              </div>
            )}
          </div>
          {jacks.length === 0 && (
            <p className="text-sm text-muted-foreground">{t('promote.list.empty')}</p>
          )}
          <ul className="pb-jacks">
            {jacks.map((c) => {
              const on = patched.has(c.iid);
              const done = c.onTarget !== null;
              return (
                <li
                  key={c.iid}
                  onMouseEnter={() => setHot(c.iid)}
                  onMouseLeave={() => setHot(null)}
                >
                  <button
                    type="button"
                    className="pb-jack"
                    data-patched={on}
                    data-on-target={done}
                    aria-pressed={on}
                    disabled={done || (locked && !on)}
                    aria-label={
                      done
                        ? `${c.label}: ${t(`promote.onTarget.${c.onTarget!}`, { target })}`
                        : on
                          ? t('promote.bay.unpatch', { label: c.label })
                          : t('promote.bay.patch', { label: c.label })
                    }
                    onClick={() => toggle(c)}
                    onFocus={() => setHot(c.iid)}
                    onBlur={() => setHot(null)}
                  >
                    <span className="grid min-w-0 gap-0.5">
                      <span className="flex min-w-0 items-baseline gap-2">
                        <span className="pb-label shrink-0">{c.label}</span>
                        <span className="truncate text-sm">{c.title}</span>
                      </span>
                      <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                        {done && (
                          <>
                            <StatusMark status="success" className="scale-75" />
                            <span className="shrink-0 text-foreground">
                              {t(`promote.onTarget.${c.onTarget!}`, { target })}
                            </span>
                            <span aria-hidden>·</span>
                          </>
                        )}
                        <span className="truncate">
                          !{c.iid}
                          {c.author ? ` · ${c.author}` : ''} ·{' '}
                          <TimeAgo at={c.mergedAt ? Date.parse(c.mergedAt) : null} />
                        </span>
                      </span>
                    </span>
                    <span
                      className="pb-port"
                      ref={(el) => {
                        if (el) jackPorts.current.set(c.iid, el);
                        else jackPorts.current.delete(c.iid);
                      }}
                    />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="pb-field" aria-hidden />

        {/* Sockets */}
        <div className="pb-col">
          <div className="pb-col-head">
            <h3 className="pb-label text-base text-foreground">
              <span className="sr-only">{t('promote.bay.sockets')}: </span>
              {branch}
            </h3>
            <p className="text-xs text-muted-foreground">
              {t('promote.bay.from', {
                target: run?.mode === 'release' ? run.source : target,
                version: versionFrom ? `v${versionFrom}` : '',
              })}
            </p>
          </div>
          <ol className="pb-sockets">
            {order.length === 0 && !locked && (
              <li className="rounded-control border border-dashed border-hairline px-4 py-6 text-sm text-muted-foreground">
                {t('promote.bay.empty')}
              </li>
            )}
            {order.map((iid, i) => {
              const c = byIid.get(iid);
              const step = stepOf.get(iid) ?? null;
              const p = predictions.get(iid);
              const label = c?.label ?? step?.label ?? `!${iid}`;
              return (
                <li
                  key={iid}
                  className="pb-socket"
                  data-patched
                  data-step={step?.state}
                  onMouseEnter={() => setHot(iid)}
                  onMouseLeave={() => setHot(null)}
                >
                  <span
                    className="pb-port"
                    ref={(el) => {
                      if (el) socketPorts.current.set(iid, el);
                      else socketPorts.current.delete(iid);
                    }}
                  />
                  <span className="pb-num">{String(i + 1).padStart(2, '0')}</span>
                  <span className="grid min-w-0 gap-0.5">
                    <span className="flex min-w-0 items-baseline gap-2">
                      <span className="pb-label shrink-0">{label}</span>
                      <span className="truncate text-sm">{c?.title ?? step?.title}</span>
                    </span>
                    {step && (
                      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <StatusMark status={STEP_STATUS[step.state]} className="scale-75" />
                        {t(`promote.run.step.${step.state}`)}
                        {step.state === 'conflict' && ` · ${step.conflicts.length}`}
                      </span>
                    )}
                    {!step && p && p.overlap.length > 0 && (
                      <span className="pb-warn">
                        <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
                        {t('promote.bay.overlap', {
                          count: p.overlap.length,
                          files: p.overlap.map((f) => f.split('/').pop()).join(', '),
                        })}
                      </span>
                    )}
                    {!step &&
                      p?.needs
                        .filter((n) => !patched.has(n.iid))
                        .map((n) => (
                          <button
                            key={n.iid}
                            type="button"
                            className="pb-need w-fit"
                            title={n.files.join('\n')}
                            aria-label={t('promote.bay.addNeeded', { label: n.label })}
                            onClick={() =>
                              onChange([...picks.slice(0, i), n.iid, ...picks.slice(i)])
                            }
                          >
                            <Link2 className="size-3.5" aria-hidden />
                            {t('promote.bay.needs', { label: n.label })}
                          </button>
                        ))}
                  </span>
                  <span className="flex items-center">
                    {!locked && (
                      <>
                        <button
                          type="button"
                          className="pb-icon"
                          disabled={i === 0}
                          aria-label={t('promote.bay.up', { label })}
                          onClick={() => move(iid, -1)}
                        >
                          <ArrowUp className="size-3.5" />
                        </button>
                        <button
                          type="button"
                          className="pb-icon"
                          disabled={i === order.length - 1}
                          aria-label={t('promote.bay.down', { label })}
                          onClick={() => move(iid, 1)}
                        >
                          <ArrowDown className="size-3.5" />
                        </button>
                        <button
                          type="button"
                          className="pb-icon"
                          aria-label={t('promote.bay.unpatch', { label })}
                          onClick={() => onChange(picks.filter((x) => x !== iid))}
                        >
                          <X className="size-3.5" />
                        </button>
                      </>
                    )}
                    {locked && c?.webUrl && (
                      <a
                        className="pb-icon"
                        href={c.webUrl}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`!${iid}`}
                      >
                        <ExternalLink className="size-3.5" />
                      </a>
                    )}
                  </span>
                </li>
              );
            })}
            {(chain.config.versionFile || bumpStep) && (
              <li className="pb-socket pb-plug" data-patched data-step={bumpStep?.state}>
                <span className="pb-port" />
                <span className="pb-num">+</span>
                <span className="grid min-w-0 gap-0.5">
                  <span className="pb-label">
                    {t('promote.bay.bump', { file: chain.config.versionFile ?? 'version' })}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {versionFrom && versionTo
                      ? t('promote.bay.bumpTo', { from: versionFrom, to: versionTo })
                      : t('promote.bay.noBump')}
                  </span>
                </span>
                <span />
              </li>
            )}
          </ol>
          {!locked && predicting && order.length > 0 && (
            <p className={cn('text-xs text-muted-foreground')}>{t('promote.bay.predicting')}</p>
          )}
        </div>
      </div>
    </section>
  );
}
