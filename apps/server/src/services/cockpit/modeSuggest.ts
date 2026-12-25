import { z } from 'zod';
import {
  AgentModelsSchema,
  type AgentModels,
  type AiGeneratedBy,
  type ModeSuggestOutput,
} from '@relay/shared';
import type { AiService } from '../ai/aiService';

/**
 * The opt-in AI check behind a chat's mode suggestions (Settings → AI → "Suggest modes with AI when the rules are
 * unsure"). The browser asks only when its own rules saw something they could not decide; this runs the
 * `mode-suggest` template on the draft or the agent's last reply. Off unless the setting is on.
 */

export const ModeSuggestRequestSchema = z
  .object({
    text: z.string().trim().min(1).max(20_000),
    mode: z.enum(['ask', 'acceptEdits', 'plan', 'grill']),
    source: z.enum(['draft', 'reply']),
  })
  .strict();
export type ModeSuggestRequest = z.infer<typeof ModeSuggestRequestSchema>;

/** What the prompt says about the text, by its source. */
const SOURCE = {
  draft: "the user's message, not sent yet",
  reply: "the agent's last reply",
} as const;

/** The longest text sent: the start says what is asked, the end what is offered. */
const MAX_TEXT = 4_000;

export interface ModeSuggestDeps {
  ai: AiService;
  agentModels: () => AgentModels;
}

export class ModeSuggestService {
  constructor(private readonly d: ModeSuggestDeps) {}

  enabled(): boolean {
    return (this.d.agentModels() ?? AgentModelsSchema.parse({})).modeSuggestAi;
  }

  /** The mode that fits, or `none`; `disabled` when the setting is off. */
  async suggest(
    r: ModeSuggestRequest,
  ): Promise<{ mode: ModeSuggestOutput['mode']; generatedBy: AiGeneratedBy } | { disabled: true }> {
    if (!this.enabled()) return { disabled: true };
    const text =
      r.text.length > MAX_TEXT
        ? `${r.text.slice(0, MAX_TEXT / 2)}\n…\n${r.text.slice(-MAX_TEXT / 2)}`
        : r.text;
    const out = await this.d.ai.run('mode-suggest', {
      text,
      mode: r.mode,
      source: SOURCE[r.source],
    });
    return { mode: out.output.mode, generatedBy: out.generatedBy };
  }
}
