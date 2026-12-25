import { describe, expect, it, vi } from 'vitest';
import { AgentModelsSchema, type AgentModels, type PlanPoint } from '@relay/shared';
import type { AiService } from '../ai/aiService';
import { KeyPointsService } from './keyPoints';

function make(models: Partial<AgentModels> = {}) {
  const rows = new Map<string, unknown>();
  const run = vi.fn(async () => ({
    output: { points: [{ kind: 'topic', title: 'Login flow', turnFrom: 1, turnTo: 1 }] },
  }));
  const setState = vi.fn((name: string, value: unknown) => void rows.set(name, value));
  const svc = new KeyPointsService({
    ai: { run } as unknown as AiService,
    agentModels: () => AgentModelsSchema.parse(models),
    getState: <T>(name: string) => rows.get(name) as T | undefined,
    setState,
  });
  return { svc, run, setState };
}

const turn = (n: number) => ({ n, user: `msg ${n}`, reply: `reply ${n}` });

const plan: PlanPoint = {
  id: 'toolu_1',
  title: 'Plan A',
  status: 'approved',
  turnFrom: 1,
  turnTo: 2,
  text: '# Plan A',
  versions: [],
  decisions: [{ question: 'Where?', answer: 'Here' }],
};

describe('KeyPointsService', () => {
  it('indexes from turn 1 by default', async () => {
    const { svc, run } = make();
    expect(svc.view('s').minTurns).toBe(1);
    const view = await svc.update('s', { turns: [turn(1)], total: 1 });
    expect(run).toHaveBeenCalledOnce();
    expect(view.points.map((p) => p.title)).toEqual(['Login flow']);
  });

  it('waits for the turns set in Settings', async () => {
    const { svc, run } = make({ keyPointsMinTurns: 3 });
    await svc.update('s', { turns: [turn(1), turn(2)], total: 2 });
    expect(run).not.toHaveBeenCalled();
    await svc.update('s', { turns: [turn(1), turn(2), turn(3)], total: 3 });
    expect(run).toHaveBeenCalledOnce();
  });

  it('keeps plans while key points are off, and leaves them when the index changes', async () => {
    const { svc, setState } = make({ keyPointsAi: false });
    expect(svc.setPlans('s', [plan]).plans).toEqual([plan]);
    expect(setState).toHaveBeenCalledOnce();
    // Same list: nothing written.
    svc.setPlans('s', [plan]);
    expect(setState).toHaveBeenCalledOnce();
    svc.toggle('s', true);
    const view = await svc.update('s', { turns: [turn(1)], total: 1 });
    expect(view.points).toHaveLength(1);
    expect(view.plans).toEqual([plan]);
  });
});
