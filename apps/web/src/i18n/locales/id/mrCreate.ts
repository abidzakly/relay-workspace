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
  next: {
    eyebrow: 'Selanjutnya',
    title: 'Yang perlu dikirim berikutnya',
    summary_one: '{{count}} branch kamu lainnya belum punya MR.',
    summary_other: '{{count}} branch kamu lainnya belum punya MR.',
    loading: 'Mencari branch berikutnya…',
    empty: 'Semua branch kamu sudah punya MR. Tidak ada yang menunggu.',
    error: 'Gagal mencari branch berikutnya: {{error}}',
    truncated: 'Hanya branch terbaru yang dicek. Sisanya ada di halaman Branches.',
    first: 'Mulai dari sini',
    create: 'Buat MR',
    open: 'Buat MR untuk {{branch}}',
    reason: {
      stacked_on_created: 'Dibangun di atas branch ini',
      no_mr: 'Belum ada MR',
      parent_without_mr: 'Menunggu parent',
    },
    why: {
      stacked_on_created:
        'Commit-nya ada di atas {{parent}}, yang baru saja dibuatkan MR. Kirim sekarang supaya urutan stack tetap rapi.',
      no_mr: 'Tidak termasuk stack. Bisa dibuatkan MR kapan saja.',
      parent_without_mr:
        'Dibangun di atas {{parent}}, yang belum punya MR. Create MR akan meminta MR parent itu dulu, jadi ditaruh paling akhir.',
    },
    commits_one: '{{count}} commit',
    commits_other: '{{count}} commit',
    started: 'Dimulai {{when}}',
    startedTitle: 'Commit pertama: {{date}}',
    noDate: 'tanggal mulai tidak diketahui',
  },
  warnings: {
    parent_without_mr: 'Parent {{branches}} belum punya MR: buat MR parent dulu.',
    stack_parent_open: 'Ditumpuk di atas {{mrs}}: merge satu per satu, parent dulu.',
    no_notion_url: 'Tidak ada kartu Notion dengan formula Branch ini.',
    linkCard: 'Tautkan kartu',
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
