import type { ChatFileRef, ChatFilesUploadResult } from '@relay/shared';
import { toAttachments, type AttachFile } from '@/cockpit/attachments';
import { withMarks } from '@/cockpit/marks';
import { attachToken } from '@/components/mention/mentionParse';
import { post } from './api';

/**
 * Files sent with an AI chat question (thread Ask AI, Code Review Explain, Create MR chat): saved in Relay's data folder
 * by `POST /api/chat-files` (never GitLab), then referred to by id in the chat request.
 */
export async function uploadChatFiles(files: readonly AttachFile[]): Promise<ChatFileRef[]> {
  if (files.length === 0) return [];
  const r = await post<ChatFilesUploadResult>('/api/chat-files', {
    files: await toAttachments(files),
  });
  return r.files;
}

/**
 * A question with its files, as the AI chats send it: each marked image also gets its labelled `-marked.png` copy, and
 * the marks' legend goes under the text (`withMarks`, as in the cockpit). Without marks the text is unchanged.
 */
export async function uploadChatFilesWithMarks(
  text: string,
  files: readonly AttachFile[],
): Promise<{ text: string; files: ChatFileRef[] }> {
  if (files.length === 0) return { text, files: [] };
  const out = await withMarks(text, files);
  const r = await post<ChatFilesUploadResult>('/api/chat-files', { files: out.attachments });
  return { text: out.text, files: r.files };
}

/** `@` mentions minus the ones naming a file sent with the message (those are not repo files to read). */
export const repoMentions = (
  mentions: readonly string[],
  files: readonly ChatFileRef[],
): string[] => {
  const sent = new Set(files.map((f) => attachToken(f.name)));
  return mentions.filter((m) => !sent.has(m));
};

/** Where a saved chat file is read back (image thumbnails, opening a text file). */
export const chatFileUrl = (id: string) => `/api/chat-files/${id}`;

/** A NUL byte in the first 8 KB: a binary file (PDF, archive…) the AI cannot read as text. */
export async function looksBinary(file: File): Promise<boolean> {
  try {
    const head = new Uint8Array(await file.slice(0, 8192).arrayBuffer());
    return head.includes(0);
  } catch {
    return false;
  }
}

/** The images among attached files (shown to agents that read them). */
export const attachedImages = (files: readonly AttachFile[]): AttachFile[] =>
  files.filter((f) => f.file.type.startsWith('image/'));

/** A saved chat file as a browser `File` again (Change this… → Propose changes). Null when it is gone. */
export async function chatFileAsFile(ref: ChatFileRef): Promise<File | null> {
  try {
    const res = await fetch(chatFileUrl(ref.id), { credentials: 'same-origin' });
    if (!res.ok) return null;
    const blob = await res.blob();
    return new File([blob], ref.name, { type: blob.type });
  } catch {
    return null;
  }
}
