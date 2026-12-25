import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatFileRef } from '@relay/shared';
import type { AttachFile } from '@/cockpit/attachments';

const post = vi.fn();
vi.mock('./api', () => ({ post: (...a: unknown[]) => post(...a) }));

const { repoMentions, uploadChatFilesWithMarks } = await import('./chatFilesApi');

const ref = (name: string): ChatFileRef => ({ id: name, name, kind: 'image' }) as ChatFileRef;
const attach = (name: string): AttachFile => ({
  id: name,
  file: new File(['x'], name, { type: 'text/plain' }),
  preview: null,
});

describe('repoMentions', () => {
  it('drops mentions of the files sent with the message', () => {
    expect(
      repoMentions(['src/a.ts', 'Screen-Shot.png', 'notes.md'], [ref('Screen Shot.png')]),
    ).toEqual(['src/a.ts', 'notes.md']);
  });
});

describe('uploadChatFilesWithMarks', () => {
  beforeEach(() => post.mockReset());

  it('sends nothing without files', async () => {
    expect(await uploadChatFilesWithMarks('hi', [])).toEqual({ text: 'hi', files: [] });
    expect(post).not.toHaveBeenCalled();
  });

  it('without marks, keeps the text and sends the files under their names', async () => {
    post.mockResolvedValue({ files: [ref('notes.md')] });
    const r = await uploadChatFilesWithMarks('look @notes.md', [attach('notes.md')]);
    expect(r).toEqual({ text: 'look @notes.md', files: [ref('notes.md')] });
    expect(post).toHaveBeenCalledWith('/api/chat-files', {
      files: [{ name: 'notes.md', dataBase64: expect.any(String) }],
    });
  });
});
