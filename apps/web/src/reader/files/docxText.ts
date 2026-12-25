/**
 * A Word document's text as Markdown: mammoth reads the document's own structure (heading styles, lists, tables,
 * bold and italic) as HTML, and turndown writes that as Markdown. Images stay in the original view only: inlined they
 * would fill the Reader's text limit.
 */
export async function docxToMarkdown(data: ArrayBuffer): Promise<string> {
  const [{ default: mammoth }, { default: TurndownService }, gfm] = await Promise.all([
    import('mammoth'),
    import('turndown'),
    import('@joplin/turndown-plugin-gfm'),
  ]);
  const { value: html } = await mammoth.convertToHtml(
    { arrayBuffer: data },
    { convertImage: mammoth.images.imgElement(() => Promise.resolve({ src: '' })) },
  );
  const td = new TurndownService({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced',
    bulletListMarker: '-',
    emDelimiter: '*',
  });
  td.use(gfm.gfm);
  td.remove('img');
  // Word's empty anchors (bookmarks) would come out as empty links.
  td.addRule('emptyAnchor', {
    filter: (n) => n.nodeName === 'A' && !n.textContent?.trim(),
    replacement: () => '',
  });
  return td.turndown(html).trim() + '\n';
}
