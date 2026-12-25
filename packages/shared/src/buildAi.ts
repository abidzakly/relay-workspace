import { z } from 'zod';
import { AiGeneratedBySchema, type AiGeneratedBy } from './ai';

/**
 * Build failures, explained by AI (Builds → "Analyze with AI"). The AI names one cause, where it sits, at most three
 * steps, and suggests actions from a fixed list. The server checks every action against the job before the UI sees it:
 * the AI picks a kind, never a free target.
 */

export const BUILD_FAILURE_CATEGORIES = [
  'conflict',
  'compile',
  'dependency',
  'signing',
  'flavor',
  'config',
  'infra',
  'timeout',
  'unknown',
] as const;
export const BuildFailureCategorySchema = z.enum(BUILD_FAILURE_CATEGORIES);
export type BuildFailureCategory = z.infer<typeof BuildFailureCategorySchema>;

/**
 * What a diagnosis can offer:
 *  - `fix_on_base`: change code on the repo's base branch (a new fix branch, then an MR).
 *  - `fix_in_mr`: change code on one MR's branch (Cockpit agent session).
 *  - `rebuild_without_mr`: QA preview only, build again without the MR that breaks it.
 *  - `ai_retry`: QA preview only, AI fixes the preview locally and builds again.
 *  - `retry`: the same build again (a passing glitch: network, timeout, restart).
 *  - `choose_flavor`, `upload_signing`: the existing fixes for those errors.
 *  - `open_mr`: read the MR in Relay. `open_settings`: the repo's build settings.
 */
export const BUILD_ACTION_KINDS = [
  'fix_on_base',
  'fix_in_mr',
  'ai_retry',
  'rebuild_without_mr',
  'retry',
  'choose_flavor',
  'upload_signing',
  'open_mr',
  'open_settings',
] as const;
export const BuildActionKindSchema = z.enum(BUILD_ACTION_KINDS);
export type BuildActionKind = z.infer<typeof BuildActionKindSchema>;

/** The AI's answer. Structurally simple (no optionals) so it also works as a structured-output format. */
export const BuildDiagnoseOutputSchema = z.object({
  category: BuildFailureCategorySchema,
  /** One line, the problem in plain words. */
  headline: z.string(),
  /** One or two sentences: the cause. Markdown, identifiers in backticks. */
  cause: z.string(),
  where: z.array(
    z.object({
      path: z.string(),
      /** 0 when unknown. */
      line: z.number().int(),
      note: z.string(),
    }),
  ),
  steps: z.array(z.string()),
  actions: z.array(
    z.object({
      kind: BuildActionKindSchema,
      /** The MR the action is about (fix_in_mr, rebuild_without_mr, open_mr); 0 for none. */
      mrIid: z.number().int(),
      /** Why this action, one short sentence. */
      why: z.string(),
    }),
  ),
  confidence: z.enum(['high', 'medium', 'low']),
});
export type BuildDiagnoseOutput = z.infer<typeof BuildDiagnoseOutputSchema>;

export const BUILD_DIAGNOSE_LIMITS = {
  headline: 120,
  where: 5,
  steps: 3,
  actions: 4,
} as const;

/** A follow-up question after the diagnosis. */
export const BuildChatOutputSchema = z.object({ answer: z.string() });
export type BuildChatOutput = z.infer<typeof BuildChatOutputSchema>;

/** One action, checked by the server: its target exists and fits this job. */
export interface BuildAction {
  kind: BuildActionKind;
  /** Set for MR actions. */
  mr: { iid: number; title: string; branch: string } | null;
  why: string;
  /** The first action is the one to press. */
  primary: boolean;
}

export interface BuildDiagnosis {
  jobId: string;
  category: BuildFailureCategory;
  headline: string;
  cause: string;
  where: { path: string; line: number | null; note: string }[];
  steps: string[];
  actions: BuildAction[];
  confidence: 'high' | 'medium' | 'low';
  generatedBy: AiGeneratedBy;
  cached: boolean;
}

export const BuildChatTurnSchema = z.object({
  role: z.enum(['user', 'assistant']),
  text: z.string().max(8000),
});
export type BuildChatTurn = z.infer<typeof BuildChatTurnSchema>;

export const BuildDiagnoseRequestSchema = z.object({ fresh: z.boolean().optional() }).strict();

/** "Fix on <base>": the kept proposal, unless `fresh` asks the AI again. */
export const BuildQuickFixRequestSchema = z.object({ fresh: z.boolean().optional() }).strict();

/** Most chat turns kept on the job (`state.aiChat`), newest kept. */
export const BUILD_CHAT_KEPT_TURNS = 12;

// ───────────── Kept on the failed job, so a reload shows the same answer ─────────────
// `state.aiDiagnosis`, `state.aiChat` and `state.aiQuickFix` stay until the user asks again or discards them.

const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

/** The diagnosis kept on the job, or null. */
export function diagnosisOfState(state: Readonly<Record<string, unknown>>): BuildDiagnosis | null {
  const o = rec(state.aiDiagnosis);
  if (
    !o ||
    typeof o.headline !== 'string' ||
    typeof o.cause !== 'string' ||
    !BuildFailureCategorySchema.safeParse(o.category).success ||
    !Array.isArray(o.where) ||
    !Array.isArray(o.steps) ||
    !Array.isArray(o.actions) ||
    !rec(o.generatedBy)
  ) {
    return null;
  }
  return { ...(o as unknown as BuildDiagnosis), cached: true };
}

/** The follow-up chat kept on the job. */
export function chatOfState(state: Readonly<Record<string, unknown>>): BuildChatTurn[] {
  const raw = state.aiChat;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((t: unknown) => {
    const p = BuildChatTurnSchema.safeParse(t);
    return p.success ? [p.data] : [];
  });
}

/** Whether the job keeps a quick-fix proposal (the list carries only this marker, not the files). */
export function hasQuickFixInState(state: Readonly<Record<string, unknown>>): boolean {
  return state.aiQuickFix !== undefined && state.aiQuickFix !== null;
}

export const BuildChatRequestSchema = z
  .object({
    question: z.string().trim().min(1).max(2000),
    history: z.array(BuildChatTurnSchema).max(12).default([]),
  })
  .strict();
export type BuildChatRequest = z.infer<typeof BuildChatRequestSchema>;

export interface BuildChatAnswer {
  answer: string;
  generatedBy: AiGeneratedBy;
}

export const BuildRebuildWithoutRequestSchema = z
  .object({ iids: z.array(z.number().int().positive()).min(1).max(50) })
  .strict();

/** "Fix in Cockpit": a new agent session with the diagnosis as its brief. */
export const BuildFixSessionRequestSchema = z
  .object({
    /** The MR whose branch to fix; omitted = a new fix branch from the base. */
    mrIid: z.number().int().positive().optional(),
  })
  .strict();

export interface BuildFixSessionResult {
  workspaceId: string;
  sessionId: string;
  branch: string;
}

/** Every item a QA preview merged (`state.integration`): MRs and plain branches (`iid: null`), in merge order. */
export function previewItemsOfState(
  state: Readonly<Record<string, unknown>>,
): { iid: number | null; branch: string; title: string }[] {
  const raw = state.integration;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((m: unknown) => {
    if (typeof m !== 'object' || m === null) return [];
    const o = m as Record<string, unknown>;
    if (typeof o.branch !== 'string' || o.branch === '') return [];
    return [
      {
        iid: typeof o.iid === 'number' ? o.iid : null,
        branch: o.branch,
        title: typeof o.title === 'string' ? o.title : '',
      },
    ];
  });
}

/** The QA preview MRs of a job (`state.integration`), as the UI reads them. Plain branches are left out. */
export function previewMrsOfState(
  state: Readonly<Record<string, unknown>>,
): { iid: number; branch: string; title: string }[] {
  const raw = state.integration;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((m: unknown) => {
    if (typeof m !== 'object' || m === null) return [];
    const o = m as Record<string, unknown>;
    return typeof o.iid === 'number'
      ? [
          {
            iid: o.iid,
            branch: typeof o.branch === 'string' ? o.branch : '',
            title: typeof o.title === 'string' ? o.title : '',
          },
        ]
      : [];
  });
}

// ───────────── Fix with AI (QA preview, local) ─────────────

/** One conflicted file, resolved: the whole new content, and how. */
export const BuildResolveConflictOutputSchema = z.object({
  content: z.string(),
  /** One sentence: what was kept from each side. */
  note: z.string(),
});
export type BuildResolveConflictOutput = z.infer<typeof BuildResolveConflictOutputSchema>;

/** A small code fix as exact search/replace edits. `search` empty = a new file with `replace` as its content. */
export const BuildFixEditsOutputSchema = z.object({
  edits: z.array(z.object({ path: z.string(), search: z.string(), replace: z.string() })),
  summary: z.string(),
  /** large = more than a few lines in a few files, or unsure: no patch, a Cockpit session instead. */
  size: z.enum(['small', 'large']),
});
export type BuildFixEditsOutput = z.infer<typeof BuildFixEditsOutputSchema>;
export type BuildFileEdit = BuildFixEditsOutput['edits'][number];

export const BUILD_FIX_LIMITS = { edits: 10, files: 4, conflictFiles: 8 } as const;

/** What "Fix with AI & retry" changed in a QA preview, kept on the new job as `state.aiFixed`. */
export interface BuildAiFixed {
  /** `generatedBy`: the agent and model that changed the file; absent on jobs from before it was recorded. */
  files: { path: string; iid: number | null; note: string; generatedBy?: AiGeneratedBy }[];
}

export function aiFixedOfState(state: Readonly<Record<string, unknown>>): BuildAiFixed | null {
  const raw = state.aiFixed;
  if (typeof raw !== 'object' || raw === null || !Array.isArray((raw as { files?: unknown }).files))
    return null;
  const files = ((raw as { files: unknown[] }).files ?? []).flatMap((f) => {
    if (typeof f !== 'object' || f === null) return [];
    const o = f as Record<string, unknown>;
    const by = AiGeneratedBySchema.safeParse(o.generatedBy);
    return typeof o.path === 'string'
      ? [
          {
            path: o.path,
            iid: typeof o.iid === 'number' ? o.iid : null,
            note: typeof o.note === 'string' ? o.note : '',
            ...(by.success ? { generatedBy: by.data } : {}),
          },
        ]
      : [];
  });
  return files.length > 0 ? { files } : null;
}

export const BuildCarryToMrRequestSchema = z.object({ iid: z.number().int().positive() }).strict();

/** A proposed small fix: the edits, and each file before and after, for the preview. */
export interface BuildQuickFix {
  summary: string;
  size: 'small' | 'large';
  edits: BuildFileEdit[];
  files: { path: string; before: string | null; after: string }[];
  generatedBy: AiGeneratedBy;
}

/** The full proposal kept on the job, or null. */
export function quickFixOfState(state: Readonly<Record<string, unknown>>): BuildQuickFix | null {
  const o = rec(state.aiQuickFix);
  if (
    !o ||
    typeof o.summary !== 'string' ||
    (o.size !== 'small' && o.size !== 'large') ||
    !Array.isArray(o.edits) ||
    !Array.isArray(o.files) ||
    !rec(o.generatedBy)
  ) {
    return null;
  }
  return o as unknown as BuildQuickFix;
}

// ───────────── Quick fix on the base branch: preview → verify → branch → MR ─────────────

export const BuildFileEditSchema = z.object({
  path: z.string().min(1).max(300),
  search: z.string().max(20_000),
  replace: z.string().max(80_000),
});

/** "Approve & verify": the edits the user saw, built on the base before anything is pushed. */
export const BuildVerifyFixRequestSchema = z
  .object({ edits: z.array(BuildFileEditSchema).min(1).max(BUILD_FIX_LIMITS.edits) })
  .strict();

/** After a passing verify build: push its files as one commit on a new branch from the verified base commit. */
export const BuildFixBranchRequestSchema = z
  .object({ message: z.string().trim().min(1).max(200) })
  .strict();

export interface BuildFixBranchResult {
  branch: string;
  dryRun: boolean;
}

/** The verify build's record of the fix (`state.verifyOf`, `state.patchedFiles`). */
export function verifyOfState(state: Readonly<Record<string, unknown>>): string | null {
  return typeof state.verifyOf === 'string' ? state.verifyOf : null;
}
