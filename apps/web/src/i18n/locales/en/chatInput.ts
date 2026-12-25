/** The AI chat boxes (thread Ask AI, Code Review Explain, Create MR chat): files, length, agents that cannot see images. */
export const chatInput = {
  filesHint:
    'Images and text files (logs, Markdown, JSON, code) · {{count}} max, 5 MB each · stay in Relay',
  dropHint: 'Images and text files stay in Relay; the AI reads them',
  notText: '{{name}}: the AI reads images and text files only (not PDF or other binary files).',
  length: '{{n}} / {{max}}',
  tooLong: 'Too long: {{max}} characters at most.',
  sending: 'Sending files…',
  send: 'Send',
  formatting: 'Formatting',
  mode: 'Message mode',
  write: 'Write',
  preview: 'Preview',
  nothingToPreview: 'Nothing to preview.',
  moreOptions: 'More options',
  cancel: 'Cancel',
  sendingLabel: 'Sending…',
  uploadFailed: 'Image upload failed',
  sendFailed: 'Sending failed',
  hint: 'Markdown · paste or drop images and text files · {{send}}',
  fileGone: 'This file is no longer available.',
  openFile: 'Open {{name}}',
  noImagesHint:
    '{{agent}} cannot see images: it will get their names only. Claude and Codex can read them.',
  noImages: {
    title: '{{agent}} cannot see images',
    body_one:
      'This message has an image, and {{agent}} only gets its name. Describe it, send it anyway, or let Claude answer this one.',
    body_other:
      'This message has {{count}} images, and {{agent}} only gets their names. Describe them, send anyway, or let Claude answer this one.',
    notesLabel: 'What {{name}} shows',
    notesPlaceholder: 'Describe the image: what matters in it for this question…',
    withNotes: 'Continue with notes',
    anyway: 'Continue anyway',
    switchClaude: 'Answer with Claude',
    cancel: 'Cancel',
    notesBlock: 'About the attached images (the agent cannot see them):',
  },
};
