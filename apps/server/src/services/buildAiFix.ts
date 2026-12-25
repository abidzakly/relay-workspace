import type { AiGeneratedBy, PreviewItem } from '@relay/shared';
import type { AiService } from './ai/aiService';
import type { BuildAiFixer } from './buildAiApply';

const mrLine = (m: PreviewItem) =>
  m.iid === null ? `branch ${m.branch} (no MR)` : `!${m.iid} ${m.title} (branch ${m.branch})`;

/** `BuildAiFixer` on the AI service: one `build-resolve-conflict` call per conflicted file. */
export class BuildAiFixService implements BuildAiFixer {
  constructor(private readonly ai: Pick<AiService, 'run'>) {}

  async resolveConflict(input: {
    path: string;
    content: string;
    mr: PreviewItem;
    before: readonly PreviewItem[];
  }): Promise<{ content: string; note: string; generatedBy: AiGeneratedBy }> {
    const { output, generatedBy } = await this.ai.run('build-resolve-conflict', {
      path: input.path,
      content: input.content,
      mr: mrLine(input.mr),
      before: input.before.map(mrLine).join('\n') || '(none: only the base branch)',
    });
    return { content: output.content, note: output.note.trim(), generatedBy };
  }
}

/**
 * The queue is made before the AI service at boot. This stands in until `bind` is called, and refuses meanwhile, so
 * a conflict then fails the build as it always did.
 */
export class LateBuildAiFixer implements BuildAiFixer {
  private target: BuildAiFixer | null = null;

  bind(target: BuildAiFixer): void {
    this.target = target;
  }

  resolveConflict(input: Parameters<BuildAiFixer['resolveConflict']>[0]) {
    if (!this.target) return Promise.reject(new Error('AI is not ready yet'));
    return this.target.resolveConflict(input);
  }
}
