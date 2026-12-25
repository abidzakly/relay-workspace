import { describe, expect, it } from 'vitest';
import type { ReviewDiscussion } from '@relay/shared';
import { mrThreadsMarkdown, parseMrUrl } from './mrThreadsBrief';

describe('parseMrUrl', () => {
  it('reads the project and iid of an MR link, tab or anchor included', () => {
    expect(
      parseMrUrl('https://gitlab.example.com/Team/App/-/merge_requests/42/diffs#note_1'),
    ).toEqual({
      project: 'https://gitlab.example.com/team/app',
      iid: 42,
    });
    expect(parseMrUrl('https://gitlab.example.com/team/app/-/issues/42')).toBeNull();
    expect(parseMrUrl('not a url')).toBeNull();
  });
});

describe('mrThreadsMarkdown', () => {
  it('lists each thread with where, who, what, and the AI verdict when there is one', () => {
    const note = (author: string, body: string) => ({
      id: 1,
      author,
      body,
      createdAt: 0,
      unread: false,
    });
    const threads: ReviewDiscussion[] = [
      {
        id: 'd1',
        resolvable: true,
        resolved: false,
        notes: [note('budi', 'Rename this'), note('me', 'Why?')],
        position: { path: 'src/a.ts', oldPath: 'src/a.ts', newLine: 12, oldLine: null },
      },
      {
        id: 'd2',
        resolvable: true,
        resolved: false,
        notes: [note('sari', 'Add tests')],
        position: null,
      },
    ];
    const md = mrThreadsMarkdown({
      mr: {
        iid: 7,
        title: 'Login',
        sourceBranch: 'feat/login',
        targetBranch: 'main',
        webUrl: null,
      },
      threads,
      verdict: (id) =>
        id === 'd1'
          ? ({
              verdict: 'valid',
              summary: 'The name is misleading.',
              whatChanged: null,
              suggestedReply: 'Will rename.',
              generatedBy: { engine: 'claude', model: 'x' },
            } as never)
          : null,
    });
    expect(md).toContain('# MR !7 "Login": unresolved review threads');
    expect(md).toContain('## 1. src/a.ts:12');
    expect(md).toContain('**budi:** Rename this');
    expect(md).toContain('> AI verdict: Reviewer is right. The name is misleading.');
    expect(md).toContain('## 2. General comment');
  });
});
