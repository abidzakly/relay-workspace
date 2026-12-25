import { describe, expect, it } from 'vitest';
import { helperState, type HelperFields } from './Helper';

const base: HelperFields = {
  state: 'idle',
  waiting: false,
  exitCode: null,
  lastOutputAt: 1,
};

describe('helperState', () => {
  it('needs you only when the agent asked something', () => {
    expect(helperState({ ...base, waiting: true, asking: true })).toBe('needs-you');
  });

  it('reads waiting without a reason (a terminal agent, an older host) as needs you', () => {
    expect(helperState({ ...base, waiting: true })).toBe('needs-you');
  });

  it('shows a finished turn as done until you look, then idle', () => {
    expect(helperState({ ...base, waiting: true, asking: false })).toBe('done');
    expect(helperState({ ...base, waiting: true, asking: false, seen: true })).toBe('idle');
  });

  it('keeps working, start and paused as before', () => {
    expect(helperState({ ...base, state: 'running' })).toBe('working');
    expect(helperState({ ...base, lastOutputAt: null })).toBe('start');
    expect(helperState({ ...base, state: 'exited', restorable: true })).toBe('idle');
  });
});
