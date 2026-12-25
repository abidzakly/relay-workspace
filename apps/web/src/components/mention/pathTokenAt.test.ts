import { describe, expect, it } from 'vitest';
import { pathTokenAt } from './mentionParse';

describe('pathTokenAt', () => {
  it('reads a picked folder, trailing slash kept', () => {
    expect(pathTokenAt('see @apps/web/ now', 4)).toBe('@apps/web/');
  });

  it('reads a local folder and one typed further', () => {
    expect(pathTokenAt('@~/Work/', 0)).toBe('@~/Work/');
    expect(pathTokenAt('x @src/main.ts, then', 2)).toBe('@src/main.ts');
  });

  it('leaves sentence punctuation out', () => {
    expect(pathTokenAt('in @apps/web/.', 3)).toBe('@apps/web/');
  });

  it('is null when no path starts there', () => {
    expect(pathTokenAt('hello @alice', 6)).toBeNull();
    expect(pathTokenAt('hello', 0)).toBeNull();
    expect(pathTokenAt('a ￼ b', 2)).toBeNull();
  });
});
