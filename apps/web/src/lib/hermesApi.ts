import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { HermesLoginState, HermesOp } from '@relay/shared';
import { get, post } from './api';
import { cockpitKeys } from './cockpitApi';

const hermesOp = <T>(op: HermesOp) => post<T>('/api/ai/hermes', op);

/** Providers Hermes can take an API key for (its models.dev list). */
export function useHermesKeyProviders(enabled: boolean) {
  return useQuery({
    queryKey: [...cockpitKeys.ai, 'hermes', 'key-providers'] as const,
    queryFn: () => hermesOp<{ id: string; name: string }[]>({ op: 'keyProviders' }),
    enabled,
    staleTime: 60 * 60_000,
  });
}

/** Re-reads the Mac's logins and models, after a change made through Relay. */
export function useRefreshAiModels() {
  const qc = useQueryClient();
  return async () => {
    await get('/api/ai/models?refresh=1').catch(() => undefined);
    await get('/api/ai/engines?refresh=1').catch(() => undefined);
    await qc.invalidateQueries({ queryKey: cockpitKeys.ai });
  };
}

/** Adds an API key to Hermes or logs a provider out; refreshes the model list after. */
export function useHermesAction() {
  const refresh = useRefreshAiModels();
  return useMutation({
    mutationFn: (op: Extract<HermesOp, { op: 'addKey' | 'logout' | 'cancelLogin' }>) =>
      hermesOp<{ ok: true }>(op),
    onSuccess: () => void refresh(),
  });
}

/** Starts an OAuth (device code) login; poll it with `useHermesLogin`. */
export function useStartHermesLogin() {
  return useMutation({
    mutationFn: (provider: string) => hermesOp<HermesLoginState>({ op: 'startLogin', provider }),
  });
}

/** A login in progress, polled every second and a half until Hermes ends it. */
export function useHermesLogin(id: string | null) {
  return useQuery({
    queryKey: [...cockpitKeys.ai, 'hermes', 'login', id] as const,
    queryFn: () => hermesOp<HermesLoginState>({ op: 'loginState', id: id! }),
    enabled: id !== null,
    refetchInterval: (q) => (q.state.data?.done ? false : 1_500),
  });
}
