/** Review deck (`/review/:source/:id/deck`). */
export const deck = {
  base: {
    parent: 'Only this branch: on top of {{ref}}',
    full: 'Full diff vs {{ref}}',
    unchecked: 'Full diff vs {{ref}} (the stack parent could not be checked)',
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
};
