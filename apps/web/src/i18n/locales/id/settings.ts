import type { Messages } from '../../types';
import type { settings as en } from '../en/settings';

export const settings: Messages<typeof en> = {
  title: 'Pengaturan',
  searchLabel: 'Cari pengaturan',
  searchPlaceholder: 'Cari pengaturan  /',
  clearSearch: 'Hapus pencarian',
  tabsLabel: 'Grup pengaturan',
  expandAll: 'Buka semua',
  collapseAll: 'Lipat semua',
  loading: 'Memuat pengaturan…',
  loadError: 'Pengaturan tidak bisa dimuat',
  loadErrorHint:
    'Pastikan server berjalan (<0>pnpm dev</0>) dan <1>MASTER_KEY</1> sudah diisi di <2>.env</2>.',
  noMatch: 'Tidak ada pengaturan yang cocok dengan “{{query}}”.',
  notSet: 'Belum diisi: {{items}}',
  backupCard: {
    secretsHint:
      'Mati: token, secret webhook dan secret Release script tidak ikut, dan kamu isi lagi setelah restore. Login (Connect) tidak pernah keluar dari mesin ini. Nyala: semuanya disegel di file, dan hanya passphrase ini yang bisa membukanya. Passphrase tidak bisa dipulihkan.',
    alsoIncluded:
      'File ini juga menyimpan nilai Release script, folder di Workspaces dan preferensi browser ini (bahasa, tema, suara).',
    none: 'tidak ada',
    workspacesAdded: 'Workspace ditambahkan: {{names}}',
    workspacesSkippedTitle: 'Folder workspace tidak ada di sini',
    workspacesSkipped:
      '{{list}} tidak ditambahkan. Daftarkan di Workspaces setelah foldernya ada di mesin ini.',
    uiPrefs: 'Preferensi browser (bahasa, tema…): dipulihkan di browser ini',
    imported:
      'Config berhasil diimpor. Beberapa hal tidak pernah ikut di file (login, secret tanpa passphrase, key Drive, folder workspace yang tidak ada di sini, notifikasi browser ini); daftar di bawah menunjukkan apa yang masih kurang di sini.',
  },
  groups: {
    general: 'Umum',
    connections: 'Koneksi',
    repositories: 'Repo',
    planning: 'Perencanaan',
    data: 'Data',
    browser: 'Browser ini',
  },
  sections: {
    features: 'Fitur',
    safety: 'Keamanan & mesin',
    notifications: 'Notifikasi',
    gitlab: 'GitLab & URL publik',
    reviewer: 'Akses reviewer',
    notion: 'Notion',
    google: 'Google: Kalender & Drive',
    ai: 'Mesin AI',
    'ai-prompts': 'Prompt AI',
    repos: 'Repositori',
    workspaces: 'Workspace',
    scripts: 'Skrip rilis',
    webhooks: 'Kesehatan webhook',
    planning: 'Perencanaan',
    storage: 'Penyimpanan',
    backup: 'Cadangan & ekspor',
    appearance: 'Tampilan & inti 3D',
    visuals: 'Visual halaman',
  },
  descriptions: {
    features:
      'Matikan yang tidak kamu pakai. {{count}} dari {{total}} nyala. Tidak ada yang dihapus saat fitur dimatikan.',
    safety:
      'Dry-run mencatat apa yang AKAN dilakukan sebuah penulisan tanpa memanggil GitLab, Notion, atau Drive.',
    notifications:
      'Web Push ke browser ini, bahkan saat tab ditutup (proses browser harus tetap berjalan).',
    ai: 'Aksi AI mencoba mesin Anda sesuai urutan yang Anda atur; saat satu gagal (misalnya batas pemakaiannya habis), mesin berikutnya yang menyala menjawab.',
    repos:
      'Satu entri per proyek GitLab. Hanya repo yang dinyalakan “Di papan” yang menaruh kartunya di Papan. “Uji koneksi” mengecek GitLab, mengirim satu pengiriman uji sungguhan ke webhook repo, dan mengecek folder Drive-nya, memakai konfigurasi yang tersimpan.',
    workspaces:
      'Folder repo di komputer ini untuk Cockpit (agent, terminal, editor, jalankan app). Harus berada di dalam HOST_AGENT_WORKSPACE_ROOTS (default ~/Work).',
    scripts:
      'Pengaturan untuk vu, mrc, vcheck, nts, dan reauthor. Hanya ditanyakan saat rilis membutuhkannya; disimpan juga untuk dijalankan dari terminal.',
    webhooks:
      'Pengiriman terakhir per repo, dari database lokal. Polling tetap menangkap apa pun yang terlewat oleh webhook.',
    planning: 'Kapasitas sprint untuk Sprint Atelier.',
    storage:
      'Membersihkan sisa dashboard dan Cockpit di disk, dengan aturan tetap (tanpa AI). File dan working copy milikmu tidak pernah disentuh.',
    backup: 'Hanya dilayani oleh dashboard privat ini, tidak pernah lewat alamat webhook publik.',
    appearance: 'Hanya disimpan di browser ini.',
    visuals:
      'Gambar dan gestur di tiap halaman. Semua tombol dan daftar tetap ada. Hanya disimpan di browser ini.',
  },
  aiEngines: {
    answeringNow: 'Sedang menjawab',
    checking: 'Mengecek mesin yang menjawab…',
    noneAvailable: 'Tidak ada mesin yang tersedia, jadi fitur AI mati.',
    topToBottom: 'Tiap aksi AI mencoba mesin yang menyala, dari atas ke bawah.',
    yours: 'Mesin Anda',
    noneYet: 'Belum ada mesin yang terpasang: hubungkan salah satu di bawah.',
    switchedOff: 'Mati',
    moveUp: 'Naikkan {{name}}',
    moveDown: 'Turunkan {{name}}',
    toggle: 'Pakai {{name}}',
    alsoUse: 'Relay juga bisa memakai',
    alsoUseHint:
      'Relay bisa bekerja dengan semua ini. Pasang salah satu, lalu ia masuk ke daftar mesin Anda.',
    connect: {
      claude_cli: 'Pasang Claude Code di Mac, lalu jalankan `claude` dan masuk.',
      codex_cli:
        'Pasang Codex CLI di Mac, lalu jalankan `codex login` (ChatGPT) atau `codex login --device-auth`.',
      cursor_cli: 'Pasang Cursor CLI di Mac, lalu jalankan `cursor-agent login`.',
      antigravity_cli:
        'Pasang Antigravity CLI di Mac, lalu jalankan `agy` sekali dan masuk dengan Google.',
      anthropic_api:
        'Isi ANTHROPIC_API_KEY di .env Relay lalu mulai ulang Relay. Ditagih per panggilan.',
    },
    plans: 'Model yang ditawarkan untuk paket Anda: {{plans}}.',
    apiKeyPlan: '{{agent}} (API key)',
    noPlans:
      'Paket Claude atau Cursor Anda tidak terbaca, jadi semua model yang dikenal ditawarkan.',
    cursorLive: 'Model Cursor diambil langsung dari Cursor CLI Anda.',
    cursorBuiltin: 'Model Cursor memakai daftar bawaan.',
    antigravityLive: 'Model Antigravity diambil langsung dari `agy models`.',
    antigravityMissing:
      'Model Antigravity tidak ditemukan: pasang CLI `agy` di Mac lalu masuk (jalankan `agy`), atau set GEMINI_API_KEY di sana.',
    automatic: 'Otomatis',
    builtInDefault: 'Bawaan',
    agentDefault: 'Bawaan CLI',
    codexModel: 'Model Codex',
    codexModelHint:
      'Codex membuat rencana di sandbox read-only, lalu mengedit di dalam workspace (sandbox, tanpa persetujuan) saat rencana Anda setujui.',
    antigravityModel: 'Model Antigravity',
    antigravityModelHint:
      'Antigravity membuat rencana di mode plan tanpa edit atau command, lalu memakai satu model saat rencana Anda setujui.',
    notInPlan:
      'Paket {{agent}} Anda tidak mencakup model ini. Run akan memakai model bawaan sampai Anda memilih yang lain.',
    customPlaceholder: 'mis. {{example}}',
  },
  storageCategories: {
    attachments: 'Lampiran agen',
    checkpoints: 'Ref checkpoint',
    branches: 'Branch lokal',
    git: 'Perawatan Git',
    'clone-builds': 'Output build clone',
    'run-builds': 'Output build run',
    clones: 'Clone bot tak terpakai',
    apks: 'APK lama',
    evidence: 'Screenshot tes',
    figma: 'Cache Figma',
    scrcpy: 'Server scrcpy lama',
    temp: 'Sisa file sementara',
    worktrees: 'Worktree agen yang selesai',
  },
  appearance: {
    language: 'Bahasa',
    landing: 'Halaman awal',
    landingScene: 'Living Workspace — dunia 3D (default)',
    landingClassic: 'Klasik — sidebar + Ringkasan',
    coreView: 'Tampilan inti Ringkasan',
    coreS: 'Kristal: pecahan berkumpul seiring kartu berjalan',
    coreA: 'Cincin: pecahan di satu orbit',
    coreB: 'Pecah: inti terbuka jadi kepingannya',
    theme: 'Tema',
    themeSystem: 'Sistem',
    themeLight: 'Terang',
    themeDark: 'Gelap',
    scope: 'Cakupan progres',
    scopeCycle: 'Siklus rilis saat ini',
    scopeAll: 'Sepanjang waktu',
    ascii: 'Render ASCII',
    asciiOff: 'Mati',
    asciiFull: 'Seluruh adegan',
    asciiTone: 'Nada ASCII',
    toneColor: 'Berwarna',
    toneDull: 'Redup',
    fps: 'Batas frame rate 3D',
    fpsNone: 'Tanpa batas',
    fps60: '60 FPS',
    fps30: '30 FPS',
    sound: 'Suara',
    soundHint: 'Suara marimba dan kayu saat dapat hadiah. Mati sampai kamu nyalakan.',
    haptics: 'Getaran',
    hapticsHint: 'Getaran kecil saat dapat hadiah, di perangkat yang mendukung.',
  },
};
