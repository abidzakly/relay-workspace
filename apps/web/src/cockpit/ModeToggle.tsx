import { ListChecks, MessageCircle, MessagesSquare, Zap } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ComposerMode } from '@/lib/chatApi';
import { formatCombo, useBinding } from '@/lib/keybindings';
import { cn } from '@/lib/utils';

/**
 * Chat (reads and answers, changes nothing), Allow everything (edits and runs commands right away), Plan first (a plan
 * to approve before anything changes) or Grill me (an interview on the open decisions, then a plan to approve).
 */
export const COMPOSER_MODES = [
  'ask',
  'acceptEdits',
  'plan',
  'grill',
] as const satisfies readonly ComposerMode[];

/** The four modes with their icon, name and one-line hint, in the toggle's order. */
export function useModeOptions() {
  const { t } = useTranslation();
  return [
    {
      value: 'ask' as const,
      icon: MessageCircle,
      label: t('cockpit.conversation.mode.chat'),
      hint: t('cockpit.conversation.mode.chatHint'),
    },
    {
      value: 'acceptEdits' as const,
      icon: Zap,
      label: t('cockpit.conversation.mode.acceptEdits'),
      hint: t('cockpit.conversation.mode.acceptEditsHint'),
    },
    {
      value: 'plan' as const,
      icon: ListChecks,
      label: t('cockpit.conversation.mode.plan'),
      hint: t('cockpit.conversation.mode.planHint'),
    },
    {
      value: 'grill' as const,
      icon: MessagesSquare,
      label: t('cockpit.conversation.mode.grill'),
      hint: t('cockpit.conversation.mode.grillHint'),
    },
  ];
}

export function ModeToggle({
  mode,
  onChange,
  compact = false,
}: {
  mode: ComposerMode;
  onChange: (m: ComposerMode) => void;
  /** Icons only, wherever it sits (the AI bubble's status row); the names stay for screen readers and the tooltip. */
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const options = useModeOptions();
  const keys = formatCombo(useBinding('cycleComposerMode'));
  return (
    <div
      role="radiogroup"
      aria-label={t('cockpit.conversation.mode.label')}
      className="flex items-center gap-0.5 rounded-xl border p-0.5"
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={mode === o.value}
          title={t('cockpit.conversation.mode.optionTitle', { name: o.label, hint: o.hint, keys })}
          onClick={() => onChange(o.value)}
          className={cn(
            'flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs whitespace-nowrap @max-lg/composer:px-2 transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            mode === o.value
              ? 'bg-accent text-foreground'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {/* Remounted when it turns on, so a switch by key or slash word flashes here too. */}
          <o.icon
            key={mode === o.value ? 'on' : 'off'}
            className={cn('size-3.5', mode === o.value && 'ck-mode-flash')}
            aria-hidden
          />
          {/* In a narrow composer (the AI bubble) only the icon shows; the name stays for screen readers. */}
          <span className={compact ? 'sr-only' : '@max-lg/composer:sr-only'}>{o.label}</span>
        </button>
      ))}
    </div>
  );
}
