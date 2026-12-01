import type { Messages } from '../../types';
import type { review as en } from '../en/review';

export const review: Messages<typeof en> = {
  compare: {
    commits_one: '{{count}} commit',
    commits_other: '{{count}} commit',
    notIn: 'di {{to}} yang tidak ada di {{from}}',
  },
  scope: {
    own: 'Hanya perubahan branch ini, di atas parent-nya <0>{{parent}}</0>.',
    full: 'Diff penuh terhadap <0>{{base}}</0>, termasuk parent <1>{{parent}}</1>.',
    showFull: 'Tampilkan diff penuh',
    showOwn: 'Hanya perubahan branch ini',
    commentHint:
      'Komentar baru hanya bisa di baris yang ditambahkan. Beralih ke diff penuh untuk berkomentar di baris lain.',
  },
};
