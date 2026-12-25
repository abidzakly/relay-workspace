import { describe, expect, it } from 'vitest';
import { verdictActions } from './VerdictActions';

describe('verdictActions', () => {
  it('leads with the step each verdict suggests', () => {
    expect(verdictActions('valid')).toEqual(['fix', 'reply']);
    expect(verdictActions('partly')).toEqual(['fix', 'reply']);
    expect(verdictActions('addressed')).toEqual(['replyResolve', 'reply']);
    expect(verdictActions('mismatch')).toEqual(['ask']);
    expect(verdictActions('unclear')).toEqual(['ask']);
  });
});
