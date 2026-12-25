import { describe, expect, it } from 'vitest';
import type { ReviewDiscussion } from '@relay/shared';
import { threadsBatchPrompt } from './threadsPrompt';

const discussion = (id: string, body: string): ReviewDiscussion => ({
  id,
  resolvable: true,
  resolved: false,
  position: null,
  notes: [{ id: 1, author: 'budi', body, createdAt: 0, unread: false }],
});

const A = 'a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0';
const B = 'b1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0';

describe('threadsBatchPrompt', () => {
  const prompt = threadsBatchPrompt({
    mr: {
      iid: 185,
      title: 'Fuel report',
      sourceBranch: 'feat/x',
      targetBranch: 'main',
      webUrl: null,
    },
    threads: [
      {
        discussion: discussion(A, 'Use the engines from the backend'),
        code: null,
        attachments: [],
        failed: [],
      },
      { discussion: discussion(B, 'Rename this'), code: null, attachments: [], failed: [] },
    ],
    branchSynced: true,
    grill: false,
  });

  it('labels each thread with its discussion id', () => {
    expect(prompt).toContain(`## Thread 1 (discussion ${A})`);
    expect(prompt).toContain(`## Thread 2 (discussion ${B})`);
  });

  it('asks for the draft replies as a relay-replies block, one per thread', () => {
    expect(prompt).toContain('```relay-replies');
    expect(prompt).toContain(`{"thread": 1, "discussion": "${A}"`);
    expect(prompt).toContain(`{"thread": 2, "discussion": "${B}"`);
    expect(prompt).toContain('Do not post the replies yourself');
  });
});
