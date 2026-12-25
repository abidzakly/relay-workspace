import type { FastifyInstance } from 'fastify';
import {
  ShowcaseUpdateSchema,
  TourChaptersSchema,
  type ShowcaseState,
  type TourChapters,
} from '@relay/shared';
import type { ConfigStore } from '../../config/store';
import { parseWith } from '../errors';

/** `state.showcase.seen`: the feature tour after the first-start question was shown (or skipped) once. */
const SEEN_STATE = 'showcase.seen';
/** `state.showcase.chapters`: where each tour chapter stands (done, skipped, or half-way with a resume step). */
const CHAPTERS_STATE = 'showcase.chapters';

function readChapters(store: ConfigStore): TourChapters {
  // A value written by hand or by an older build that no longer parses is ignored rather than breaking the tour.
  const parsed = TourChaptersSchema.safeParse(store.getState<unknown>(CHAPTERS_STATE) ?? {});
  return parsed.success ? parsed.data : {};
}

function snapshot(store: ConfigStore): ShowcaseState {
  return { seen: store.getState<boolean>(SEEN_STATE) === true, chapters: readChapters(store) };
}

/**
 * `GET /api/showcase` and `PUT /api/showcase`: whether the feature tour still opens by itself, and how far each
 * chapter got. A UI flag, so it is not audited; reopening the tour from Settings or the command palette does not
 * need it.
 */
export function registerShowcaseRoutes(app: FastifyInstance, deps: { store: ConfigStore }): void {
  app.get('/api/showcase', async () => snapshot(deps.store));
  app.put('/api/showcase', async (req) => {
    const body = parseWith(ShowcaseUpdateSchema, req.body);
    if (body.seen !== undefined) deps.store.setState(SEEN_STATE, body.seen ? true : undefined);
    if (body.chapters) {
      const next: TourChapters = { ...readChapters(deps.store) };
      for (const [id, progress] of Object.entries(body.chapters)) {
        if (progress === null) delete next[id];
        else next[id] = progress;
      }
      deps.store.setState(CHAPTERS_STATE, Object.keys(next).length > 0 ? next : undefined);
    }
    return snapshot(deps.store);
  });
}
