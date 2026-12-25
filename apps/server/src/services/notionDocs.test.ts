import { describe, expect, it } from 'vitest';
import type { HttpClient } from './httpClient';
import { NotionDocsService, notionDocMarkdown } from './notionDocs';
import { NotionService } from './notionService';

const PAGE = '1a2b3c4d-5e6f-47a8-b9c0-d1e2f3a4b5c6';

/** A Notion page of `n` paragraphs, served 100 blocks per call like the API. */
function fakeNotion(n: number): NotionService {
  const blocks = Array.from({ length: n }, (_, i) => ({
    id: `b${i}`,
    type: 'paragraph',
    has_children: false,
    paragraph: {
      rich_text: [
        { type: 'text', plain_text: `paragraph ${i}`, text: { content: `paragraph ${i}` } },
      ],
    },
  }));
  let clock = 0;
  const svc = Object.create(NotionService.prototype) as NotionService;
  Object.assign(svc, {
    now: () => (clock += 1000),
    request: async (_m: string, path: string) => {
      if (path.startsWith('/pages/'))
        return {
          object: 'page',
          id: PAGE,
          last_edited_time: '2026-12-01T00:00:00.000Z',
          properties: {},
        };
      const cursor = Number(/start_cursor=(\d+)/.exec(path)?.[1] ?? 0);
      const next = cursor + 100;
      return {
        results: blocks.slice(cursor, next),
        has_more: next < n,
        next_cursor: next < n ? String(next) : null,
      };
    },
  });
  return svc;
}

describe('NotionDocsService.read', () => {
  it('reads a long page whole, with no cut-short note', async () => {
    const docs = new NotionDocsService({ notion: fakeNotion(2000), http: {} as HttpClient });
    const doc = await docs.read(PAGE);
    expect(doc.truncated).toBe(false);
    expect(doc.markdown).toContain('paragraph 0');
    expect(doc.markdown).toContain('paragraph 1999');
    const md = notionDocMarkdown(doc, 'api', [], []);
    expect(md).not.toMatch(/truncated|Cut short|left out/);
  });
});
