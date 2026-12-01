import type { Messages } from '../../types';
import type { branches as en } from '../en/branches';

export const branches: Messages<typeof en> = {
  delete: {
    notYours: '<0>Ini bukan branch kamu.</0> Commit terakhirnya oleh {{author}}.',
    someoneElse: 'orang lain',
    unknownOwner: '<0>Relay tidak bisa memastikan pemilik branch ini.</0>',
    typeLocal: 'Ketik <0>{{name}}</0> untuk menghapusnya di Mac ini.',
    typeRemote: 'Ketik <0>{{name}}</0> untuk menghapusnya juga di origin, untuk semua orang.',
    typeAria: 'Ketik nama branch untuk konfirmasi',
    unmerged_one:
      '{{count}} commit tidak ada di branch lain, lokal maupun remote. Menghapus berarti hilang permanen.',
    unmerged_other:
      '{{count}} commit tidak ada di branch lain, lokal maupun remote. Menghapus berarti hilang permanen.',
    theWorktree: 'worktree',
    dirty_one: '{{count}} perubahan belum di-commit di {{name}} ikut hilang.',
    dirty_other: '{{count}} perubahan belum di-commit di {{name}} ikut hilang.',
    dirtyUnknown:
      'Relay tidak bisa membaca {{name}}: apa pun yang belum di-commit di sana ikut hilang.',
  },
  bulk: {
    others_one:
      'Kamu menghapus <0>{{count}}</0> branch yang di-push orang lain. Ketik <1>{{phrase}}</1> untuk lanjut.',
    others_other:
      'Kamu menghapus <0>{{count}}</0> branch yang di-push orang lain. Ketik <1>{{phrase}}</1> untuk lanjut.',
    othersRemote_one:
      'Kamu menghapus <0>{{count}}</0> branch yang di-push orang lain, juga di origin: mereka kehilangannya permanen. Ketik <1>{{phrase}}</1> untuk lanjut.',
    othersRemote_other:
      'Kamu menghapus <0>{{count}}</0> branch yang di-push orang lain, juga di origin: mereka kehilangannya permanen. Ketik <1>{{phrase}}</1> untuk lanjut.',
    phraseAria: 'Ketik frasa konfirmasi',
    needForce_one:
      '{{count}} perlu force: commit yang belum di-merge atau perubahan worktree yang belum di-commit hilang kalau lanjut.',
    needForce_other:
      '{{count}} perlu force: commit yang belum di-merge atau perubahan worktree yang belum di-commit hilang kalau lanjut.',
  },
};
