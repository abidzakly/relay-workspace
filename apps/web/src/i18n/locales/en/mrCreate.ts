/** Create MR: the branch's commit list, and the choice when the squash meets branches built on this one. */
export const mrCreate = {
  commits: {
    field: 'Commit',
    show_one: 'Show the {{count}} commit',
    show_other: 'Show the {{count}} commits',
    hide: 'Hide commits',
    none: 'GitLab shows no commits for this branch yet.',
    more_one: '… and {{count}} more',
    more_other: '… and {{count}} more',
    message: 'Full message',
  },
  squash: {
    title_one: 'This branch has {{count}} commit, and other branches are built on it',
    title_other: 'This branch has {{count}} commits, and other branches are built on it',
    intro:
      'Create MR squashes a branch to one commit first. Squashing changes the commit the branches below are built on, so the MR was not created yet. Choose how to go on.',
    commits: 'Commits on this branch',
    children: 'Built on this branch',
    mr: 'MR !{{iid}}',
    noMr: 'no MR yet',
    restack: 'Squash and restack',
    restackHint_one:
      'Squash to 1 commit, then rebuild the {{count}} branch above on it (same files, a force-push with lease). Pick this when the extra commits were a mistake.',
    restackHint_other:
      'Squash to 1 commit, then rebuild the {{count}} branches above on it (same files, a force-push with lease). Pick this when the extra commits were a mistake.',
    restackBlocked:
      '{{branch}} already has MR !{{iid}}: rebuilding it would change history under review.',
    keep_one: 'Keep {{count}} commit',
    keep_other: 'Keep {{count}} commits',
    keepHint:
      'Create the MR with the commits as they are; nothing is rewritten. Pick this when the branch needs them.',
    cancel: 'Cancel',
  },
};
