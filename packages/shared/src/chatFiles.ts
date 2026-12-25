import { z } from 'zod';

/**
 * Files sent with a question in an AI chat (thread Ask AI, Code Review Explain, Create MR chat). They stay in Relay's
 * data folder, never on GitLab: `POST /api/chat-files` saves them and returns refs, the chat request carries the refs,
 * and the server reads the files for the AI (images as images, text files into the prompt).
 */

export const CHAT_FILES_MAX = 10;
export const CHAT_FILE_MAX_BYTES = 5 * 1024 * 1024;

export const ChatFileIdSchema = z.string().regex(/^[a-f0-9]{24}$/);

export const ChatFileRefSchema = z
  .object({
    id: ChatFileIdSchema,
    name: z.string().min(1).max(255),
    /** `image`: sent to the AI as an image (agents that read them). `text`: read into the prompt. */
    kind: z.enum(['image', 'text']),
    size: z.number().int().min(0),
  })
  .strict();
export type ChatFileRef = z.infer<typeof ChatFileRefSchema>;

export const ChatFilesSchema = z.array(ChatFileRefSchema).max(CHAT_FILES_MAX);

/** `POST /api/chat-files`: base64 files (the API takes no multipart). */
export const ChatFilesUploadSchema = z
  .object({
    files: z
      .array(
        z
          .object({
            name: z.string().min(1).max(255),
            dataBase64: z.string().min(1).max(7_000_000),
          })
          .strict(),
      )
      .min(1)
      .max(CHAT_FILES_MAX),
  })
  .strict();
export type ChatFilesUpload = z.infer<typeof ChatFilesUploadSchema>;

export interface ChatFilesUploadResult {
  files: ChatFileRef[];
}

/**
 * What the chat request says about images. `skipImages`: the picked agent cannot read them (or the user chose
 * "continue anyway" / "continue with notes"), so only their names go to the AI.
 */
export const ChatFilesFieldsSchema = z.object({
  files: ChatFilesSchema.optional(),
  skipImages: z.boolean().optional(),
});
