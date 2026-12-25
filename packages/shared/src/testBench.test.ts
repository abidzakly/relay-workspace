import { describe, expect, it } from 'vitest';
import { FindingInputSchema, FindingPatchSchema } from './testBench';

describe('finding schemas', () => {
  it('a patch holds only the fields it names', () => {
    expect(FindingPatchSchema.parse({ status: 'wontfix' })).toEqual({ status: 'wontfix' });
    expect(FindingPatchSchema.parse({ actual: 'x' })).toEqual({ actual: 'x' });
  });

  it('a new finding still gets its defaults', () => {
    expect(FindingInputSchema.parse({ title: 'Save stays off' })).toEqual({
      title: 'Save stays off',
      severity: 'major',
      acKey: null,
      description: '',
      steps: '',
      expected: '',
      actual: '',
    });
  });
});
