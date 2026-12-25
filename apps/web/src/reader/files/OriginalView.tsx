import type { ReaderDoc } from '@relay/shared';
import { useTranslation } from 'react-i18next';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { describeError } from '@/lib/api';
import { useReaderFile } from '@/lib/readerApi';
import { DocLoader } from './DocLoader';
import { DocxPages } from './DocxPages';
import { PdfPages } from './PdfPages';
import { useLoadProgress } from './progress';
import { XlsxGrid } from './XlsxGrid';

/** A document's original PDF, Word or Excel file, in its own layout. */
export function OriginalView({ doc }: { doc: ReaderDoc }) {
  const { t } = useTranslation();
  const file = useReaderFile(doc.id, doc.file !== null);
  const progress = useLoadProgress(doc.id);
  if (!doc.file) return null;
  if (file.isError)
    return (
      <Alert variant="destructive">
        <AlertDescription>
          {t('shell.reader.files.openFailed', { message: describeError(file.error) })}
        </AlertDescription>
      </Alert>
    );
  if (!file.data)
    return (
      <DocLoader
        shape={doc.file.kind}
        progress={progress ?? { stage: 'download' }}
        aspect={doc.file.kind === 'xlsx' ? undefined : 1 / 1.414}
      />
    );
  if (doc.file.kind === 'pdf') return <PdfPages id={doc.id} data={file.data} />;
  if (doc.file.kind === 'docx') return <DocxPages id={doc.id} data={file.data} />;
  return <XlsxGrid id={doc.id} data={file.data} />;
}
