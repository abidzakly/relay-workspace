import type { Messages } from '../../types';
import type { deck as en } from '../en/deck';

export const deck: Messages<typeof en> = {
  loading: {
    diff: 'Membaca diff…',
    cards: 'Memotongnya jadi kartu…',
    triage: 'AI sedang memilah tiap kartu…',
    quiz: 'Menulis kuis…',
    shuffle: 'Mengocok deck…',
    long: 'Masih jalan, diff-nya besar…',
    note: 'Deck pertama kali dibuat sekitar satu menit; setelah itu langsung terbuka.',
  },
  base: {
    parent: 'Hanya branch ini: di atas {{ref}}',
    full: 'Diff penuh vs {{ref}}',
    unchecked: 'Diff penuh vs {{ref}} (parent stack tidak bisa dicek)',
  },
  aiBy: {
    triage: 'Triage oleh {{who}}',
    quiz: 'Kuis oleh {{who}}',
  },
  banner: {
    rewritten: 'Riwayat branch ditulis ulang (force-push), jadi deck ini dibangun ulang dari awal.',
    truncated: 'GitLab memotong diff: sebagian file tidak ada di deck.',
  },
  rebuild: {
    title: 'Bangun ulang deck ini dari diff sekarang?',
    description: 'Kartu, progres, dan catatan deck ini dibuang.',
    action: 'Bangun ulang',
  },
  skip: {
    button: 'Lewati review',
    title: 'Lewati sisa review ini dan lanjut ke Buat MR (alasannya dicatat di log audit)',
    dialogTitle: 'Lewati review',
    description:
      'MR dibuat tanpa deck yang selesai. Alasannya dicatat di log audit, sama seperti skip di Buat MR.',
    reasonLabel: 'Alasan melewati review',
    placeholder: 'Kenapa review dilewati?',
    minHint_one: 'Minimal {{count}} karakter.',
    minHint_other: 'Minimal {{count}} karakter.',
    cancel: 'Batal',
    continue: 'Lanjut ke Buat MR',
  },
  issue: {
    title: 'Tandai masalah',
    tapLines: 'Ketuk nomor baris untuk menandainya (opsional).',
    placeholder: 'Apa yang salah? Apa yang perlu diubah?',
    dropTitle: 'Lepas file',
    dropHint:
      'Ketik @ untuk mention file. Seret atau tempel file apa saja (gambar, Markdown, PDF, log) untuk menambahkan path-nya.',
    uploading: 'Menyimpan file…',
    save: 'Simpan untuk nanti',
    send: 'Kirim ke agen sekarang',
    prompt: 'Buat prompt untuk agen',
  },
};
