import { describe, expect, it } from 'vitest';
import { GlobalConfigSchema } from './config';
import { CardStatusRequestSchema } from './cardActions';
import { needsStatusReason, statusReasonComment } from './statusReason';

describe('status reasons', () => {
  it('defaults to Hold and Blocked', () => {
    expect(GlobalConfigSchema.parse({}).notion.reasonStatuses).toEqual(['Hold', 'Blocked']);
  });

  it('matches case- and space-insensitively, and never for an empty status', () => {
    const list = ['Hold', 'Blocked'];
    expect(needsStatusReason(' hold ', list)).toBe(true);
    expect(needsStatusReason('BLOCKED', list)).toBe(true);
    expect(needsStatusReason('Hold Test', list)).toBe(false);
    expect(needsStatusReason('In Progress', list)).toBe(false);
    expect(needsStatusReason(null, list)).toBe(false);
    expect(needsStatusReason('Hold', [])).toBe(false);
  });

  it('builds the English Notion comment', () => {
    expect(statusReasonComment('Hold', '  waiting for the API ')).toBe(
      'Moved to Hold: waiting for the API',
    );
  });

  it('accepts an optional, non-blank reason on a status change', () => {
    const token = 'a'.repeat(48);
    expect(CardStatusRequestSchema.safeParse({ status: 'Hold', confirmToken: token }).success).toBe(
      true,
    );
    expect(
      CardStatusRequestSchema.safeParse({ status: 'Hold', confirmToken: token, reason: '   ' })
        .success,
    ).toBe(false);
  });
});
