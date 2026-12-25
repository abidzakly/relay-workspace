import { describe, expect, it } from 'vitest';
import { isVoicePath, VOICE_PAGES } from './voicePages';

describe('isVoicePath', () => {
  it('accepts the pages, MRs, repo pages and chats', () => {
    for (const p of VOICE_PAGES) expect(isVoicePath(p.path)).toBe(true);
    for (const p of [
      '/mrs/vesmon/12',
      '/review/vesmon/mr/12',
      '/pipelines/vesmon',
      '/test-bench/app',
      '/cockpit?session=252444f6-b638-48aa',
      '/settings#voice',
    ])
      expect(isVoicePath(p)).toBe(true);
  });
  it('refuses other sites, the API and odd paths', () => {
    for (const p of [
      'https://x.y',
      '//x.y',
      '/api/settings',
      '/mrs/Vesmon/12',
      '/mrs/vesmon/12/../x',
      '/cockpit?session=x&y=1',
      '',
    ])
      expect(isVoicePath(p)).toBe(false);
  });
});
