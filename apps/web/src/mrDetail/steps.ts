import { useTranslation } from 'react-i18next';
import type { LoadStep } from '@/components/loading';

/** What the MR drawer is doing, by how long it has waited: GitLab is read live, so a slow MR says so. */
export function useMrLoadSteps(): LoadStep[] {
  const { t } = useTranslation();
  return [
    { at: 0, text: t('mrDetail.progress.fetch') },
    { at: 1.2, text: t('mrDetail.progress.threads') },
    { at: 2.6, text: t('mrDetail.progress.pipeline') },
    { at: 5, text: t('mrDetail.progress.slow') },
  ];
}
