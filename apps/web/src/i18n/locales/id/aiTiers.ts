import type { Messages } from '../../types';
import type { aiTiers as en } from '../en/aiTiers';

export const aiTiers: Messages<typeof en> = {
  card: {
    title: 'Mesin AI',
    checkConnection: 'Cek koneksi',
  },
  engines: {
    claude_cli: 'Claude CLI',
    anthropic_api: 'Anthropic API',
    cursor_cli: 'Cursor CLI',
    antigravity_cli: 'Antigravity CLI',
    codex_cli: 'Codex CLI',
    hermes_cli: 'Hermes Agent',
    zai_api: 'GLM (Z.ai)',
    deepseek_api: 'DeepSeek',
    compat_api: 'API kustom',
  },
  block: {
    title: 'Tier fitur',
    hint: 'Atur model dan effort sekali per tier untuk tiap agent. Mesin mana pun yang menjawab, termasuk cadangan setelah batas pemakaian habis, memakai pilihanmu untuk tier itu. Kalau kosong, dipakai bawaan.',
  },
  tier: {
    light: 'Ringan',
    medium: 'Sedang',
    heavy: 'Berat',
  },
  tierHint: {
    light: 'Teks cepat: ringkasan, teks MR, penjelasan. Bawaan: Haiku, effort low.',
    medium: 'Jawaban lebih dalam dan prompt untuk agent. Bawaan: Opus, effort medium.',
    heavy:
      'Pekerjaan paling berat, layak diberi model lebih besar atau effort lebih tinggi. Bawaan: sama dengan Sedang sampai kamu memilih.',
  },
  layout: {
    label: 'Tata letak',
    cards: 'Kartu',
    matrix: 'Matriks',
    tabs: 'Tab',
    stored: 'Tata letak hanya disimpan di browser ini.',
  },
  agent: 'Agent',
  features: 'Fitur',
  noFeatures: 'Belum ada fitur di tier ini.',
  noEngines: 'Belum ada mesin yang aktif dan tersedia. Siapkan satu di Jawaban cepat di atas.',
  moveTo: 'Tier untuk {{name}}',
  modelOf: 'Model {{tier}} untuk {{agent}}',
  effortOf: 'Effort {{tier}} untuk {{agent}}',
  effortAuto: 'Effort: otomatis',
  builtInDefault: 'Bawaan',
  agentDefault: 'Bawaan CLI',
  apiModel: 'Model dari Model API',
  cursorEffort: 'Effort sudah bagian dari model Cursor.',
  sameAsClaude: 'Kalau kosong, memakai pilihan Claude CLI.',
  suggest: {
    title: 'Disarankan untuk Berat',
    hint: 'Fitur ini menggerakkan perubahan kode oleh agent atau menimbang banyak perubahan sekaligus, jadi model yang lebih kuat paling terasa di sini.',
    applyAll: 'Pindahkan semua ke Berat',
    move: 'Pindahkan ke Berat',
    dismiss: 'Sembunyikan saran',
    why: {
      'propose-change':
        'Menulis prompt yang diikuti coding agent untuk mengubah kodemu. Prompt yang lemah berarti perubahan yang salah.',
      'request-change-batch':
        'Menggabungkan semua catatan review jadi satu prompt agent. Banyak catatan sekaligus butuh penalaran lebih.',
      'stack-suggest':
        'Membaca beberapa kartu dan branch untuk menentukan mana yang dibangun di atas mana. Urutan salah merusak stack.',
    },
  },
  advanced: {
    title: 'Pengaturan per fitur',
    hintNone:
      'Semua fitur mengikuti tiernya. Buka satu fitur untuk memberinya agent, model, atau effort sendiri.',
    hint_one: '{{count}} fitur punya pengaturan sendiri. Buka barisnya untuk mengubah.',
    hint_other: '{{count}} fitur punya pengaturan sendiri. Buka barisnya untuk mengubah.',
    legacyLabel: 'Default lama',
    legacyHint:
      'Dari sebelum ada tier: berlaku untuk fitur tanpa pilihan sendiri, kalau tiernya belum punya pilihan.',
    usesTier: 'ikut tiernya',
    reset: 'Atur ulang',
    agentOf: 'Agent {{name}}',
    modelOfFeature: 'Model {{name}}',
    effortOfFeature: 'Effort {{name}}',
    automatic: 'Otomatis',
    effortSummary: 'effort {{effort}}',
  },
  groups: {
    reviewDeck: 'Review Deck',
    createMr: 'Buat MR',
    cockpit: 'Cockpit',
    bulkStart: 'Mulai massal',
    mrInbox: 'MR Inbox',
    mrThreads: 'Thread MR',
    builds: 'Builds',
    testBench: 'Test Bench',
    meetings: 'Meetings',
    codeReview: 'Code Review',
  },
  feature: {
    triage: { label: 'Triase', hint: 'Memilah hunk jadi sepele, normal, dan kritis.' },
    'quiz-cards': {
      label: 'Kartu kuis',
      hint: 'Pertanyaan yang memastikan kamu paham sebuah perubahan.',
    },
    'explain-hunk': { label: 'Jelaskan hunk', hint: '"Jelaskan" pada sebuah hunk.' },
    'grade-teachback': { label: 'Nilai jawabanku', hint: 'Menilai penjelasanmu sendiri.' },
    'request-change': {
      label: 'Minta perubahan',
      hint: 'Prompt yang dikirim ke coding agent untuk satu catatan.',
    },
    'request-change-batch': {
      label: 'Minta perubahan (sekaligus)',
      hint: 'Satu prompt untuk semua catatan sekaligus.',
    },
    'mr-summary': { label: 'Ringkasan MR', hint: 'Ringkasan di layar konfirmasi.' },
    'mr-chat': { label: 'Chat MR', hint: 'Menjawab pertanyaanmu tentang MR.' },
    'turn-summary': {
      label: 'Ringkasan giliran agent',
      hint: 'Notifikasi ponsel setelah agent selesai satu giliran.',
    },
    'chat-title': {
      label: 'Nama chat',
      hint: 'Memberi nama chat Cockpit baru dari pesan pertamanya.',
    },
    'mode-suggest': {
      label: 'Saran mode',
      hint: 'Menyarankan Chat, Izinkan semua, Rencana dulu, atau Tanya saya dulu saat aturan tidak bisa memutuskan.',
    },
    'chat-keypoints': {
      label: 'Poin penting chat',
      hint: 'Mendaftar topik, keputusan, hal yang masih terbuka dan temuan di chat Cockpit.',
    },
    'session-digest': {
      label: 'Ringkasan sesi',
      hint: 'Meringkas sesi yang di-@mention oleh pesan lain.',
    },
    'chat-topic-summary': {
      label: 'Ringkasan poin penting',
      hint: 'Meringkas bagian chat di balik satu poin penting.',
    },
    'base-suggest': {
      label: 'Saran base branch',
      hint: 'Memilih base untuk branch kartu baru.',
    },
    'stack-suggest': {
      label: 'Saran urutan kartu',
      hint: '"Analisis urutan dengan AI" menautkan kartu yang saling bergantung.',
    },
    'mr-order': {
      label: 'Urutan merge MR',
      hint: '"Urutan merge" di MR Inbox menyarankan urutan merge MR terbuka satu repo.',
    },
    'explain-thread': {
      label: 'Jelaskan komentar review',
      hint: '"Tanya AI" pada komentar reviewer (penjelasan pertama).',
    },
    'explain-thread-chat': {
      label: 'Tanya AI tentang komentar review (chat)',
      hint: 'Pertanyaan lanjutan setelah "Tanya AI" menjelaskan komentar.',
    },
    'build-diagnose': {
      label: 'Analisis build gagal',
      hint: '"Analisis dengan AI" pada build gagal: penyebab, lokasinya, dan langkah berikutnya.',
    },
    'build-diagnose-chat': {
      label: 'Tanya AI tentang build gagal (chat)',
      hint: 'Pertanyaan lanjutan setelah "Analisis dengan AI".',
    },
    'build-resolve-conflict': {
      label: 'Selesaikan konflik QA preview',
      hint: '"Perbaiki dengan AI & ulangi": menyelesaikan konflik merge hanya di dalam preview.',
    },
    'build-fix-edits': {
      label: 'Perbaiki build gagal (patch)',
      hint: 'Menulis perbaikan kode kecil untuk build gagal, ditampilkan sebelum ada yang berubah.',
    },
    'test-log-finding': {
      label: 'Temuan dari error log aplikasi',
      hint: 'Menyusun draf temuan dari error yang dicatat aplikasi yang sedang berjalan.',
    },
    'meeting-import': {
      label: 'Impor meeting',
      hint: '"Impor" membaca screenshot atau teks menjadi meeting.',
    },
    'meeting-quick': {
      label: 'Jelaskan meeting',
      hint: '"Jelaskan" di New mengubah satu kalimat menjadi form Jadwalkan yang sudah terisi.',
    },
    'meeting-agenda': {
      label: 'Agenda meeting',
      hint: '"Draf agenda" menulis catatan yang dilihat tamu.',
    },
    'meeting-message': {
      label: 'Pesan meeting',
      hint: '"Tulis pesan": telat, tidak bisa hadir, atau minta pindah jadwal.',
    },
    'meeting-brief': {
      label: 'Brief meeting',
      hint: '"Brief" merangkum MR, kartu, dan catatan sebelumnya yang terkait jadi beberapa poin.',
    },
    'meeting-followup': {
      label: 'Tindak lanjut meeting',
      hint: '"Tindak lanjut" mengubah catatan jadi ringkasan, keputusan, tugas, dan e-mail.',
    },
    'meeting-day': {
      label: 'Ringkasan hari',
      hint: 'Push pagi tentang meeting hari itu.',
    },
    'commit-message': {
      label: 'Pesan commit',
      hint: 'Menulis pesan saat kamu meng-commit perubahan yang belum di-commit.',
    },
    'explain-change-chat': {
      label: 'Jelaskan perubahan file (chat)',
      hint: '"Jelaskan" pada sebuah file, dengan pertanyaan lanjutan.',
    },
    'propose-change': {
      label: 'Usulkan perubahan',
      hint: 'Prompt agent untuk perubahan pada satu file atau seluruh branch.',
    },
  },
};
