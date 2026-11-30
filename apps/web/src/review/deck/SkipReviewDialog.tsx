import { SkipForward } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { mrCreatePath } from '@/lib/mrCreateApi';

/** Same bounds as `skipReviewReason` in `MrCreateRequestSchema`. */
const MIN_REASON = 3;
const MAX_REASON = 500;

/** Location state Create MR reads to start with "Skip review" ticked and the reason filled in. */
export type SkipReviewState = { skipReviewReason: string };

/**
 * "Skip review" from the deck: asks for the reason, then opens Create MR with the skip already filled in. Create MR
 * still sends it as `skipReviewReason`, so the audit log records it the same way as a skip made there.
 */
export function SkipReviewDialog({
  repoId,
  branch,
  variant,
}: {
  repoId: string;
  branch: string;
  /** `icon`: the deck header. `button`: the end of an unfinished deck. */
  variant: 'icon' | 'button';
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const valid = reason.trim().length >= MIN_REASON;

  const submit = () => {
    if (!valid) return;
    const state: SkipReviewState = { skipReviewReason: reason.trim() };
    void navigate(mrCreatePath(repoId, branch), { state });
  };

  return (
    <>
      {variant === 'icon' ? (
        <button
          type="button"
          className="rv-icon-btn shrink-0"
          aria-label={t('deck.skip.button')}
          title={t('deck.skip.title')}
          onClick={() => setOpen(true)}
        >
          <SkipForward className="size-4" />
        </button>
      ) : (
        <Button variant="ghost" onClick={() => setOpen(true)}>
          <SkipForward className="size-4" />
          {t('deck.skip.button')}
        </Button>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('deck.skip.dialogTitle')}</DialogTitle>
            <DialogDescription>{t('deck.skip.description')}</DialogDescription>
          </DialogHeader>
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <Textarea
              autoFocus
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={t('deck.skip.placeholder')}
              aria-label={t('deck.skip.reasonLabel')}
              className="min-h-16"
              maxLength={MAX_REASON}
            />
            {!valid && (
              <p className="text-xs text-muted-foreground">
                {t('deck.skip.minHint', { count: MIN_REASON })}
              </p>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                {t('deck.skip.cancel')}
              </Button>
              <Button type="submit" disabled={!valid}>
                {t('deck.skip.continue')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
