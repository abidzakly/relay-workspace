import { Languages } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { LANGS } from '@/i18n';
import { useSetLang } from '@/i18n/useSetLang';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/store/ui';

/**
 * Switches the whole app between English and Bahasa Indonesia in one click, from the sidebar or the scene toolbar.
 * Same effect as Settings → Appearance: the AI language follows.
 */
export function LangToggle({ className, compact }: { className?: string; compact?: boolean }) {
  const lang = useUiStore((s) => s.lang);
  const setLang = useSetLang();
  const { t } = useTranslation();
  const idx = LANGS.findIndex((l) => l.id === lang);
  const next = LANGS[(idx + 1) % LANGS.length] ?? LANGS[0]!;
  return (
    <button
      type="button"
      title={t('shell.lang.switchTo', { name: next.label })}
      aria-label={t('shell.lang.switchTo', { name: next.label })}
      onClick={() => setLang(next.id)}
      className={cn(
        'tactile inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 type-micro text-foreground uppercase outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring',
        className,
      )}
    >
      <Languages aria-hidden className="size-3.5 shrink-0" />
      <span className={compact ? 'sr-only' : undefined}>{lang}</span>
    </button>
  );
}
