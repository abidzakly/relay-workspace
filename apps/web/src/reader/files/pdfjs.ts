import type * as Pdfjs from 'pdfjs-dist';

let loading: Promise<typeof Pdfjs> | null = null;

/** pdf.js, loaded on first use with its worker; it is large, so only PDF documents pay for it. */
export function loadPdfjs(): Promise<typeof Pdfjs> {
  loading ??= Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]).then(([lib, worker]) => {
    lib.GlobalWorkerOptions.workerSrc = worker.default;
    return lib;
  });
  return loading;
}

/** pdf.js takes ownership of the bytes it is given, so each load gets its own copy. */
export async function openPdf(data: ArrayBuffer) {
  const lib = await loadPdfjs();
  return lib.getDocument({ data: new Uint8Array(data.slice(0)) }).promise;
}
