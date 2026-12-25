import type { Messages } from '../../types';
import type { chatInput as en } from '../en/chatInput';

export const chatInput: Messages<typeof en> = {
  filesHint:
    'Gambar dan file teks (log, Markdown, JSON, kode) · maks. {{count}}, 5 MB per file · tetap di Relay',
  dropHint: 'Gambar dan file teks tetap di Relay; AI membacanya',
  notText: '{{name}}: AI hanya membaca gambar dan file teks (bukan PDF atau file biner lain).',
  length: '{{n}} / {{max}}',
  tooLong: 'Terlalu panjang: maksimal {{max}} karakter.',
  sending: 'Mengirim file…',
  send: 'Kirim',
  formatting: 'Format',
  mode: 'Mode pesan',
  write: 'Tulis',
  preview: 'Pratinjau',
  nothingToPreview: 'Tidak ada yang bisa dipratinjau.',
  moreOptions: 'Opsi lain',
  cancel: 'Batal',
  sendingLabel: 'Mengirim…',
  uploadFailed: 'Gagal mengunggah gambar',
  sendFailed: 'Gagal mengirim',
  hint: 'Markdown · tempel atau seret gambar dan file teks · {{send}}',
  fileGone: 'File ini sudah tidak tersedia.',
  openFile: 'Buka {{name}}',
  noImagesHint:
    '{{agent}} tidak bisa melihat gambar: ia hanya mendapat namanya. Claude dan Codex bisa membacanya.',
  noImages: {
    title: '{{agent}} tidak bisa melihat gambar',
    body_one:
      'Pesan ini berisi gambar, dan {{agent}} hanya mendapat namanya. Jelaskan gambarnya, kirim saja, atau biarkan Claude yang menjawab kali ini.',
    body_other:
      'Pesan ini berisi {{count}} gambar, dan {{agent}} hanya mendapat namanya. Jelaskan gambarnya, kirim saja, atau biarkan Claude yang menjawab kali ini.',
    notesLabel: 'Isi {{name}}',
    notesPlaceholder: 'Jelaskan gambarnya: apa yang penting untuk pertanyaan ini…',
    withNotes: 'Lanjut dengan catatan',
    anyway: 'Lanjut saja',
    switchClaude: 'Jawab dengan Claude',
    cancel: 'Batal',
    notesBlock: 'Tentang gambar yang dilampirkan (agent tidak bisa melihatnya):',
  },
};
