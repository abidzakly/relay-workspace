import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ApiProvider, ApiProviderInfo } from '@relay/shared';
import { get, put } from './api';
import { cockpitKeys } from './cockpitApi';
import { i18n } from '@/i18n';
import { onDone } from './actionToasts';

const providersKey = [...cockpitKeys.ai, 'providers'] as const;

/** Which model API keys are set (Settings > AI). The keys themselves never reach the browser. */
export function useApiProviders() {
  return useQuery({
    queryKey: providersKey,
    queryFn: () => get<ApiProviderInfo[]>('/api/ai/providers'),
    staleTime: 60_000,
  });
}

/** Saves (string) or removes (null) a provider's key, then refreshes the engine list. */
export function useSetApiKey() {
  const qc = useQueryClient();
  return useMutation({
    meta: {
      successToast: onDone<unknown, { key: string | null }>((_r, v) =>
        i18n.t(v.key === null ? 'toast.actions.keyRemoved' : 'toast.actions.keySaved'),
      ),
    },
    mutationFn: (a: { provider: ApiProvider; key: string | null }) =>
      put<{ ok: true }>(`/api/ai/providers/${a.provider}/key`, { key: a.key }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: cockpitKeys.ai }),
  });
}
