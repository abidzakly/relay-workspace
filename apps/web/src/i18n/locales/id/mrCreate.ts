import type { Messages } from '../../types';
import type { mrCreate as en } from '../en/mrCreate';

export const mrCreate: Messages<typeof en> = {
  commits: {
    field: 'Commit',
    show_one: 'Lihat {{count}} commit',
    show_other: 'Lihat {{count}} commit',
    hide: 'Sembunyikan commit',
    none: 'GitLab belum menampilkan commit untuk branch ini.',
    more_one: '… dan {{count}} lagi',
    more_other: '… dan {{count}} lagi',
    message: 'Pesan lengkap',
  },
  squash: {
    title_one: 'Branch ini punya {{count}} commit, dan ada branch lain yang dibangun di atasnya',
    title_other: 'Branch ini punya {{count}} commit, dan ada branch lain yang dibangun di atasnya',
    intro:
      'Create MR menggabungkan (squash) branch menjadi satu commit dulu. Squash mengubah commit yang menjadi dasar branch di bawah ini, jadi MR belum dibuat. Pilih cara melanjutkan.',
    commits: 'Commit di branch ini',
    children: 'Dibangun di atas branch ini',
    mr: 'MR !{{iid}}',
    noMr: 'belum ada MR',
    restack: 'Squash dan susun ulang',
    restackHint_one:
      'Squash menjadi 1 commit, lalu susun ulang {{count}} branch di atas pada commit itu (file sama, force-push dengan lease). Pilih ini kalau commit tambahan adalah kesalahan.',
    restackHint_other:
      'Squash menjadi 1 commit, lalu susun ulang {{count}} branch di atas pada commit itu (file sama, force-push dengan lease). Pilih ini kalau commit tambahan adalah kesalahan.',
    restackBlocked:
      '{{branch}} sudah punya MR !{{iid}}: menyusun ulang akan mengubah riwayat yang sedang direview.',
    keep_one: 'Biarkan {{count}} commit',
    keep_other: 'Biarkan {{count}} commit',
    keepHint:
      'Buat MR dengan commit apa adanya; tidak ada yang ditulis ulang. Pilih ini kalau branch memang butuh commit-commit itu.',
    cancel: 'Batal',
  },
};
