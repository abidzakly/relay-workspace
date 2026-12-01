/** Branches page: the delete dialogs (one branch, or a selection). */
export const branches = {
  delete: {
    notYours: '<0>This isn’t your branch.</0> Its last commit is by {{author}}.',
    someoneElse: 'someone else',
    unknownOwner: '<0>Relay cannot tell whose branch this is.</0>',
    typeLocal: 'Type <0>{{name}}</0> to delete it on this Mac.',
    typeRemote: 'Type <0>{{name}}</0> to delete it on origin too, for everyone.',
    typeAria: 'Type the branch name to confirm',
    unmerged_one:
      '{{count}} commit is on no other branch, local or remote. Deleting loses it for good.',
    unmerged_other:
      '{{count}} commits are on no other branch, local or remote. Deleting loses them for good.',
    theWorktree: 'the worktree',
    dirty_one: '{{count}} uncommitted change in {{name}} will be lost with it.',
    dirty_other: '{{count}} uncommitted changes in {{name}} will be lost with it.',
    dirtyUnknown: 'Relay could not read {{name}}: whatever is uncommitted there is lost with it.',
  },
  bulk: {
    others_one:
      'You are deleting <0>{{count}}</0> branch that someone else pushed. Type <1>{{phrase}}</1> to go on.',
    others_other:
      'You are deleting <0>{{count}}</0> branches that someone else pushed. Type <1>{{phrase}}</1> to go on.',
    othersRemote_one:
      'You are deleting <0>{{count}}</0> branch that someone else pushed, on origin too: they lose it for good. Type <1>{{phrase}}</1> to go on.',
    othersRemote_other:
      'You are deleting <0>{{count}}</0> branches that someone else pushed, on origin too: they lose it for good. Type <1>{{phrase}}</1> to go on.',
    phraseAria: 'Type the confirmation phrase',
    needForce_one:
      '{{count}} needs force: unmerged commits or uncommitted worktree changes are lost if you go on.',
    needForce_other:
      '{{count}} need force: unmerged commits or uncommitted worktree changes are lost if you go on.',
  },
};
