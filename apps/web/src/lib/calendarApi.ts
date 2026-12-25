import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type {
  FindTimeRequest,
  FindTimeResult,
  MeetingTranscript,
  LocalMeeting,
  LocalMeetingCreate,
  LocalMeetingInput,
  CalendarAccountsView,
  CalendarAccountConnect,
  CalendarAccountUpdate,
  CalendarListResult,
  CalendarFeed,
  CalendarFeedCreate,
  CalendarFeedUpdate,
  CalendarConfigUpdate,
  CalendarStatus,
  MeetingList,
  MeetingPresenceBody,
  MeetingPriorityBody,
  MeetLinkCreate,
  MeetLinkCreated,
  MeetLinksView,
  AccountMeetingEdit,
  AiGeneratedBy,
  MeetingCreateResult,
  PeopleResult,
  MeetingAgendaRequest,
  MeetingMessageRequest,
  MeetingBrief,
  MeetingBriefRequest,
  MeetingFollowup,
  MeetingFollowupRequest,
  MeetingQuickResult,
} from '@relay/shared';
import { del, get, post, put } from './api';

/** Google Calendar. The server pushes `calendar.changed` over SSE, so these rarely refetch on their own. */
export const calendarKeys = {
  root: ['calendar'] as const,
  status: ['calendar', 'status'] as const,
  meetings: ['calendar', 'meetings'] as const,
  feeds: ['calendar', 'feeds'] as const,
  accounts: ['calendar', 'accounts'] as const,
  local: ['calendar', 'local'] as const,
  links: ['calendar', 'links'] as const,
};

/** Who can make meeting links, and the links made so far ("Your links"). */
export function useMeetLinks(enabled = true, waiting = false) {
  return useQuery({
    queryKey: calendarKeys.links,
    queryFn: ({ signal }) => get<MeetLinksView>('/api/calendar/links', { signal }),
    enabled,
    // While a sign-in tab is open to allow links, look again every few seconds.
    refetchInterval: waiting ? 3_000 : false,
  });
}

/** Makes a link (an instant one also lands on the page as a live meeting). */
export function useCreateMeetLink() {
  const qc = useQueryClient();
  return useMutation({
    meta: { successToast: 'toast.actions.meetLinkCreated' },
    mutationFn: (body: Partial<MeetLinkCreate> & { maker: string }) =>
      post<MeetLinkCreated>('/api/calendar/links', body),
    onSettled: () => qc.invalidateQueries({ queryKey: calendarKeys.root }),
  });
}

function useLinksMutation<A>(fn: (a: A) => Promise<MeetLinksView>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (v) => qc.setQueryData(calendarKeys.links, v),
  });
}

export const useRenameMeetLink = () =>
  useLinksMutation((a: { id: string; name: string | null }) =>
    put<MeetLinksView>(`/api/calendar/links/${a.id}`, { name: a.name }),
  );

export const useForgetMeetLink = () =>
  useLinksMutation((id: string) => del<MeetLinksView>(`/api/calendar/links/${id}`));

/** Meetings added in Relay (their definitions, for the edit dialog). */
export function useLocalMeetings(enabled = true) {
  return useQuery({
    queryKey: calendarKeys.local,
    queryFn: ({ signal }) => get<LocalMeeting[]>('/api/calendar/local', { signal }),
    enabled,
  });
}

function useLocalMutation<A, R extends MeetingList = MeetingList>(fn: (a: A) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (list) => qc.setQueryData(calendarKeys.meetings, list),
    onSettled: () => qc.invalidateQueries({ queryKey: calendarKeys.local }),
  });
}

export const useCreateMeeting = () =>
  useLocalMutation((body: LocalMeetingCreate) =>
    post<MeetingCreateResult>('/api/calendar/local', body),
  );

/** Change a meeting you organise on an account: its guests get the calendar's update. */
export const useEditAccountMeeting = () =>
  useLocalMutation((e: AccountMeetingEdit) => put<MeetingCreateResult>('/api/calendar/events', e));

/** Cancel a meeting you organise on an account: its guests get the cancellation. */
export const useCancelAccountMeeting = () =>
  useLocalMutation((id: string) =>
    del<MeetingList>(`/api/calendar/events?id=${encodeURIComponent(id)}`),
  );

/** Can the Guests field search Google contacts, and what fixes it when not. */
export function usePeopleStatus(enabled = true) {
  return useQuery({
    queryKey: [...calendarKeys.root, 'people-status'],
    queryFn: ({ signal }) => get<PeopleResult>('/api/calendar/people/status', { signal }),
    enabled,
    // Back from the console tab: ask again at once. While Google still refuses, every 20 s.
    staleTime: 0,
    refetchOnWindowFocus: 'always',
    refetchInterval: (q) => (q.state.data?.problem ? 20_000 : false),
  });
}

/** People to invite matching `q`, from what Relay already reads (no contacts permission). */
export function usePeople(q: string, enabled = true) {
  return useQuery({
    queryKey: [...calendarKeys.root, 'people', q.trim().toLowerCase()],
    queryFn: ({ signal }) =>
      get<PeopleResult>(`/api/calendar/people?q=${encodeURIComponent(q.trim())}`, { signal }),
    enabled,
    staleTime: 60_000,
    placeholderData: (prev) => prev,
  });
}

export const useUpdateMeeting = () =>
  useLocalMutation((a: { id: string; meeting: LocalMeetingInput }) =>
    put<MeetingList>(`/api/calendar/local/${a.id}`, a.meeting),
  );

/** With `occurrence`, removes only that occurrence of a repeating meeting. */
export const useDeleteMeeting = () =>
  useLocalMutation((a: { id: string; occurrence?: number }) =>
    del<MeetingList>(
      `/api/calendar/local/${a.id}${a.occurrence !== undefined ? `?occurrence=${a.occurrence}` : ''}`,
    ),
  );

/** Calendar feeds (iCal links). The link is never sent back, only its host. */
export function useCalendarFeeds() {
  return useQuery({
    queryKey: calendarKeys.feeds,
    queryFn: ({ signal }) => get<CalendarFeed[]>('/api/calendar/feeds', { signal }),
  });
}

function useFeedMutation<A>(fn: (a: A) => Promise<CalendarFeed[]>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (list) => qc.setQueryData(calendarKeys.feeds, list),
    onSettled: () => qc.invalidateQueries({ queryKey: calendarKeys.meetings }),
  });
}

export const useAddCalendarFeed = () =>
  useFeedMutation((body: CalendarFeedCreate) => post<CalendarFeed[]>('/api/calendar/feeds', body));

export const useUpdateCalendarFeed = () =>
  useFeedMutation((a: { id: string; patch: CalendarFeedUpdate }) =>
    put<CalendarFeed[]>(`/api/calendar/feeds/${a.id}`, a.patch),
  );

export const useRemoveCalendarFeed = () =>
  useFeedMutation((id: string) => del<CalendarFeed[]>(`/api/calendar/feeds/${id}`));

/** Extra Google and Microsoft accounts (never a token). */
export function useCalendarAccounts() {
  return useQuery({
    queryKey: calendarKeys.accounts,
    queryFn: ({ signal }) => get<CalendarAccountsView>('/api/calendar/accounts', { signal }),
  });
}

/** Google's sign-in page for one more account (or to sign one in again). */
export const useConnectCalendarAccount = () =>
  useMutation({
    mutationFn: (body: Partial<CalendarAccountConnect>) =>
      post<{ url: string }>('/api/calendar/accounts/connect', body),
  });

/** The calendars of one extra account, for its checklist. */
export function useAccountCalendars(id: string, enabled: boolean) {
  return useQuery({
    queryKey: [...calendarKeys.accounts, id, 'calendars'],
    queryFn: ({ signal }) =>
      get<CalendarListResult>(`/api/calendar/accounts/${id}/calendars`, { signal }),
    enabled,
    staleTime: 5 * 60_000,
  });
}

function useAccountMutation<A>(fn: (a: A) => Promise<CalendarAccountsView>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (list) => qc.setQueryData(calendarKeys.accounts, list),
    onSettled: () => qc.invalidateQueries({ queryKey: calendarKeys.meetings }),
  });
}

export const useUpdateCalendarAccount = () =>
  useAccountMutation((a: { id: string; patch: CalendarAccountUpdate }) =>
    put<CalendarAccountsView>(`/api/calendar/accounts/${a.id}`, a.patch),
  );

export const useRemoveCalendarAccount = () =>
  useAccountMutation((id: string) => del<CalendarAccountsView>(`/api/calendar/accounts/${id}`));

export function useCalendarStatus() {
  return useQuery({
    queryKey: calendarKeys.status,
    queryFn: ({ signal }) => get<CalendarStatus>('/api/calendar/status', { signal }),
  });
}

export function useMeetings(enabled = true) {
  return useQuery({
    queryKey: calendarKeys.meetings,
    queryFn: ({ signal }) => get<MeetingList>('/api/calendar/meetings', { signal }),
    enabled,
    // A safety net for a dropped event stream: the alert must never miss a start.
    refetchInterval: 120_000,
  });
}

export function useSaveCalendarConfig() {
  const qc = useQueryClient();
  return useMutation({
    meta: { successToast: 'toast.saved' },
    mutationFn: (body: CalendarConfigUpdate) => put<CalendarStatus>('/api/calendar/config', body),
    onSuccess: (s) => qc.setQueryData(calendarKeys.status, s),
    onSettled: () => qc.invalidateQueries({ queryKey: calendarKeys.meetings }),
  });
}

/** Opens Google's consent page in a new tab; the server's callback page closes the loop. */
export function useConnectCalendar() {
  return useMutation({
    mutationFn: () => post<{ url: string }>('/api/calendar/connect', {}),
    onSuccess: ({ url }) => {
      window.open(url, '_blank', 'noopener');
    },
  });
}

export function useDisconnectCalendar() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => post<CalendarStatus>('/api/calendar/disconnect', {}),
    onSuccess: (s) => qc.setQueryData(calendarKeys.status, s),
    onSettled: () => qc.invalidateQueries({ queryKey: calendarKeys.root }),
  });
}

export function useRefreshMeetings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => post<MeetingList>('/api/calendar/refresh', {}),
    onSuccess: (list) => qc.setQueryData(calendarKeys.meetings, list),
    onSettled: () => qc.invalidateQueries({ queryKey: calendarKeys.status }),
  });
}

/** Optimistic: the alert leaves at once, the server keeps the choice for other tabs and reloads. */
export function useDismissMeeting() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (a: { id: string; dismissed?: boolean }) =>
      post<MeetingList>('/api/calendar/meetings/dismiss', {
        id: a.id,
        dismissed: a.dismissed ?? true,
      }),
    onMutate: (a) => {
      qc.setQueryData<MeetingList>(calendarKeys.meetings, (old) =>
        old
          ? {
              ...old,
              meetings: old.meetings.map((m) =>
                m.id === a.id ? { ...m, dismissed: a.dismissed ?? true } : m,
              ),
            }
          : old,
      );
    },
    onSuccess: (list) => qc.setQueryData(calendarKeys.meetings, list),
  });
}

/**
 * Marks what happened (joined / in the room / ended), or with `status: null` clears it. Optimistic: the alert and the
 * page change at once; the server's answer carries the time it kept.
 */
export function useSetMeetingPresence() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: MeetingPresenceBody) =>
      post<MeetingList>('/api/calendar/meetings/presence', body),
    onMutate: (b) => {
      qc.setQueryData<MeetingList>(calendarKeys.meetings, (old) =>
        old
          ? {
              ...old,
              meetings: old.meetings.map((m) =>
                m.id === b.id
                  ? { ...m, presence: b.status ? { status: b.status, at: Date.now() } : null }
                  : m,
              ),
            }
          : old,
      );
    },
    onSuccess: (list) => qc.setQueryData(calendarKeys.meetings, list),
  });
}

/**
 * Marks a meeting Key / Normal / Quiet (or, with `level: null`, back to automatic). Optimistic for a set level: the
 * meeting (and with `series`, every occurrence) changes at once; the server's answer carries the real reasons.
 */
export function useSetMeetingPriority() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: MeetingPriorityBody) =>
      post<MeetingList>('/api/calendar/meetings/priority', body),
    onMutate: (b) => {
      if (b.level === null) return;
      const level = b.level;
      qc.setQueryData<MeetingList>(calendarKeys.meetings, (old) =>
        old
          ? {
              ...old,
              meetings: old.meetings.map((m) =>
                m.id === b.id ||
                (b.scope === 'series' &&
                  b.seriesId &&
                  m.seriesId === b.seriesId &&
                  m.calendarId === b.calendarId)
                  ? {
                      ...m,
                      priority: level,
                      prioritySource: b.scope,
                      priorityReason:
                        b.scope === 'series'
                          ? 'Marked by you (every occurrence)'
                          : 'Marked by you (this meeting)',
                    }
                  : m,
              ),
            }
          : old,
      );
    },
    onSuccess: (list) => qc.setQueryData(calendarKeys.meetings, list),
  });
}

/** A clock that ticks every `ms`, corrected by the server's clock (`skew` = server − browser). */
export function useNow(ms: number, skew = 0): number {
  const [now, setNow] = useState(() => Date.now() + skew);
  useEffect(() => {
    setNow(Date.now() + skew);
    const id = window.setInterval(() => setNow(Date.now() + skew), ms);
    return () => window.clearInterval(id);
  }, [ms, skew]);
  return now;
}

/** One sentence about a meeting → a draft for the Schedule form (nothing saved). */
export function useQuickMeeting() {
  return useMutation({
    mutationFn: (text: string) =>
      post<MeetingQuickResult>('/api/calendar/quick', {
        text,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      }),
  });
}

/** A short agenda for the Schedule form's notes. */
export function useMeetingAgenda() {
  return useMutation({
    mutationFn: (body: MeetingAgendaRequest) =>
      post<{ agenda: string; generatedBy: AiGeneratedBy }>('/api/calendar/agenda', body),
  });
}

/** Running late / can't make it / move it: a message to copy or e-mail. */
export function useMeetingMessage() {
  return useMutation({
    mutationFn: (body: MeetingMessageRequest) =>
      post<{ subject: string; text: string; generatedBy: AiGeneratedBy }>(
        '/api/calendar/message',
        body,
      ),
  });
}

/** The brief kept for a meeting occurrence (null until one is made). Read only while `enabled`. */
export function useMeetingBrief(id: string, enabled: boolean) {
  return useQuery({
    queryKey: [...calendarKeys.root, 'brief', id],
    queryFn: () =>
      get<{ brief: MeetingBrief | null }>(`/api/calendar/brief?id=${encodeURIComponent(id)}`),
    enabled,
    staleTime: 60_000,
  });
}

export function useMakeBrief() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (
      body: Pick<MeetingBriefRequest, 'id' | 'timeZone' | 'progressId'> & { fresh?: boolean },
    ) => post<MeetingBrief>('/api/calendar/brief', body),
    onSuccess: (brief, body) =>
      qc.setQueryData([...calendarKeys.root, 'brief', body.id], { brief }),
  });
}

/** The last follow-up made for a meeting (null until one is made). */
export function useMeetingFollowup(id: string, enabled: boolean) {
  return useQuery({
    queryKey: [...calendarKeys.root, 'followup', id],
    queryFn: () =>
      get<{ followup: MeetingFollowup | null }>(
        `/api/calendar/followup?id=${encodeURIComponent(id)}`,
      ),
    enabled,
    staleTime: 60_000,
  });
}

export function useMakeFollowup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: MeetingFollowupRequest) =>
      post<MeetingFollowup>('/api/calendar/followup', body),
    onSuccess: (followup, body) => {
      if (body.id) qc.setQueryData([...calendarKeys.root, 'followup', body.id], { followup });
    },
  });
}

/** Free slots for a meeting: yours, and your guests' where their calendars share it. Asked on a click. */
export function useFindTime() {
  return useMutation({
    mutationFn: (body: Partial<FindTimeRequest> & Pick<FindTimeRequest, 'length' | 'timeZone'>) =>
      post<FindTimeResult>('/api/calendar/find-time', body),
  });
}

/** The Google Meet transcript of an ended call, read on a click (for its follow-up). */
export function useMeetingTranscript() {
  return useMutation({
    mutationFn: (id: string) =>
      get<MeetingTranscript>(`/api/calendar/transcript?id=${encodeURIComponent(id)}`),
  });
}
