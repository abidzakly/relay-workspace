import { useMemo, useState } from 'react';
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { ChevronDown, ChevronUp, GripVertical } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { PreviewCandidate, PreviewPick } from '@relay/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/Badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { TimeAgo } from '@/components/TimeAgo';
import { describeError } from '@/lib/api';
import { usePreviewCandidates } from '@/lib/buildApi';
import { LoadingBlock, SkeletonRows } from '@/components/loading';
import { cn } from '@/lib/utils';
import { effectiveKeys, isCheckedByDefault, moveKey, picksOf, stepChecked } from './previewOrder';

/** Past this many rows the picker shows a search box. */
const SEARCH_FROM = 15;

/**
 * QA preview: the open MRs and the repo's other branches, in the order they will be merged. A calm zone: it says
 * plainly what is local and what is not. MRs start checked (drafts off), plain branches unchecked. Checked rows are
 * merged top to bottom; drag them or use the arrows to change that. Nothing is pushed, tagged, moved in Notion or
 * uploaded to Drive.
 */
export function PreviewDialog({
  repo,
  repoName,
  dryRun,
  onBuild,
  onClose,
}: {
  repo: string;
  repoName: string;
  dryRun: boolean;
  onBuild: (items: PreviewPick[]) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const candidates = usePreviewCandidates(repo, true);
  const items = useMemo(() => candidates.data?.items ?? [], [candidates.data]);
  const byKey = useMemo(() => new Map(items.map((c) => [c.branch, c] as const)), [items]);
  // Only the user's changes are kept: a row not listed follows its default, the order follows the server's until moved.
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  const [custom, setCustom] = useState<string[] | null>(null);
  const [query, setQuery] = useState('');

  const keys = effectiveKeys(items, custom);
  const isOn = (key: string) => {
    const c = byKey.get(key);
    return c ? (overrides[key] ?? isCheckedByDefault(c)) : false;
  };
  const picks = picksOf(keys, byKey, isOn);
  const position = new Map(picks.map((p, i) => [p.kind === 'mr' ? `!${p.iid}` : p.name, i + 1]));
  const positionOf = (c: PreviewCandidate) =>
    position.get(c.kind === 'mr' && c.iid !== null ? `!${c.iid}` : c.branch) ?? null;

  const q = query.trim().toLowerCase();
  const filtering = q !== '';
  const shown = keys.filter((k) => {
    if (!filtering) return true;
    const c = byKey.get(k);
    return (
      !!c &&
      (c.branch.toLowerCase().includes(q) ||
        c.title.toLowerCase().includes(q) ||
        (c.iid !== null && `!${c.iid}`.includes(q)))
    );
  });

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
    useSensor(KeyboardSensor),
  );
  const onDragEnd = (e: DragEndEvent) => {
    const from = String(e.active.id);
    const to = e.over ? String(e.over.id) : null;
    if (!to || to === from) return;
    setCustom(moveKey(keys, from, keys.indexOf(to)));
  };
  const step = (key: string, dir: -1 | 1) => setCustom(stepChecked(keys, key, dir, isOn));

  const source = candidates.data?.branchesSource;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('builds.preview.title', { repo: repoName })}</DialogTitle>
          <DialogDescription>
            {t('builds.preview.description', {
              base: candidates.data?.baseBranch ?? t('builds.preview.baseFallback'),
            })}
          </DialogDescription>
        </DialogHeader>
        {candidates.isPending && (
          <LoadingBlock label={t('shell.loaders.previews')} skeleton={<SkeletonRows count={3} />} />
        )}
        {candidates.isError && (
          <Alert variant="destructive">
            <AlertTitle>{t('builds.preview.loadError')}</AlertTitle>
            <AlertDescription>{describeError(candidates.error)}</AlertDescription>
          </Alert>
        )}
        {source === 'clone' && (
          <p className="text-sm text-muted-foreground">{t('builds.preview.staleClone')}</p>
        )}
        {source === 'none' && (
          <p className="text-sm text-muted-foreground">{t('builds.preview.noBranches')}</p>
        )}
        {candidates.isSuccess && items.length === 0 && (
          <p className="text-sm text-muted-foreground">{t('builds.preview.empty')}</p>
        )}
        {items.length > 0 && (
          <div className="grid gap-2">
            {items.length > SEARCH_FROM && (
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('builds.preview.search')}
                aria-label={t('builds.preview.search')}
              />
            )}
            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>
                {filtering ? t('builds.preview.searchHint') : t('builds.preview.orderHint')}
              </span>
              {custom && (
                <Button
                  size="sm"
                  variant="link"
                  className="h-auto p-0 text-xs"
                  onClick={() => setCustom(null)}
                >
                  {t('builds.preview.resetOrder')}
                </Button>
              )}
            </div>
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
              <ol className="grid max-h-96 gap-1 overflow-y-auto text-sm">
                {shown.map((key) => {
                  const c = byKey.get(key);
                  if (!c) return null;
                  const on = isOn(key);
                  return (
                    <PreviewRow
                      key={key}
                      candidate={c}
                      checked={on}
                      position={on ? positionOf(c) : null}
                      canMove={on && !filtering}
                      isFirst={on && positionOf(c) === 1}
                      isLast={on && positionOf(c) === picks.length}
                      onToggle={(checked) => setOverrides({ ...overrides, [key]: checked })}
                      onStep={(dir) => step(key, dir)}
                    />
                  );
                })}
              </ol>
            </DndContext>
          </div>
        )}
        {dryRun && <p className="text-sm text-muted-foreground">{t('builds.preview.dryRun')}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('builds.preview.cancel')}
          </Button>
          <Button disabled={picks.length === 0} onClick={() => onBuild(picks)}>
            {t('builds.preview.build', { count: picks.length })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PreviewRow({
  candidate: c,
  checked,
  position,
  canMove,
  isFirst,
  isLast,
  onToggle,
  onStep,
}: {
  candidate: PreviewCandidate;
  checked: boolean;
  position: number | null;
  canMove: boolean;
  isFirst: boolean;
  isLast: boolean;
  onToggle: (checked: boolean) => void;
  onStep: (dir: -1 | 1) => void;
}) {
  const { t } = useTranslation();
  const name = c.iid !== null ? `!${c.iid}` : c.branch;
  const drag = useDraggable({
    id: c.branch,
    disabled: !canMove,
    attributes: { roleDescription: t('builds.preview.dragRole') },
  });
  const drop = useDroppable({ id: c.branch, disabled: !canMove });
  const setRef = (node: HTMLLIElement | null) => {
    drag.setNodeRef(node);
    drop.setNodeRef(node);
  };
  const style = drag.transform
    ? { transform: `translate3d(0, ${drag.transform.y}px, 0)`, zIndex: 10 }
    : undefined;

  return (
    <li
      ref={setRef}
      style={style}
      className={cn(
        'flex items-start gap-2 rounded-md px-1 py-1',
        drag.isDragging && 'bg-muted shadow-sm',
        drop.isOver && !drag.isDragging && 'ring-1 ring-primary/50',
      )}
    >
      <button
        type="button"
        className={cn(
          'mt-0.5 cursor-grab touch-none text-muted-foreground',
          !canMove && 'invisible',
        )}
        aria-label={t('builds.preview.drag', { name })}
        {...drag.attributes}
        {...drag.listeners}
      >
        <GripVertical className="size-4" aria-hidden />
      </button>
      <label className="flex min-w-0 flex-1 items-start gap-2">
        <input
          type="checkbox"
          className="mt-1 accent-primary"
          checked={checked}
          onChange={(e) => onToggle(e.target.checked)}
        />
        <span className="min-w-0 flex-1">
          <span className="font-mono text-xs text-muted-foreground">
            {position !== null ? `${position}. ` : ''}
            {c.iid !== null ? `!${c.iid}` : ''}
          </span>{' '}
          {c.iid !== null ? (
            <span className="[overflow-wrap:anywhere]">{c.title}</span>
          ) : (
            <span className="font-mono text-xs [overflow-wrap:anywhere]">{c.branch}</span>
          )}
          <span className="block font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]">
            {c.iid !== null && c.branch}
            {c.parentBranch && ` (${t('builds.preview.onTopOf', { parent: c.parentBranch })})`}
            {c.iid === null && c.committedAt !== null && (
              <>
                {t('builds.preview.lastCommit')} <TimeAgo at={c.committedAt} />
              </>
            )}
          </span>
        </span>
        {c.kind === 'branch' && <Badge variant="outline">{t('builds.preview.branch')}</Badge>}
        {c.draft && <Badge variant="secondary">{t('builds.preview.draft')}</Badge>}
        {c.hasConflicts && <Badge variant="warning">{t('builds.preview.conflicts')}</Badge>}
      </label>
      <span className={cn('flex flex-col', !canMove && 'invisible')}>
        <button
          type="button"
          className="text-muted-foreground hover:text-foreground disabled:opacity-30"
          disabled={!canMove || isFirst}
          aria-label={t('builds.preview.moveUp', { name })}
          onClick={() => onStep(-1)}
        >
          <ChevronUp className="size-4" aria-hidden />
        </button>
        <button
          type="button"
          className="text-muted-foreground hover:text-foreground disabled:opacity-30"
          disabled={!canMove || isLast}
          aria-label={t('builds.preview.moveDown', { name })}
          onClick={() => onStep(1)}
        >
          <ChevronDown className="size-4" aria-hidden />
        </button>
      </span>
    </li>
  );
}
