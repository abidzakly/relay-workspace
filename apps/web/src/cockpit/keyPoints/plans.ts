import {
  PLAN_DECISIONS_MAX,
  PLAN_POINTS_MAX,
  PLAN_TEXT_MAX,
  PLAN_VERSIONS_MAX,
  type PlanDecision,
  type PlanPoint,
  type PlanStatus,
  type PlanVersion,
} from '@relay/shared';
import type { DocAsk, DocItem } from '@/lib/conversation';

/**
 * A chat's plans, read from its transcript (no AI): every plan the agent proposed, grouped until one version is
 * approved (the next plan starts a new point), with the questions answered before it. The server keeps the result
 * (`PUT …/keypoints/plans`), whether key points are on or off.
 */

/** A plan version's status from its answer. A version that got none while a newer one came is superseded. */
function statusOf(ask: DocAsk, superseded: boolean): PlanStatus {
  switch (ask.outcome) {
    case 'approved':
      return 'approved';
    case 'rejected':
      return 'rejected';
    case 'cancelled':
      return 'cancelled';
    case 'revised':
    case 'discussed':
      return 'revised';
    case null:
      return superseded ? 'revised' : 'draft';
    default:
      return 'revised';
  }
}

const clip = (t: string, n: number) => (t.length > n ? t.slice(0, n) : t);

/** The plan's first markdown heading, else its first line, without markup. */
export function planTitle(text: string): string {
  const lines = text.split('\n').map((l) => l.trim());
  const heading = lines.find((l) => /^#{1,6}\s+\S/.test(l));
  const line = heading ?? lines.find((l) => l.length > 0) ?? '';
  const plain = line
    .replace(/^#{1,6}\s+/, '')
    .replace(/^[-*>]\s+/, '')
    .replace(/[*_`]/g, '')
    .replace(/\.$/, '')
    .trim();
  return clip(plain || 'Plan', 160);
}

interface Version {
  ask: DocAsk;
  turn: number;
}

export function plansOf(items: readonly DocItem[]): PlanPoint[] {
  const plans: PlanPoint[] = [];
  let turn = 0;
  let group: Version[] = [];
  let decisions: PlanDecision[] = [];
  // Questions answered after the last approved plan, waiting for the next plan.
  let pending: PlanDecision[] = [];

  const flush = () => {
    if (!group.length) return;
    const last = group.at(-1)!;
    const text = clip(last.ask.plan ?? '', PLAN_TEXT_MAX);
    const versions: PlanVersion[] = group.slice(0, -1).map((v) => ({
      askId: v.ask.id,
      turn: v.turn,
      status: statusOf(v.ask, true),
      text: clip(v.ask.plan ?? '', PLAN_TEXT_MAX),
    }));
    plans.push({
      id: group[0]!.ask.id,
      title: planTitle(text),
      status: statusOf(last.ask, false),
      turnFrom: group[0]!.turn,
      turnTo: last.turn,
      text,
      versions: versions.slice(-PLAN_VERSIONS_MAX),
      decisions: decisions.slice(-PLAN_DECISIONS_MAX),
    });
    group = [];
    decisions = [];
  };

  for (const it of items) {
    if (it.kind === 'user') {
      turn += 1;
      continue;
    }
    if (it.kind !== 'ask') continue;
    const ask = it.ask;
    if (ask.ask === 'question' && ask.answers) {
      for (const q of ask.questions) {
        const answer = ask.answers[q.question];
        if (answer === undefined) continue;
        const d = { question: clip(q.question, 2000), answer: clip(answer, 4000) };
        // Answers while a plan is open belong to it (a revision); else to the next plan.
        if (group.length) decisions.push(d);
        else pending.push(d);
      }
    } else if (ask.ask === 'plan' && ask.plan) {
      if (!group.length) {
        decisions = pending;
        pending = [];
      }
      group.push({ ask, turn: Math.max(1, turn) });
      if (ask.outcome === 'approved') flush();
    }
  }
  flush();
  return plans.slice(-PLAN_POINTS_MAX);
}
