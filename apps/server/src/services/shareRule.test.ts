import { describe, expect, it } from 'vitest';
import { assertNotQaPreview, isQaPreview } from './shareRule';
import { ActionError } from './actionError';

describe('isQaPreview', () => {
  it('is true when the job merged MRs or branches locally', () => {
    expect(
      isQaPreview({ state: { integration: [{ iid: 3, branch: 'feat/a', title: 'A' }] } }),
    ).toBe(true);
  });

  it('is false for a normal staging build', () => {
    expect(isQaPreview({ state: {} })).toBe(false);
    expect(isQaPreview({ state: { integration: [] } })).toBe(false);
  });
});

describe('assertNotQaPreview', () => {
  it('refuses a QA preview with 403', () => {
    const run = () => assertNotQaPreview({ state: { integration: [{ branch: 'feat/a' }] } });
    expect(run).toThrow(ActionError);
    try {
      run();
    } catch (e) {
      expect((e as ActionError).status).toBe(403);
      expect((e as ActionError).code).toBe('preview_never_shared');
    }
  });

  it('lets a normal staging build through', () => {
    expect(() => assertNotQaPreview({ state: {} })).not.toThrow();
  });
});
