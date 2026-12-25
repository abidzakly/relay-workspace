/** Review deck (`/review/:source/:id/deck`). */
export const deck = {
  loading: {
    diff: 'Reading the diff…',
    cards: 'Cutting it into cards…',
    triage: 'The AI is triaging each card…',
    quiz: 'Writing the quiz…',
    shuffle: 'Shuffling the deck…',
    long: 'Still at it, this is a big diff…',
    note: 'The first build of a deck takes about a minute; after that it opens at once.',
  },
  base: {
    parent: 'Only this branch: on top of {{ref}}',
    full: 'Full diff vs {{ref}}',
    unchecked: 'Full diff vs {{ref}} (the stack parent could not be checked)',
  },
  /** Who made the triage and the quiz, under the deck: `who` is "Claude Code · Haiku 5.5 · low effort". */
  aiBy: {
    triage: 'Triage by {{who}}',
    quiz: 'Quiz by {{who}}',
  },
  banner: {
    rewritten:
      'The branch history was rewritten (force-push), so this deck was rebuilt from scratch.',
    truncated: 'GitLab truncated the diff: some files are not in the deck.',
  },
  rebuild: {
    title: 'Rebuild this deck from the current diff?',
    description: 'Cards, progress and notes of this deck are discarded.',
    action: 'Rebuild',
  },
  skip: {
    button: 'Skip review',
    title:
      'Skip the rest of this review and continue to Create MR (the reason goes to the audit log)',
    dialogTitle: 'Skip review',
    description:
      'The MR is created without a finished deck. The reason is written to the audit log, the same as a skip in Create MR.',
    reasonLabel: 'Reason for skipping the review',
    placeholder: 'Why is the review skipped?',
    minHint_one: 'At least {{count}} character.',
    minHint_other: 'At least {{count}} characters.',
    cancel: 'Cancel',
    continue: 'Continue to Create MR',
  },
  issue: {
    title: 'Mark an issue',
    tapLines: 'Tap line numbers to mark them (optional).',
    placeholder: 'What is wrong? What should change?',
    dropTitle: 'Drop a file',
    dropHint:
      'Type @ to mention a file. Drop or paste any file (image, Markdown, PDF, log) to add its path.',
    uploading: 'Saving the file…',
    save: 'Save for later',
    send: 'Send to the agent now',
    prompt: 'Create a prompt for the agent',
  },
};
