import type { TFunction } from 'i18next';
import type { GradeDrafts } from '~/components/grading/useGradeDrafts';

/**
 * The tablet shows what is wrong only by colour, the text appears on hover: yellow is not sent to
 * the server yet, red needs the judge, e.g. an invalid grade the judge went past.
 */
export function gradeIssue(
  state: ReturnType<GradeDrafts['get']>,
  t: TFunction<['judging', 'common']>,
): { isError: boolean; title: string } | null {
  if (!state.isDirty) return null;
  if (state.isConflict) return { isError: true, title: t('save.conflictTitle') };
  if (state.rejected) {
    const title =
      state.rejected === 'ENTRY_NOT_JUDGEABLE'
        ? t('save.stoppedText')
        : t(`common:domainErrors.${state.rejected}`);
    return { isError: true, title };
  }
  if (!state.evaluated.grade && !state.evaluated.isEmpty) {
    return { isError: true, title: t('save.invalid') };
  }
  return { isError: false, title: t('save.unsent') };
}
