import type { FastifyInstance } from 'fastify';
import {
  BENCH_SESSION_TOKEN_HEADER,
  BranchNameSchema,
  FindingInputSchema,
  FindingPatchSchema,
  FinishRunSchema,
  RepoIdSchema,
  SetCheckSchema,
} from '@relay/shared';
import { z } from 'zod';
import type { TestBenchService } from '../../services/testBench/testBench';
import type { FigmaService } from '../../services/figma/figmaService';
import type { TestBenchFlow } from '../../services/testBench/flow';
import type { BenchAgentTools } from '../../services/testBench/benchAgentTools';
import { HttpError, parseWith, wrapAction } from '../errors';

/**
 * Test Bench routes. Private dashboard listener only, registered next to the cockpit routes.
 * Writes are local to this app (no Notion, no GitLab), so they need no dry-run gate.
 */

const BranchQuery = z.object({
  repo: RepoIdSchema,
  branch: BranchNameSchema,
  refresh: z.enum(['0', '1']).optional(),
});
const BranchBody = z.object({ repo: RepoIdSchema, branch: BranchNameSchema });
const IdParams = z.object({ id: z.string().uuid() });
/** 10 images and their marked copies, 5 MB each, as base64. */
const IMAGES_BODY_LIMIT = 140 * 1024 * 1024;

const FigmaFile = z.object({
  file: z.string().regex(/^[A-Za-z0-9]{10,64}$/),
  refresh: z.enum(['0', '1']).optional(),
});
const FigmaNode = FigmaFile.extend({ node: z.string().regex(/^\d+:\d+$/) });

export function registerTestBenchRoutes(
  app: FastifyInstance,
  bench: TestBenchService,
  figma?: FigmaService,
  flow?: TestBenchFlow,
  agentTools?: BenchAgentTools,
): void {
  // An agent session's test_bench proxy, with its session token (read only; see benchAgentTools.ts).
  if (agentTools) {
    const token = (h: unknown) => (typeof h === 'string' ? h : undefined);
    app.post('/api/agent-tools/test-bench/list', async (req) =>
      wrapAction(() => agentTools.list(token(req.headers[BENCH_SESSION_TOKEN_HEADER]))),
    );
    app.post('/api/agent-tools/test-bench/call', async (req) => {
      const b = parseWith(
        z.object({
          name: z.string().min(1).max(100),
          arguments: z.record(z.string(), z.unknown()).default({}),
        }),
        req.body,
      );
      return wrapAction(() =>
        agentTools.call(token(req.headers[BENCH_SESSION_TOKEN_HEADER]), b.name, b.arguments),
      );
    });
  }
  app.post('/api/test-bench/fix', async (req) => {
    const b = parseWith(
      BranchBody.extend({
        findingIds: z.array(z.string().uuid()).max(50).optional(),
        sessionId: z.string().min(1).max(80).optional(),
      }).strict(),
      req.body,
    );
    if (!flow) throw new HttpError(503, 'cockpit_unavailable');
    return wrapAction(() => flow.fixWithAi(b.repo, b.branch, b.findingIds, b.sessionId));
  });

  app.get('/api/figma/status', async () =>
    figma ? figma.status() : { bridge: 'down', files: [], error: 'Figma is not available.' },
  );
  app.get('/api/figma/frames', async (req) => {
    const q = parseWith(FigmaFile, req.query);
    if (!figma)
      return {
        fileKey: q.file,
        fileName: q.file,
        lastModified: null,
        frames: [],
        truncated: false,
      };
    return wrapAction(() => figma.frames(q.file, { force: q.refresh === '1' }));
  });
  // The node's Figma name, for a label made without AI. Read through the bridge; null when it cannot answer.
  app.get('/api/figma/node-name', async (req) => {
    const q = parseWith(FigmaNode.omit({ refresh: true }), req.query);
    if (!figma) return { name: null };
    return { name: await figma.nodeName(q.file, q.node).catch(() => null) };
  });
  app.get('/api/figma/image', async (req, reply) => {
    const q = parseWith(FigmaNode, req.query);
    if (!figma) return reply.code(409).send({ error: 'figma_not_configured' });
    const png = await wrapAction(() => figma.image(q.file, q.node, { force: q.refresh === '1' }));
    return reply.type('image/png').header('cache-control', 'private, max-age=300').send(png);
  });

  app.get('/api/test-bench/open', async () => wrapAction(() => bench.openBenches()));
  app.post('/api/test-bench/open/dismiss', async (req) => {
    const b = parseWith(BranchBody.strict(), req.body);
    bench.dismissBench(b.repo, b.branch);
    return { ok: true as const };
  });

  app.get('/api/test-bench', async (req) => {
    const q = parseWith(BranchQuery, req.query);
    return wrapAction(() => bench.state(q.repo, q.branch, { refresh: q.refresh === '1' }));
  });

  app.put('/api/test-bench/check', async (req) => {
    const b = parseWith(BranchBody.extend(SetCheckSchema.shape).strict(), req.body);
    return wrapAction(() => bench.setCheck(b.repo, b.branch, b));
  });

  // Images ride along as base64 (10 × 5 MB at most, plus a marked copy each): a bigger body limit on these two.
  app.post('/api/test-bench/findings', { bodyLimit: IMAGES_BODY_LIMIT }, async (req) => {
    const b = parseWith(BranchBody.extend({ finding: FindingInputSchema }).strict(), req.body);
    return wrapAction(async () => {
      let f = bench.addFinding(b.repo, b.branch, b.finding);
      if (b.finding.images?.length) {
        try {
          f = await bench.setFindingImages(f.id, { add: b.finding.images });
        } catch (e) {
          // A refused image refuses the whole finding: nothing half-saved to log twice.
          bench.deleteFinding(f.id);
          throw e;
        }
      }
      // A follow-up is how a regression check gets its Fail: saved together, so a cancelled form leaves it untested.
      if (f.parentId) {
        await bench.setCheck(b.repo, b.branch, {
          target: `finding:${f.parentId}`,
          state: 'fail',
          note: '',
        });
      }
      return f;
    });
  });
  app.patch('/api/test-bench/findings/:id', { bodyLimit: IMAGES_BODY_LIMIT }, async (req) => {
    const { id } = parseWith(IdParams, req.params);
    const patch = parseWith(FindingPatchSchema.strict(), req.body);
    return wrapAction(async () => {
      await bench.setFindingImages(id, { add: patch.images, keep: patch.keepImages });
      return bench.updateFinding(id, patch);
    });
  });
  app.get('/api/test-bench/findings/:id/images/:imageId', async (req, reply) => {
    const p = parseWith(
      IdParams.extend({ imageId: z.string().regex(/^[0-9a-f]{16}$/) }),
      req.params,
    );
    // `?marked=1`: the copy with the marks drawn.
    const q = parseWith(z.object({ marked: z.enum(['0', '1']).optional() }), req.query);
    const img = await wrapAction(() => bench.findingImage(p.id, p.imageId, q.marked === '1'));
    return reply
      .type(img.mime)
      .header('cache-control', 'private, max-age=86400')
      .header('x-content-type-options', 'nosniff')
      .send(img.data);
  });
  app.delete('/api/test-bench/findings/:id', async (req) => {
    const { id } = parseWith(IdParams, req.params);
    return wrapAction(async () => {
      bench.deleteFinding(id);
      return { ok: true };
    });
  });

  app.put('/api/test-bench/figma', async (req) => {
    const b = parseWith(
      BranchBody.extend({ url: z.string().url().max(2000).nullable() }).strict(),
      req.body,
    );
    return wrapAction(async () => {
      bench.setFigmaOverride(b.repo, b.branch, b.url);
      return { ok: true };
    });
  });
  app.put('/api/test-bench/frame', async (req) => {
    const b = parseWith(
      BranchBody.extend({
        acKey: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/),
        nodeId: z.string().max(40).nullable(),
      }).strict(),
      req.body,
    );
    return wrapAction(async () => {
      bench.setFrame(b.repo, b.branch, b.acKey, b.nodeId);
      return { ok: true };
    });
  });

  app.post('/api/test-bench/finish', async (req) => {
    const b = parseWith(BranchBody.extend(FinishRunSchema.shape).strict(), req.body);
    return wrapAction(() => bench.finish(b.repo, b.branch, b.verdict, b.summary));
  });
  app.post('/api/test-bench/runs/:id/abort', async (req) => {
    const { id } = parseWith(IdParams, req.params);
    return wrapAction(async () => bench.abortRun(id));
  });
}
