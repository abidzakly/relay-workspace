import type { Messages } from '../../types';
import type { deck as en } from '../en/deck';

export const deck: Messages<typeof en> = {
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
};
