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
  next: {
    eyebrow: 'Up next',
    title: 'What to send next',
    summary_one: '{{count}} more branch of yours has no MR yet.',
    summary_other: '{{count}} more branches of yours have no MR yet.',
    loading: 'Looking for the next branch…',
    empty: 'Every branch of yours already has an MR. Nothing else is waiting.',
    error: 'Could not look for the next branch: {{error}}',
    truncated: 'Only the newest branches were checked. The Branches page lists the rest.',
    first: 'Start here',
    create: 'Create MR',
    open: 'Create MR for {{branch}}',
    reason: {
      stacked_on_created: 'Built on this branch',
      no_mr: 'No MR yet',
      parent_without_mr: 'Waiting on a parent',
    },
    why: {
      stacked_on_created:
        'Its commits sit on top of {{parent}}, which just got its MR. Send it now so the stack stays in order.',
      no_mr: 'Not part of a stack. It can get its MR any time.',
      parent_without_mr:
        'It is built on {{parent}}, which has no MR yet. Create MR will ask for that one first, so it comes last.',
    },
    commits_one: '{{count}} commit',
    commits_other: '{{count}} commits',
    started: 'Started {{when}}',
    startedTitle: 'First commit: {{date}}',
    noDate: 'start date unknown',
  },
  warnings: {
    parent_without_mr: 'Parent {{branches}} has no MR yet: create the parent MR first.',
    stack_parent_open: 'Stacked on {{mrs}}: merge one at a time, parent first.',
    no_notion_url: 'No Notion card has this Branch formula.',
    linkCard: 'Link a card',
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
