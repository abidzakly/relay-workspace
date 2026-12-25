import type { Messages } from '../../types';
import type { notion as en } from '../en/notion';

/** Bahasa Indonesia: dokumen Notion untuk agen (dialog Start, Bulk start, composer chat Cockpit). */
export const notion: Messages<typeof en> = {
  docs: {
    label: 'Dokumen Notion (opsional)',
    placeholder: 'Link halaman Notion atau ID halaman',
    inputLabel: 'Link halaman Notion atau ID halaman',
    add: 'Tambah dokumen Notion',
    remove: 'Hapus dokumen Notion ini',
    search: 'Cari di Notion',
    hint: 'Relay membaca tiap halaman dengan koneksi Notion di Settings dan menyimpannya sebagai markdown, beserta gambarnya, untuk agen. Sub-halaman hanya didaftar, tidak dibaca. Maksimal {{max}} dokumen.',
    labelInput: 'Label dokumen Notion ini',
    labelPlaceholder: 'label (opsional)',
    labelPending: 'membaca…',
    labelHint:
      'Mention sebagai @notion:<label> di teks. Kalau kosong, Relay menamainya dari judul halaman (tanpa AI).',
    notNotion: 'Bukan link halaman Notion atau ID halaman: {{link}}',
    database: 'Ini database Notion. Pakai link salah satu halamannya.',
    badLabel: 'Label hanya memakai a-z, 0-9 dan tanda hubung, dan diawali huruf atau angka.',
    dupLabel: 'Dua dokumen memakai label ini: beri masing-masing label sendiri.',
    dupPage: 'Halaman ini sudah ada di daftar.',
    check: 'cek dokumen Notion',
    autoLabels: 'Label buatan Relay, untuk di-mention di teks: {{labels}}',
    found: 'Ditautkan di kartu:',
    foundAdd: 'Tambah {{title}}',
    untitled: 'Halaman tanpa judul',
  },
  picker: {
    title: 'Cari di Notion',
    placeholder: 'Cari judul halaman…',
    close: 'Tutup pencarian',
    loading: 'Mencari di Notion…',
    empty:
      'Halaman tidak ditemukan. Relay hanya melihat halaman yang dibagikan ke koneksi Notion-nya; tempel link-nya saja.',
    added: 'Ditambahkan',
    parentDatabase: 'baris database',
    parentPage: 'sub-halaman',
    parentWorkspace: 'halaman workspace',
  },
  chat: {
    attach: 'Lampirkan dokumen Notion',
    attachHint:
      'Cari di Notion atau tempel link halaman: Relay membacanya dan mengirimnya bersama pesanmu.',
    pasted_one: 'Ada halaman Notion yang ditautkan di pesanmu.',
    pasted_other: 'Ada {{count}} halaman Notion yang ditautkan di pesanmu.',
    attachPasted_one: 'Lampirkan',
    attachPasted_other: 'Lampirkan',
    dismiss: 'Biarkan sebagai link',
    attached: 'Dikirim bersama pesanmu:',
    removeDoc: 'Hapus {{label}}',
    labelsNote_one: 'Dokumen Notion sesi ini:',
    labelsNote_other: 'Dokumen Notion sesi ini:',
  },
};
