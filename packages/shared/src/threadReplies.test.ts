import { describe, expect, it } from 'vitest';
import { parseThreadReplies, threadRepliesInstruction } from './threadReplies';

const A = 'a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0';
const B = 'b1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0';

const answer = (json: string) =>
  `Done. Summary below.\n\n| # | reply |\n|---|---|\n| 1 | ok |\n\n\`\`\`relay-replies\n${json}\n\`\`\``;

describe('parseThreadReplies', () => {
  it('reads the drafts and takes the block out of the text', () => {
    const r = parseThreadReplies(
      answer(
        JSON.stringify([
          {
            thread: 1,
            discussion: A,
            reviewer: 'budi',
            commit: 'b56d7a4c',
            reply: ' Udah ya mas. ',
          },
          { thread: 2, discussion: B, commit: null, reply: 'Already done in 1234abc.' },
        ]),
      ),
    );
    expect(r.drafts).toEqual([
      { thread: 1, discussion: A, reviewer: 'budi', commit: 'b56d7a4c', reply: 'Udah ya mas.' },
      { thread: 2, discussion: B, commit: null, reply: 'Already done in 1234abc.' },
    ]);
    expect(r.rest).not.toContain('relay-replies');
    expect(r.rest).toContain('| 1 | ok |');
  });

  it('drops entries that do not fit and duplicates', () => {
    const r = parseThreadReplies(
      answer(
        JSON.stringify([
          { thread: 1, discussion: 'not-an-id', reply: 'x' },
          { thread: 2, discussion: A, reply: '   ' },
          { thread: 3, discussion: B, reply: 'ok' },
          { thread: 4, discussion: B, reply: 'again' },
        ]),
      ),
    );
    expect(r.drafts.map((d) => d.thread)).toEqual([3]);
  });

  it('gives no drafts for broken JSON, and still hides the block', () => {
    const r = parseThreadReplies(answer('[{"thread": 1,'));
    expect(r.drafts).toEqual([]);
    expect(r.rest).toBe('Done. Summary below.\n\n| # | reply |\n|---|---|\n| 1 | ok |');
  });

  it('hides a block that is still streaming', () => {
    const r = parseThreadReplies('Done.\n\n```relay-replies\n[{"thread": 1, "disc');
    expect(r).toEqual({ drafts: [], rest: 'Done.' });
  });

  it('leaves other text alone', () => {
    expect(parseThreadReplies('```ts\nconst a = 1;\n```')).toEqual({
      drafts: [],
      rest: '```ts\nconst a = 1;\n```',
    });
  });
});

describe('threadRepliesInstruction', () => {
  it('names the fence and every discussion id', () => {
    const s = threadRepliesInstruction([
      { n: 1, id: A },
      { n: 2, id: B },
    ]);
    expect(s).toContain('```relay-replies');
    expect(s).toContain(`"discussion": "${A}"`);
    expect(s).toContain(`"thread": 2, "discussion": "${B}"`);
    expect(s).toContain('EVERY thread');
  });
});
