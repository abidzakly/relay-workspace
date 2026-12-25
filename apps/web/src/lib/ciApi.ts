import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ciIsActive,
  type CiEstimates,
  type CiPipelineDetail,
  type CiPipelineList,
  type CiRefs,
  type CiTrace,
  type CiVariable,
  type CiWriteResult,
} from '@relay/shared';
import { useEffect, useRef, useState } from 'react';
import { get, post } from './api';
import { useFallbackPollMs } from './sseState';

/** `ci.pipeline.changed` invalidates `['ci', repoId]` (`lib/sse.ts`), so list and detail follow every move. */
export const ciKeys = {
  repo: (repo: string) => ['ci', repo] as const,
  list: (repo: string, ref: string) => ['ci', repo, 'list', ref] as const,
  detail: (repo: string, id: number) => ['ci', repo, 'detail', id] as const,
  refs: (repo: string) => ['ci-refs', repo] as const,
};

const enc = encodeURIComponent;

export function usePipelines(repo: string | null, ref: string) {
  const pollMs = useFallbackPollMs(20_000);
  return useQuery({
    queryKey: ciKeys.list(repo ?? '', ref),
    enabled: repo !== null,
    queryFn: ({ signal }) =>
      get<CiPipelineList>(`/api/pipelines/${enc(repo!)}${ref ? `?ref=${enc(ref)}` : ''}`, {
        signal,
      }),
    // The watcher only follows pipelines someone opened: a slow re-read finds new ones.
    refetchInterval: pollMs === false ? 30_000 : pollMs,
  });
}

/** `live`: the visual is open, so a moving pipeline is re-read every 4 s instead of waiting for an event. */
export function usePipeline(repo: string | null, id: number | null, live = false) {
  return useQuery({
    queryKey: ciKeys.detail(repo ?? '', id ?? 0),
    enabled: repo !== null && id !== null,
    queryFn: ({ signal }) =>
      get<CiPipelineDetail>(`/api/pipelines/${enc(repo!)}/${id}`, { signal }),
    // Reading it renews the server's watch; while it moves, keep reading even if an event is missed.
    refetchInterval: (q) => {
      const d = q.state.data;
      if (!d) return false;
      const moving =
        ciIsActive(d.pipeline.status) ||
        d.stages.some((s) => s.jobs.some((j) => ciIsActive(j.status)));
      return moving ? (live ? 4_000 : 60_000) : false;
    },
  });
}

/** Median job durations on the pipeline's ref: what the visual's progress is measured against. */
export function useCiEstimates(repo: string | null, id: number | null) {
  return useQuery({
    queryKey: ['ci-estimates', repo ?? '', id ?? 0],
    enabled: repo !== null && id !== null,
    queryFn: ({ signal }) =>
      get<CiEstimates>(`/api/pipelines/${enc(repo!)}/${id}/estimates`, { signal }),
    staleTime: 10 * 60_000,
  });
}

export function useCiRefs(repo: string | null) {
  return useQuery({
    queryKey: ciKeys.refs(repo ?? ''),
    enabled: repo !== null,
    queryFn: ({ signal }) => get<CiRefs>(`/api/pipelines/${enc(repo!)}/refs`, { signal }),
    staleTime: 60_000,
  });
}

export type CiAction =
  | { kind: 'run'; ref: string; variables: CiVariable[] }
  | { kind: 'play'; jobId: number; variables: CiVariable[] }
  | { kind: 'retryJob'; jobId: number }
  | { kind: 'cancelJob'; jobId: number }
  | { kind: 'retryPipeline'; id: number }
  | { kind: 'cancelPipeline'; id: number };

export function useCiAction(repo: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (a: CiAction): Promise<CiWriteResult> => {
      const base = `/api/pipelines/${enc(repo)}`;
      switch (a.kind) {
        case 'run':
          return post(`${base}/run`, { ref: a.ref, variables: a.variables });
        case 'play':
          return post(`${base}/jobs/${a.jobId}/play`, { variables: a.variables });
        case 'retryJob':
          return post(`${base}/jobs/${a.jobId}/retry`, {});
        case 'cancelJob':
          return post(`${base}/jobs/${a.jobId}/cancel`, {});
        case 'retryPipeline':
          return post(`${base}/${a.id}/retry`, {});
        case 'cancelPipeline':
          return post(`${base}/${a.id}/cancel`, {});
      }
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ciKeys.repo(repo) }),
  });
}

/** Keep at most this many characters of a log in the page. */
const MAX_LOG_CHARS = 400_000;

export interface CiLogState {
  text: string;
  complete: boolean;
  tooLarge: boolean;
  /** Characters dropped from the start to stay under the cap. */
  dropped: number;
  error: unknown;
}

/** A job's log, read from where the last read stopped, every 2 s until GitLab says it is complete. */
export function useJobLog(repo: string | null, jobId: number | null): CiLogState {
  const [state, setState] = useState<CiLogState>({
    text: '',
    complete: false,
    tooLarge: false,
    dropped: 0,
    error: null,
  });
  const offset = useRef(0);

  useEffect(() => {
    offset.current = 0;
    setState({ text: '', complete: false, tooLarge: false, dropped: 0, error: null });
    if (repo === null || jobId === null) return;
    let stop = false;
    let timer: number | undefined;
    const ctrl = new AbortController();
    const tick = async () => {
      try {
        const t = await get<CiTrace>(
          `/api/pipelines/${enc(repo)}/jobs/${jobId}/trace?offset=${offset.current}`,
          { signal: ctrl.signal },
        );
        if (stop) return;
        offset.current = t.size;
        setState((s) => {
          let text = s.text + t.text;
          let dropped = s.dropped;
          if (text.length > MAX_LOG_CHARS) {
            dropped += text.length - MAX_LOG_CHARS;
            text = text.slice(text.length - MAX_LOG_CHARS);
          }
          return { text, complete: t.complete, tooLarge: t.tooLarge, dropped, error: null };
        });
        if (!t.complete) timer = window.setTimeout(tick, t.text.length > 0 ? 1000 : 2500);
      } catch (e) {
        if (stop) return;
        setState((s) => ({ ...s, error: e }));
        timer = window.setTimeout(tick, 5000);
      }
    };
    void tick();
    return () => {
      stop = true;
      ctrl.abort();
      if (timer) window.clearTimeout(timer);
    };
  }, [repo, jobId]);

  return state;
}
