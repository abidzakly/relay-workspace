/** Release: the version update (staging alpha, prod patch), by merge request or straight on the branch. */
export const release = {
  loadingLatest: 'Loading the latest release…',
  flow: {
    label: 'How the version lands',
    mr: 'Merge request',
    mrHint:
      'Pushes a version branch and opens an MR into {{branch}}. It waits for your review before the merge.',
    direct: 'Commit on {{branch}}',
    directHint:
      'Commits the new version on {{branch}} itself and pushes it: no branch, no MR. A protected branch refuses this.',
    directPty: 'Committing on the branch needs the built-in engine. Choose it under Settings.',
  },
  preview: {
    reading: 'Reading the version file from GitLab…',
    commitsOn: 'Commits on',
  },
  protected: {
    title: '{{branch}} is protected',
    body: 'GitLab refused the direct push. The same version can go through a merge request instead.',
    switch: 'Use a merge request instead',
  },
};
