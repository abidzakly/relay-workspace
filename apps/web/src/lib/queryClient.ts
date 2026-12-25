import { MutationCache, QueryClient } from '@tanstack/react-query';
import { toast } from '@/components/toast';
import { i18n } from '@/i18n';
import { ApiError } from './api';

/** What a mutation's success function returns: the text (a success toast), or a toast of its own type and id. */
export type ToastSay =
  | string
  | {
      type?: 'success' | 'error' | 'warning' | 'info';
      title: string;
      description?: string;
      /** Shares a toast with later news on the same thing (`job:<id>`). */
      id?: string;
    };

/**
 * What a mutation may say when it is done, by itself (`meta: { successToast }`): an i18n key (`'toast.saved'`), or a
 * function of the answer and the variables (see `lib/actionToasts.ts`) that returns what to say, or `null` to stay
 * quiet (a dry run). A mutation without it says nothing on success: many already show their result in place.
 */
export type SuccessToast = string | ((data: unknown, variables: unknown) => ToastSay | null);

interface RelayMutationMeta extends Record<string, unknown> {
  /** Shows its own error where it happened: no global error toast. */
  silentError?: boolean;
  successToast?: SuccessToast;
}

declare module '@tanstack/react-query' {
  interface Register {
    mutationMeta: RelayMutationMeta;
  }
}

/** Server data lives here; `lib/sse.ts` invalidates it from `GET /api/events`. */
export const queryClient = new QueryClient({
  // A mutation that failed with no error handler of its own still says so, as an error toast. One with `onError`
  // (or `meta: { silentError: true }`) shows its error where it happened instead. One with `meta.successToast` says
  // so when it worked.
  mutationCache: new MutationCache({
    onError: (error, _vars, _ctx, mutation) => {
      if (mutation.options.onError || mutation.meta?.silentError) return;
      toast.error(i18n.t('toast.mutationError'), {
        description: error.message || undefined,
        dedupeKey: `mutation-error\n${error instanceof ApiError ? error.code : ''}\n${error.message}`,
      });
    },
    onSuccess: (data, variables, _ctx, mutation) => {
      const say = mutation.meta?.successToast;
      if (!say) return;
      const out =
        typeof say === 'function' ? say(data, variables) : (i18n.t as (k: string) => string)(say);
      if (!out) return;
      if (typeof out === 'string') {
        toast.success(out);
        return;
      }
      const { type = 'success', title, description, id } = out;
      toast[type](title, { description, ...(id ? { id } : {}) });
    },
  }),
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      refetchOnWindowFocus: false,
      retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 2,
    },
    mutations: { retry: false },
  },
});
