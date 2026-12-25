import {
  extractNotionMentions,
  notionLabelFor,
  type NotionDocLink,
  type SessionNotionDoc,
} from '@relay/shared';
import { ActionError } from '../actionError';
import {
  notionDocError,
  notionDocMarkdown,
  type NotionDocContent,
  type NotionDocsService,
} from '../notionDocs';

/** A Notion doc read for a start, with the label it goes by. */
export interface NotionDocTarget {
  label: string;
  auto: boolean;
  doc: NotionDocContent;
}

/**
 * Reads every doc of a brief before anything changes on disk: one that cannot be read stops the start with its label.
 * A `@notion:` label in the instructions that no doc has stops it too. Docs of the same page are read once.
 */
export async function readNotionDocs(
  docs: NotionDocsService | undefined,
  links: readonly NotionDocLink[],
  instructions: string | null,
): Promise<NotionDocTarget[]> {
  const named = extractNotionMentions(instructions ?? '');
  const out: NotionDocTarget[] = [];
  if (links.length && !docs) {
    throw new ActionError(409, 'notion_not_connected', 'Connect Notion in Settings first.');
  }
  for (const l of links) {
    if (out.some((t) => t.doc.pageId === l.pageId)) continue;
    let doc: NotionDocContent;
    try {
      doc = await docs!.read(l.pageId);
    } catch (e) {
      throw notionDocError(e, l.label);
    }
    // The label the dialog showed stays, so a mention typed next to it keeps pointing at this doc.
    const taken = out.map((t) => t.label);
    const label = taken.includes(l.label) ? notionLabelFor(l.label, taken) : l.label;
    out.push({ label, auto: l.auto, doc });
  }
  const unknown = named.filter((n) => !out.some((t) => t.label === n));
  if (unknown.length) {
    throw new ActionError(
      422,
      'unknown_notion_label',
      `${unknown.map((u) => `@notion:${u}`).join(', ')} is not one of the Notion docs${
        out.length ? ` (${out.map((t) => `@notion:${t.label}`).join(', ')})` : ''
      }.`,
      { unknown, known: out.map((t) => t.label) },
    );
  }
  return out;
}

/**
 * Saves each doc as `notion-<label>.md` plus its images and files next to the workspace. An image that cannot be
 * downloaded is reported, never thrown.
 */
export async function saveNotionDocs(
  docs: NotionDocsService,
  targets: readonly NotionDocTarget[],
  save: (name: string, dataBase64: string) => Promise<{ path: string }>,
): Promise<{
  attachments: { path: string; source: 'notion'; label: string }[];
  failed: string[];
  session: SessionNotionDoc[];
}> {
  const attachments: { path: string; source: 'notion'; label: string }[] = [];
  const failed: string[] = [];
  const session: SessionNotionDoc[] = [];
  for (const t of targets) {
    const where = `@notion:${t.label} "${t.doc.title || 'untitled'}"`;
    const dl = await docs.downloadAssets(t.doc, `notion-${t.label}`);
    const files: { ref: (typeof dl.ok)[number]['ref']; path: string }[] = [];
    for (const a of dl.ok) {
      try {
        const { path } = await save(a.name, a.dataBase64);
        files.push({ ref: a.ref, path });
      } catch (e) {
        failed.push(`${where} ${a.ref.kind} ${a.ref.n} (${(e as Error).message})`);
      }
    }
    const missing = dl.failed.map((f) => `[${f.ref.kind} ${f.ref.n}]`);
    for (const f of dl.failed) failed.push(`${where} ${f.ref.kind} ${f.ref.n} (${f.reason})`);
    const md = notionDocMarkdown(t.doc, t.label, files, missing);
    const { path } = await save(`notion-${t.label}.md`, Buffer.from(md).toString('base64'));
    attachments.push({ path, source: 'notion', label: `${where}: page as markdown` });
    for (const f of files) {
      attachments.push({
        path: f.path,
        source: 'notion',
        label: `${where}: [${f.ref.kind} ${f.ref.n}]`,
      });
    }
    session.push({
      label: t.label,
      pageId: t.doc.pageId,
      title: t.doc.title,
      url: t.doc.url,
      auto: t.auto,
      path,
    });
  }
  return { attachments, failed, session };
}
