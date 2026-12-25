import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AccountHue,
  AccountIdentity,
  AccountLoginState,
  AccountUsageResponse,
  AgentAccount,
  AgentAccountPolicy,
  AgentAccountsView,
  AgentKind,
  AutoSwitch,
  CockpitSession,
} from '@relay/shared';
import { del, get, patch, post, put } from './api';

/** Agent accounts (passes): several logins per agent, the baton, limits. SSE `ai.accounts.changed` refreshes. */

export const accountKeys = {
  root: ['ai', 'accounts'] as const,
  list: ['ai', 'accounts', 'list'] as const,
  usage: ['ai', 'accounts', 'usage'] as const,
};

const e = encodeURIComponent;

export function useAgentAccounts() {
  return useQuery({
    queryKey: accountKeys.list,
    queryFn: () => get<AgentAccountsView>('/api/ai/accounts'),
    staleTime: 30_000,
  });
}

/** Plan usage and rests per account; polled every minute while something shows it. */
export function useAccountUsage(enabled = true) {
  return useQuery({
    queryKey: accountKeys.usage,
    queryFn: () => get<AccountUsageResponse>('/api/ai/accounts/usage'),
    staleTime: 45_000,
    refetchInterval: 60_000,
    enabled,
  });
}

function useAccountsMutation<TVars, TOut>(fn: (v: TVars) => Promise<TOut>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => qc.invalidateQueries({ queryKey: accountKeys.root }),
  });
}

export const useRefreshAccountUsage = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => get<AccountUsageResponse>('/api/ai/accounts/usage?refresh=1'),
    onSuccess: (data) => qc.setQueryData(accountKeys.usage, data),
  });
};

export const useAddAccount = () =>
  useAccountsMutation(
    (v: {
      kind: AgentKind;
      label: string;
      hue: AccountHue;
      method: 'login' | 'apiKey';
      key?: string;
    }) => post<AgentAccount>('/api/ai/accounts', v),
  );

export const usePatchAccount = () =>
  useAccountsMutation((v: { id: string; label?: string; hue?: AccountHue; disabled?: boolean }) => {
    const { id, ...body } = v;
    return patch<AgentAccount>(`/api/ai/accounts/${e(id)}`, body);
  });

export const useRemoveAccount = () =>
  useAccountsMutation((id: string) => del<{ ok: true }>(`/api/ai/accounts/${e(id)}`));

export const useSetAccountKey = () =>
  useAccountsMutation((v: { id: string; key: string | null }) =>
    put<{ ok: true }>(`/api/ai/accounts/${e(v.id)}/key`, { key: v.key }),
  );

export const useActivateAccount = () =>
  useAccountsMutation((id: string) =>
    post<AgentAccountsView>(`/api/ai/accounts/${e(id)}/activate`),
  );

export const useClearLimit = () =>
  useAccountsMutation((id: string) => post<{ ok: true }>(`/api/ai/accounts/${e(id)}/clear-limit`));

export const useRefreshIdentity = () =>
  useAccountsMutation((id: string) => post<AccountIdentity>(`/api/ai/accounts/${e(id)}/identity`));

export const useReorderAccounts = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { kind: AgentKind; ids: string[] }) =>
      post<AgentAccountsView>('/api/ai/accounts/reorder', v),
    onSuccess: (data) => qc.setQueryData(accountKeys.list, data),
  });
};

export const useSetPolicy = () =>
  useAccountsMutation(
    (v: { kind: AgentKind; autoSwitch?: AutoSwitch; returnToFirst?: boolean }) => {
      const { kind, ...body } = v;
      return patch<AgentAccountPolicy>(`/api/ai/accounts/policy/${e(kind)}`, body);
    },
  );

export const loginApi = {
  start: (id: string) => post<AccountLoginState>(`/api/ai/accounts/${e(id)}/login`),
  state: (id: string, loginId: string) =>
    get<AccountLoginState>(`/api/ai/accounts/${e(id)}/login/${e(loginId)}`),
  input: (id: string, loginId: string, text: string) =>
    post<AccountLoginState>(`/api/ai/accounts/${e(id)}/login/${e(loginId)}/input`, { text }),
  cancel: (id: string, loginId: string) =>
    del<{ ok: true }>(`/api/ai/accounts/${e(id)}/login/${e(loginId)}`),
};

/** Moves an agent session to another account or agent (the session's own agent switch). */
export function useSwitchSession() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: {
      sessionId: string;
      kind: AgentKind;
      accountId?: string | undefined;
      when?: 'now' | 'after_turn';
    }) =>
      post<CockpitSession>(`/api/cockpit/sessions/${e(v.sessionId)}/switch`, {
        kind: v.kind,
        ...(v.accountId ? { accountId: v.accountId } : {}),
        when: v.when ?? 'after_turn',
      }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['cockpit', 'sessions'] });
      void qc.invalidateQueries({ queryKey: accountKeys.root });
    },
  });
}
