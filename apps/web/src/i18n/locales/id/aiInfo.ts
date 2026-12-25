import type { Messages } from '../../types';
import type { aiInfo as en } from '../en/aiInfo';

export const aiInfo: Messages<typeof en> = {
  open: 'Tentang {{name}}',
  badge: 'AI',
  what: 'Fungsinya',
  sends: 'Yang dikirim ke AI',
  tip: 'Tips',
  runsOn: 'Berjalan di',
  tier: 'Tier {{tier}}',
  ownChoice: 'Pilihan sendiri: {{choice}}',
  changeModel: 'Ubah model di Pengaturan',
  by: {
    generated: 'Dibuat oleh {{who}}',
    filled: 'Diisi oleh {{who}}',
    suggested: 'Disarankan oleh {{who}}',
    defaultModel: 'model default',
    effort: 'effort {{effort}}',
    unavailable: '{{model}} tidak tersedia',
  },
  feature: {
    triage: {
      what: 'Memilah setiap hunk MR menjadi trivial, normal, atau kritis, agar deck menampilkan yang berisiko lebih dulu.',
      sends: 'Hunk dari diff yang sedang direview.',
      tip: 'Hunk trivial tetap dihitung. Baca sekilas sebelum approve.',
    },
    'quiz-cards': {
      what: 'Menulis pertanyaan singkat untuk mengecek kamu paham sebuah perubahan sebelum approve.',
      sends: 'Kartu (judul dan deskripsi) dan hunk dari diff.',
      tip: 'Jawab sebelum membalik kartu. Jawaban salah menunjukkan bagian yang perlu dibaca ulang.',
    },
    'explain-hunk': {
      what: 'Menjelaskan satu hunk dengan bahasa sederhana: apa yang berubah, kenapa penting, dan apa yang bisa rusak.',
      sends: 'Hunk, path file, kode di sekitarnya, dan pertanyaanmu.',
      tip: 'Pertanyaan yang spesifik memberi jawaban yang spesifik, mis. "kenapa null check ini perlu?".',
    },
    'grade-teachback': {
      what: 'Menilai penjelasanmu sendiri tentang perubahan dan menyebut apa yang terlewat.',
      sends: 'Pertanyaan, jawaban acuan, jawabanmu, dan hunk.',
      tip: 'Jelaskan dengan kata-katamu sendiri. Yang dinilai pemahaman, bukan susunan kata.',
    },
    'request-change': {
      what: 'Mengubah catatanmu pada sebuah hunk menjadi prompt yang bisa diikuti coding agent.',
      sends: 'File, baris, catatanmu, dan hunk.',
      tip: 'Sebutkan apa yang harus berubah dan kenapa. Baca prompt sebelum dikirim ke agent.',
    },
    'request-change-batch': {
      what: 'Mengubah semua catatan reviewmu menjadi satu prompt untuk coding agent.',
      sends: 'Setiap catatan beserta file, baris, dan hunk-nya.',
      tip: 'Kelompokkan catatan yang berkaitan agar agent membuat satu perubahan yang utuh.',
    },
    'mr-summary': {
      what: 'Menulis ringkasan MR yang tampil di layar konfirmasi.',
      sends: 'Kartu (judul dan deskripsi) dan diff branch.',
      tip: 'Edit ringkasan sebelum membuat MR. Ringkasan ini menjadi deskripsi MR.',
    },
    'mr-chat': {
      what: 'Menjawab pertanyaanmu tentang MR yang akan dibuat.',
      sends: 'Pertanyaanmu, chat sejauh ini, ringkasan, kartu, dan diff branch.',
      tip: 'Tanyakan risiko atau bagian yang kurang sebelum membuka MR.',
    },
    'turn-summary': {
      what: 'Merangkum apa yang dikerjakan agent dalam satu giliran, untuk notifikasi ponsel.',
      sends: 'Diff yang dibuat agent pada giliran itu.',
      tip: 'Berjalan otomatis setiap giliran. Tier Light membuatnya cepat dan hemat.',
    },
    'chat-title': {
      what: 'Memberi nama chat Cockpit baru dari pesan pertamanya.',
      sends: 'Pesan pertama chat.',
      tip: 'Berjalan otomatis. Ganti nama chat kapan saja.',
    },
    'mode-suggest': {
      what: 'Menyarankan mode untuk chat saat aturan Relay tidak bisa memutuskan.',
      sends: 'Draf kamu, atau balasan terakhir agen, dan mode saat ini.',
      tip: 'Mati sampai kamu menyalakannya di Pengaturan → AI. Tier Light membuatnya cepat dan murah.',
    },
    'chat-keypoints': {
      what: 'Mendaftar poin penting chat (topik, keputusan, hal terbuka, temuan) supaya kamu bisa kembali ke sana.',
      sends: 'Giliran chat sejak pembaruan terakhir, dan poin yang sudah ditemukan.',
      tip: 'Mulai setelah jumlah giliran di Pengaturan → AI (bawaan 1). Matikan untuk satu chat di sini, atau untuk semua chat di Pengaturan → AI.',
    },
    'session-digest': {
      what: 'Meringkas satu sesi utuh saat pesan lain me-@mention-nya, di samping rencana terakhirnya.',
      sends: 'Giliran dari sesi yang di-mention.',
      tip: 'Disimpan sampai sesi itu punya giliran baru, jadi me-mention-nya lagi tidak memakan biaya.',
    },
    'chat-topic-summary': {
      what: 'Meringkas giliran di balik satu poin penting.',
      sends: 'Giliran dari poin penting itu.',
      tip: 'Disimpan sampai topiknya bertambah, jadi meminta lagi tidak memakan biaya.',
    },
    'base-suggest': {
      what: 'Menyarankan base branch untuk branch kartu baru.',
      sends: 'Kartu dan daftar branch kandidat.',
      tip: 'Cek sarannya bila kartu dibangun di atas pekerjaan yang belum di-merge.',
    },
    'stack-suggest': {
      what: 'Mencari kartu yang saling bergantung dan menyarankan urutan stack.',
      sends: 'Kartu yang dipilih (judul, deskripsi) dan branch-nya.',
      tip: 'Urutan yang salah merusak stack. Periksa tautannya sebelum mulai.',
    },
    'mr-order': {
      what: 'Menyarankan urutan merge MR terbuka di sebuah repo, agar masing-masing merge dengan bersih.',
      sends:
        'MR terbuka (judul, branch, target) dan fakta tentangnya seperti konflik dan file bersama.',
      tip: 'Pakai sebagai panduan. Keputusan merge tetap di tanganmu.',
    },
    'explain-thread': {
      what: 'Menjelaskan komentar reviewer: apa yang diminta dan cara menanganinya.',
      sends:
        'MR, thread komentar, kode yang dirujuk, commit dan perubahan terbaru, komentar lain, dan tautan.',
      tip: 'Pakai untuk memahami komentar. Balas reviewer dengan kata-katamu sendiri.',
    },
    'explain-thread-chat': {
      what: 'Menjawab pertanyaan lanjutan tentang komentar reviewer.',
      sends: 'Pertanyaanmu, chat sejauh ini, dan konteks MR yang sama dengan penjelasannya.',
      tip: 'Tanyakan cara memperbaikinya, atau apakah reviewer benar.',
    },
    'build-diagnose': {
      what: 'Membaca build yang gagal dan menyebut penyebab, lokasinya, dan langkah berikutnya.',
      sends: 'Build, error, baris penting dari log, kode di sekitarnya, dan MR di dalam build.',
      tip: 'Yang dibaca log yang sudah difilter, bukan log utuh. Buka job bila jawabannya janggal.',
    },
    'build-diagnose-chat': {
      what: 'Menjawab pertanyaan lanjutan tentang build yang gagal.',
      sends: 'Pertanyaanmu, chat sejauh ini, diagnosis, dan konteks build.',
      tip: 'Tanyakan perbaikan persisnya atau cara mereproduksi kegagalan di lokal.',
    },
    'build-resolve-conflict': {
      what: 'Menyelesaikan merge conflict di dalam QA preview, lalu mencoba build lagi.',
      sends: 'MR, file yang konflik, dan isinya beserta penanda konflik.',
      tip: 'Perbaikan hanya ada di preview. Tidak ada yang di-push ke branch-mu.',
    },
    'build-fix-edits': {
      what: 'Menulis perbaikan kode kecil untuk build yang gagal. Kamu melihatnya sebelum ada yang berubah.',
      sends: 'Build, error, log, diagnosis, dan file yang terdampak.',
      tip: 'Baca patch sebelum diterapkan. Hanya untuk perbaikan kecil.',
    },
    'test-log-finding': {
      what: 'Menyusun draf temuan Test Bench dari error yang dicatat aplikasi yang berjalan. Kamu memeriksanya sebelum disimpan.',
      sends:
        'Run (perangkat, flavor), blok error, baris log terakhir, dan kriteria penerimaan kartu.',
      tip: 'Periksa langkahnya: log tidak selalu menunjukkan cara layar itu dicapai.',
    },
    'meeting-import': {
      what: 'Membaca screenshot atau teks yang ditempel dan mengubahnya menjadi meeting.',
      sends: 'Screenshot atau teks, tanggal hari ini, dan zona waktumu.',
      tip: 'Crop screenshot ke bagian jadwal agar hasilnya lebih baik.',
    },
    'meeting-quick': {
      what: 'Mengubah satu kalimat menjadi form Jadwalkan yang sudah terisi.',
      sends: 'Kalimatmu, tanggal hari ini, dan zona waktumu.',
      tip: 'Sebutkan siapa, kapan, dan berapa lama, mis. "sync dengan Rina besok jam 10, 30 menit".',
    },
    'meeting-agenda': {
      what: 'Membuat draf catatan agenda yang dilihat tamu.',
      sends: 'Judul meeting, durasi, tamu, dan catatanmu.',
      tip: 'Beberapa kata di catatan membuat agenda jauh lebih baik.',
    },
    'meeting-message': {
      what: 'Menulis pesan singkat untuk tamu: terlambat, tidak bisa hadir, atau pindah jadwal.',
      sends: 'Jenis pesan, judul meeting, waktu, durasi, dan detail tambahan.',
      tip: 'Edit pesannya sebelum dikirim.',
    },
    'meeting-brief': {
      what: 'Menulis beberapa poin untuk dibaca sebelum meeting: MR dan kartu terbuka yang terkait, serta kesepakatan terakhir.',
      sends:
        'Judul, waktu, dan tamu meeting, ditambah MR, kartu Notion, dan catatan sebelumnya yang ditemukan Relay.',
      tip: 'Pakai Buat ulang setelah ada MR atau kartu baru.',
    },
    'meeting-followup': {
      what: 'Mengubah catatan meeting jadi ringkasan, keputusan, tugas dengan penanggung jawab dan tanggal, serta draf e-mail.',
      sends: 'Judul, waktu, tamu meeting, dan catatan yang kamu ketik.',
      tip: 'Tulis siapa mengerjakan apa di catatan: tugasnya keluar lengkap dengan penanggung jawab.',
    },
    'meeting-day': {
      what: 'Menyusun kabar pagi: seberapa padat hari ini, jadwal bentrok, meeting penting, dan waktu kosong.',
      sends: 'Waktu dan judul meeting hari ini, jadwal bentrok, dan waktu kosong terpanjang.',
      tip: 'Nyalakan di Pengaturan → Kalender.',
    },
    'commit-message': {
      what: 'Menulis pesan commit untuk perubahan yang belum di-commit.',
      sends: 'Diff yang belum di-commit dan pesan commit terbaru, agar gayanya sama.',
      tip: 'Periksa pesannya. Pesan ini masuk ke history apa adanya.',
    },
    'explain-change-chat': {
      what: 'Menjelaskan perubahan pada sebuah file dan menjawab pertanyaan lanjutan.',
      sends: 'Diff file, pertanyaanmu, chat sejauh ini, judul MR, commit, dan file terkait.',
      tip: 'Tanyakan kenapa perubahan dibuat, bukan hanya apa fungsinya.',
    },
    'propose-change': {
      what: 'Menulis prompt yang diikuti coding agent untuk mengubah satu file atau seluruh branch.',
      sends: 'Cakupan, judul MR, permintaanmu, diskusi sejauh ini, dan diff.',
      tip: 'Permintaan yang jelas memberi prompt yang jelas. Baca sebelum menjalankan agent.',
    },
  },
};
