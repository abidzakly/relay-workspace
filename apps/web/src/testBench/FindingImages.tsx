import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Finding } from '@relay/shared';
import { ImagePreview } from '@/cockpit/ImagePreview';
import { findingImageUrl } from '@/lib/testBenchApi';
import { cn } from '@/lib/utils';

/**
 * A finding's images as thumbnails; a click shows one large, with its marks drawn when it has any (read only: marks
 * are edited in the Log finding form).
 */
export function FindingImages({ f, size = 'sm' }: { f: Finding; size?: 'sm' | 'md' }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<string | null>(null);
  const shown = f.images.find((i) => i.id === open) ?? null;
  if (f.images.length === 0) return null;
  return (
    <>
      <ul className="flex flex-wrap gap-1.5" aria-label={t('testBench.finding.images')}>
        {f.images.map((img, n) => (
          <li key={img.id} className="relative">
            <button
              type="button"
              title={img.name}
              aria-label={t('shell.upload.openImage', { name: img.name })}
              onClick={(e) => {
                // Inside a clickable card: the image opens, not the card.
                e.stopPropagation();
                setOpen(img.id);
              }}
              className="block rounded-control focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <img
                src={findingImageUrl(f.id, img.id, !!img.marked)}
                alt={t('testBench.finding.imageAlt', { n: n + 1 })}
                loading="lazy"
                className={cn(
                  'rounded-control border border-hairline object-cover hover:border-foreground',
                  size === 'md' ? 'size-20' : 'size-12',
                )}
              />
            </button>
            {(img.marks?.length ?? 0) > 0 && (
              <span
                className="pointer-events-none absolute right-0.5 bottom-0.5 rounded-full bg-background/90 px-1 text-2xs font-medium tabular-nums shadow-sm"
                title={t('shell.upload.marks', { count: img.marks!.length })}
              >
                {img.marks!.length}
              </span>
            )}
          </li>
        ))}
      </ul>
      <ImagePreview
        open={!!shown}
        onOpenChange={(o) => !o && setOpen(null)}
        src={shown ? findingImageUrl(f.id, shown.id, !!shown.marked) : null}
        name={shown?.name ?? ''}
      />
    </>
  );
}
