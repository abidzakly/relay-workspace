/** Code Review (`/review/:repo/mr/:iid`, `/review/:repo/compare`). */
export const review = {
  compare: {
    commits_one: '{{count}} commit',
    commits_other: '{{count}} commits',
    notIn: 'in {{to}} that are not in {{from}}',
  },
  scope: {
    own: "Only this branch's changes, on top of its parent <0>{{parent}}</0>.",
    full: 'Full diff against <0>{{base}}</0>, including the parent <1>{{parent}}</1>.',
    showFull: 'Show full diff',
    showOwn: "Only this branch's changes",
    commentHint:
      'New comments go on added lines here. Switch to the full diff to comment on other lines.',
  },
};
