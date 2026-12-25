import type { Messages } from '../../types';
import type { tour as en } from '../en/tour';

export const tour: Messages<typeof en> = {
  next: 'Lanjut',
  back: 'Kembali',
  skip: 'Lewati bab',
  close: 'Tutup tur',
  finish: 'Selesai',
  showMe: 'Tunjukkan',
  tryIt: 'Coba',
  missionDone: 'Beres, mantap.',
  step: 'Langkah {{n}} dari {{total}}',
  region: 'Tur fitur',
  chapters: {
    around: 'Berkeliling',
    code: 'Kode & review',
    cockpit: 'Cockpit',
    ship: 'Build & rilis',
    plan: 'Perencanaan',
    assistant: 'Asisten',
    finish: 'Pengaturan',
  },
  steps: {
    palette: {
      title: 'Semuanya, satu pintasan',
      body: 'Command palette mencari halaman, kartu, MR atau pengaturan apa pun, dan menjalankan aksi. Cara tercepat berkeliling Relay.',
      task: 'Tekan Cmd/Ctrl+K, atau klik kotak pencarian.',
    },
    overview: {
      title: 'Mulai dari halaman depan',
      body: 'Overview menunjukkan apa yang butuh perhatianmu hari ini, kesehatan engineering, dan posisi rilis.',
    },
    notifications: {
      title: 'Satu daftar untuk yang berubah',
      body: 'Merge request, pipeline, SLA, build, dan agen masuk di sini, beserta yang masih perlu tindakan.',
      task: 'Buka Notifikasi.',
    },
    more: {
      title: 'Selalu ada',
      body: 'Branches (jalankan, review, buka MR), Changelog, Audit (semua perubahan yang dibuat Relay, dengan Undo), dan Appearance Lab selalu aktif, fitur apa pun yang kamu nyalakan.',
    },
    mrInbox: {
      title: 'MR-mu, urut dari yang butuh kamu',
      body: 'MR Inbox mengurutkan merge request repo-mu supaya yang menunggumu muncul lebih dulu.',
      task: 'Buka MR Inbox.',
    },
    codeReview: {
      title: 'Baca diff dengan tenang',
      body: 'Pilih satu merge request atau dua branch dan baca perubahannya, dengan AI di sampingmu bila mau.',
    },
    reviews: {
      title: 'Tempat kamu jadi reviewer',
      body: 'Merge request di proyek mana pun tempat kamu me-review atau disebut. Perlu token GitLab pribadi.',
    },
    cockpit: {
      title: 'Chat dan agen coding',
      body: 'Cockpit menjalankan Claude, Codex, Cursor, dan lainnya di kartumu, masing-masing di worktree sendiri. Kamu pilih cara kerja agen: Chat, Plan first, Grill me, atau Allow everything.',
      task: 'Buka Cockpit.',
    },
    composerTask: {
      title: 'Mode yang pas disarankan',
      body: 'Tulis perubahan besar dan Relay menawarkan Plan first; ajukan pertanyaan terbuka dan ia menawarkan Grill me. Tidak ada yang terkirim.',
      task: 'Mulai chat, lalu ketik tugas panjang di kotak: beberapa kalimat.',
    },
    composerMr: {
      title: 'Bawa thread review ke chat',
      body: 'Tempel link merge request dan Relay menawarkan membawa thread review MR itu yang belum selesai ke chat. Tidak ada yang terkirim.',
      task: 'Di chat, tempel link merge request di kotak.',
    },
    helpers: {
      title: 'Pembantu kecil yang menghemat langkah',
      body: 'Paste panjang jadi file, chat yang penuh menawarkan awal baru dengan ringkasan, balasan yang disarankan agen jadi tombol, dan pesan apa pun bisa dikutip atau diedit. Mereka hanya menawarkan; kamu yang memutuskan.',
    },
    testBench: {
      title: 'Cek aplikasi terhadap desainnya',
      body: 'Bandingkan aplikasi yang berjalan dengan frame Figma-nya.',
    },
    release: {
      title: 'Rilis tanpa seremoni',
      body: 'Merge request versi, tag, dan release train di satu tempat.',
    },
    pipelines: {
      title: 'CI yang sudah kamu punya',
      body: 'Jalankan pipeline GitLab dan job deploy manual tiap proyek, lalu baca lognya.',
    },
    promote: {
      title: 'Dari main ke pre-prod',
      body: 'Cherry-pick pekerjaan yang sudah merge dalam satu MR dan lihat versi tiap environment.',
    },
    builds: {
      title: 'Build dan upload Flutter',
      body: 'Build, upload, dan pantau antrean build.',
      task: 'Buka Builds.',
    },
    board: {
      title: 'Kartu Notion-mu, lengkap dengan MR',
      body: 'Kartu per status, masing-masing dengan merge request di sampingnya.',
      task: 'Buka Board.',
    },
    sprints: {
      title: 'Apa yang muat di sprint',
      body: 'Kapasitas sprint dan apa yang muat di dalamnya.',
    },
    calendar: {
      title: 'Kalendermu di satu tempat',
      body: 'Google, Outlook, dan feed kalender, dengan peringatan melayang saat rapat, brief sebelumnya, dan tindak lanjut sesudahnya.',
    },
    kpi: {
      title: 'Poin, effort, dan SLA',
      body: 'Preset untuk tim yang melacaknya.',
    },
    syncHealth: {
      title: 'Saat kartu dan MR tidak cocok',
      body: 'Sync Health mendaftar ketidakcocokan beserta perbaikan sekali klik.',
    },
    reader: {
      title: 'Kolom tenang untuk membaca',
      body: 'Dokumen Markdown dan teks, di perangkat apa pun.',
    },
    mute: {
      title: 'Bisukan dengan satu tombol',
      body: 'Ucapkan frasa panggilmu untuk bicara dengan Relay. Agar diam, bisukan mikrofon dari pil di atas, atau dengan pintasan mute.',
      task: 'Tekan Alt+M, atau klik pil itu.',
    },
    voiceSetup: {
      title: 'Bicara dengan Relay',
      body: 'Ucapkan frasa panggilmu sendiri dan tanya “apakah Mas Budi sudah komentar di MR-ku?”. Ia mencari tahu dan meminta “ya” lisanmu sebelum mengubah apa pun. Mati secara bawaan; suaramu tetap di mesin ini.',
    },
    setup: {
      title: 'Selesaikan pengaturan',
      body: 'Beberapa fitur menunggu koneksi atau token. Checklist pengaturan di atas Settings mendaftar apa yang kurang dan apa yang dibukanya.',
    },
  },
  setupLeft_one: '{{count}} hal masih perlu diatur.',
  setupLeft_other: '{{count}} hal masih perlu diatur.',
  replay: 'Ulangi sebuah bab',
  state: {
    done: 'Selesai',
    skipped: 'Dilewati',
    started: 'Sedang berjalan',
    todo: 'Belum dilihat',
  },
  overture: {
    one: 'Relay.',
    two: 'Pekerjaanmu, di satu tempat yang tenang.',
    three: 'Mari kita lihat-lihat.',
    skip: 'Lewati intro',
    start: 'Mulai tur',
  },
};
