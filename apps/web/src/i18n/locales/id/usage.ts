import type { Messages } from '../../types';
import type { usage as en } from '../en/usage';

export const usage: Messages<typeof en> = {
  title: 'Batas pemakaian',
  description:
    'Sisa tiap paket AI, dibaca langsung dari mesinnya. Mesin yang tidak melaporkan pemakaian ditandai: Relay tidak pernah menebak angka.',
  loading: 'Membaca pemakaian…',
  loadError: 'Pemakaian tidak bisa dibaca: {{error}}',
  refresh: 'Muat ulang',
  updatedAgo: 'Diperbarui {{time}} lalu',
  updatedJustNow: 'Baru saja diperbarui',
  testEngines: 'Uji mesin',
  left: 'Sisa {{pct}}%',
  leftWord: 'tersisa',
  resetsIn: 'Reset dalam {{time}}',
  resetsUnknown: 'Waktu reset tidak dilaporkan',
  readAgo: 'Dibaca {{time}} lalu, dari sesi {{engine}} terakhir',
  plan: 'Paket {{plan}}',
  inUse: 'Dipakai',
  notInUse: 'Tidak dipakai',
  answering: 'Sedang menjawab',
  window: {
    '5h': 'Jendela 5 jam',
    weekly: 'Mingguan',
    weekly_opus: 'Mingguan · Opus',
    weekly_sonnet: 'Mingguan · Sonnet',
    monthly: 'Bulanan',
    custom: 'Jendela {{time}}',
  },
  pace: {
    marker: 'Waktu yang sudah lewat di jendela ini',
    ahead: 'Pemakaian lebih cepat dari jalannya waktu: bisa habis sebelum reset.',
    within: 'Masih sesuai laju: dengan kecepatan ini cukup sampai reset.',
  },
  cooling:
    'Baru saja gagal, sering karena batas habis. Relay menanyainya paling akhir sampai {{time}}.',
  noDataTitle: 'Tidak ada data pemakaian',
  reason: {
    signed_out: 'Belum masuk di komputer yang menjalankan agent.',
    expired:
      'Login yang tersimpan sudah kedaluwarsa. Jalankan Claude Code sekali untuk memperbaruinya.',
    no_sessions: 'Codex belum pernah dijalankan. Angka muncul setelah sesi pertamanya.',
    reset: 'Semua jendela sudah reset sejak Codex terakhir berjalan.',
    failed: 'Sumber pemakaian tidak menjawab. Coba lagi beberapa menit lagi.',
    no_source: 'Mesin ini tidak menyediakan data pemakaian yang bisa dibaca Relay.',
    api_key: 'Ditagih per pemakaian: tidak ada batas paket untuk dipantau.',
    old_agent: 'Host agent terlalu lama untuk fitur ini: jalankan ulang `pnpm agent`.',
  },
  openVendor: 'Buka halaman pemakaiannya',
  meterLabel: '{{engine}} {{window}}: sisa {{pct}}%',
  settingsLink: 'Pemakaian',
  settingsLinkLabel: 'Lihat batas pemakaian {{engine}}',
};
