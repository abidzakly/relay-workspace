import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CSRF, dashHeaders, makeCtx, makeDashboard, type TestCtx } from '../testing/ctx';

const H = { ...dashHeaders, ...CSRF };

let ctx: TestCtx;
let app: FastifyInstance;

beforeEach(async () => {
  ctx = makeCtx();
  app = await makeDashboard(ctx);
});
afterEach(async () => {
  await app.close();
});

const put = (payload: unknown) =>
  app.inject({ method: 'PUT', url: '/api/showcase', headers: H, payload: payload as object });
const get = () => app.inject({ method: 'GET', url: '/api/showcase', headers: dashHeaders });

describe('/api/showcase', () => {
  it('starts unseen with no chapters', async () => {
    expect((await get()).json()).toEqual({ seen: false, chapters: {} });
  });

  it('keeps the old seen flag working', async () => {
    expect((await put({ seen: true })).json()).toEqual({ seen: true, chapters: {} });
    expect((await get()).json().seen).toBe(true);
  });

  it('merges chapter progress per id and forgets one on null', async () => {
    await put({ chapters: { cockpit: { status: 'started', step: 2, at: 1 } } });
    await put({ chapters: { plan: { status: 'done', at: 2 } } });
    const both = (await get()).json();
    expect(both.chapters.cockpit).toEqual({ status: 'started', step: 2, at: 1 });
    expect(both.chapters.plan).toEqual({ status: 'done', step: 0, at: 2 });
    await put({ chapters: { cockpit: null } });
    expect(Object.keys((await get()).json().chapters)).toEqual(['plan']);
  });

  it('rejects a bad chapter id or status', async () => {
    expect((await put({ chapters: { 'Bad Id': { status: 'done', at: 1 } } })).statusCode).toBe(400);
    expect((await put({ chapters: { plan: { status: 'nope', at: 1 } } })).statusCode).toBe(400);
  });
});
