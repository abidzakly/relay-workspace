import type { Messages } from '../../types';
import type { release as en } from '../en/release';

export const release: Messages<typeof en> = {
  loadingLatest: 'Memuat rilis terbaru…',
  flow: {
    label: 'Cara versi masuk',
    mr: 'Merge request',
    mrHint: 'Push branch versi dan buka MR ke {{branch}}. Menunggu review Anda sebelum merge.',
    direct: 'Commit di {{branch}}',
    directHint:
      'Commit versi baru langsung di {{branch}} lalu push: tanpa branch, tanpa MR. Branch yang diproteksi akan menolaknya.',
    directPty: 'Commit langsung di branch memerlukan engine bawaan. Pilih di Pengaturan.',
  },
  preview: {
    reading: 'Membaca file versi dari GitLab…',
    commitsOn: 'Commit di',
  },
  protected: {
    title: '{{branch}} diproteksi',
    body: 'GitLab menolak push langsung. Versi yang sama bisa lewat merge request.',
    switch: 'Pakai merge request',
  },
};
