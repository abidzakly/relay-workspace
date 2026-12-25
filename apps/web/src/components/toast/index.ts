import { i18n } from '@/i18n';
import { toast } from './store';

/** `toast.success('Saved')` from anywhere. The `Toaster` (mounted in the shell) draws them. */
export { toast, type ToastAction, type ToastInput, type ToastType } from './store';

/** "Copied to clipboard", the same everywhere (repeats count up instead of piling). */
export const toastCopied = () => toast.success(i18n.t('toast.copied'));
