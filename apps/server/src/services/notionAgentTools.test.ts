import { describe, expect, it } from 'vitest';
import { NotionAgentTools } from './notionAgentTools';
import { SessionNotionDocs } from './cockpit/sessionNotion';
import { readNotionDocs } from './cockpit/notionBrief';
import { NotionApiError } from './notionService';
import type { NotionDocContent, NotionDocsService } from './notionDocs';

const PAGE = '1a2b3c4d-5e6f-47a8-b9c0-d1e2f3a4b5c6';

const doc = (pageId: string, title: string): NotionDocContent => ({
  pageId,
  title,
  url: `https://www.notion.so/${pageId.replace(/-/g, '')}`,
  markdown: `Body of ${title}`,
  truncated: false,
  assets: [],
  childPages: [{ pageId: PAGE, title: 'Child', url: 'https://www.notion.so/child' }],
  lastEditedAt: null,
});

function fakeDocs(pages: Record<string, NotionDocContent>): NotionDocsService {
  return {
    read: async (id: string) => {
      const d = pages[id];
      if (!d) throw new NotionApiError('not_found', 404, `/pages/${id}`);
      return d;
    },
    search: async () => [],
  } as unknown as NotionDocsService;
}

function setup(pages: Record<string, NotionDocContent> = { [PAGE]: doc(PAGE, 'Login spec') }) {
  let saved: unknown;
  const sessionDocs = new SessionNotionDocs({ load: () => saved, save: (v) => (saved = v) });
  const tools = new NotionAgentTools({
    docs: fakeDocs(pages),
    sessionDocs,
    connected: () => true,
    relayUrl: 'http://127.0.0.1:3000',
    liveSessions: async () => ['s1'],
  });
  const profile = tools.profileFor()!;
  tools.bind(profile.token, 's1');
  return { tools, token: profile.token, sessionDocs };
}

describe('NotionAgentTools', () => {
  it('refuses every call until the session has a Notion doc', async () => {
    const { tools, token } = setup();
    const r = await tools.call(token, 'get_page', { page: PAGE });
    expect(r.isError).toBe(true);
    expect(JSON.stringify(r.content)).toContain('no Notion doc');
  });

  it('reads a doc by label once the session has one', async () => {
    const { tools, token, sessionDocs } = setup();
    sessionDocs.add('s1', [
      { label: 'spec', pageId: PAGE, title: 'Login spec', url: 'u', auto: true, path: '/tmp/x.md' },
    ]);
    const r = await tools.call(token, 'get_page', { page: '@notion:spec' });
    expect(r.isError).toBeUndefined();
    const text = JSON.stringify(r.content);
    expect(text).toContain('Body of Login spec');
    expect(text).toContain('Sub-pages');
    const unknown = await tools.call(token, 'get_page', { page: '@notion:nope' });
    expect(unknown.isError).toBe(true);
  });

  it('hands a long page over in parts, and one section by its heading', async () => {
    const long = doc(PAGE, 'API contract');
    const filler = Array.from({ length: 1500 }, (_, i) => `line ${i} of the general part`).join(
      '\n',
    );
    long.markdown = `## General\n${filler}\n## Port Area (CRD-36277)\nGET /port-areas returns the list.\n## Vessels\nmore`;
    const { tools, token, sessionDocs } = setup({ [PAGE]: long });
    sessionDocs.add('s1', [
      {
        label: 'api',
        pageId: PAGE,
        title: 'API contract',
        url: 'u',
        auto: true,
        path: '/tmp/x.md',
      },
    ]);
    const first = JSON.stringify(
      (await tools.call(token, 'get_page', { page: '@notion:api' })).content,
    );
    expect(first).toContain('Port Area (CRD-36277)');
    expect(first).toContain('offset=');
    const section = await tools.call(token, 'get_page', {
      page: '@notion:api',
      section: 'port area',
    });
    const text = JSON.stringify(section.content);
    expect(text).toContain('GET /port-areas returns the list.');
    expect(text).not.toContain('line 3 of the general part');
    expect(text).toContain('End of section');
    const missing = await tools.call(token, 'get_page', { page: '@notion:api', section: 'nope' });
    expect(missing.isError).toBe(true);
  });

  it('is not offered when Notion is not connected', () => {
    const tools = new NotionAgentTools({
      docs: fakeDocs({}),
      sessionDocs: new SessionNotionDocs({ load: () => undefined, save: () => {} }),
      connected: () => false,
      relayUrl: 'http://127.0.0.1:3000',
      liveSessions: async () => [],
    });
    expect(tools.profileFor()).toBeNull();
  });
});

describe('readNotionDocs', () => {
  it('stops with the label of a doc Notion cannot see', async () => {
    await expect(
      readNotionDocs(fakeDocs({}), [{ pageId: PAGE, url: PAGE, label: 'prd', auto: false }], null),
    ).rejects.toMatchObject({ code: 'notion_doc_unreadable', details: { label: 'prd' } });
  });

  it('refuses an @notion label no doc has', async () => {
    await expect(
      readNotionDocs(
        fakeDocs({ [PAGE]: doc(PAGE, 'Spec') }),
        [{ pageId: PAGE, url: PAGE, label: 'spec', auto: true }],
        'Follow @notion:spec and @notion:other',
      ),
    ).rejects.toMatchObject({ code: 'unknown_notion_label' });
  });

  it('reads each page once and keeps the given labels', async () => {
    const r = await readNotionDocs(
      fakeDocs({ [PAGE]: doc(PAGE, 'Spec') }),
      [
        { pageId: PAGE, url: PAGE, label: 'spec', auto: false },
        { pageId: PAGE, url: `https://notion.so/${PAGE}`, label: 'again', auto: true },
      ],
      'see @notion:spec',
    );
    expect(r.map((t) => t.label)).toEqual(['spec']);
  });
});
