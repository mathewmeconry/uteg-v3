import { CheckIcon, TriangleAlertIcon, XIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fullName } from '~/components/judging/types';
import { Badge } from '~/components/ui/badge';
import { Button } from '~/components/ui/button';
import { useCompetition } from '~/hooks/useCompetition';
import {
  evaluateFields,
  formatEntered,
  isSameGrade,
  toFields,
  type GradeFields,
} from '~/lib/domain/gradeInput';
import { aggregate } from '~/lib/domain/grade';
import { sendGradeRequest } from '~/lib/gradeRequests';
import { SURE } from '~/lib/scan/confidence';
import type { ScanResult } from '~/lib/scan/scanPhoto.client';
import { cn } from '~/lib/utils';
import { GradeInputs } from './GradeInputs';

type Scanned = Extract<ScanResult, { kind: 'done' }>;
type Status = 'open' | 'saving' | 'saved' | 'discarded';
type RowState = { fields: GradeFields; status: Status; error: string | null };

/**
 * The grades read from one page next to the handwriting, to correct and accept right away. What is
 * not accepted here stays a scanned grade on the grading page.
 */
export function ScanReview({ result: { sheet, readings, images, scanned } }: { result: Scanned }) {
  const { t } = useTranslation(['judging', 'common']);
  const { competition } = useCompetition();
  // Not revoked: a few KB a row, freed when the page is left. Revoking on unmount broke them when
  // React mounts twice in development.
  const [urls] = useState(() => images.map((image) => image && URL.createObjectURL(image)));
  const [isSaving, setIsSaving] = useState(false);
  // A rescan of the sheet replaces this card: what is still to save then stays undone.
  const isMounted = useRef(true);
  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);

  const [rows, setRows] = useState<RowState[]>(() =>
    sheet.rows.map(({ inputRule, grade }, index) => {
      const reading = readings[index];
      const read =
        reading &&
        (reading.attempts
          ? {
              value: aggregate(reading.attempts, inputRule.aggregation) ?? 0,
              attempts: reading.attempts,
            }
          : { value: reading.value ?? 0, attempts: [] });
      // Read like it is saved already: nothing to accept.
      const isSaved = read !== null && isSameGrade(read, grade);
      return {
        fields: toFields(read, inputRule),
        status: isSaved ? 'saved' : 'open',
        error: null,
      };
    }),
  );
  function update(index: number, patch: Partial<RowState>) {
    setRows((current) => current.with(index, { ...current[index], ...patch }));
  }

  /**
   * Saves every open row with a grade, like typed on the grading page. The rows cannot change
   * meanwhile, so what is saved is what is shown.
   */
  async function acceptAll() {
    setIsSaving(true);
    for (const [index, row] of sheet.rows.entries()) {
      if (!isMounted.current) return;
      const { fields, status } = rows[index];
      const { grade } = evaluateFields(fields, row.inputRule);
      if (status !== 'open' || row.withdrawn || !grade) continue;
      update(index, { status: 'saving', error: null });
      const reply = await sendGradeRequest(`/api/competitions/${competition.id}/grades`, {
        intent: 'save',
        entryId: row.entryId,
        apparatus: sheet.apparatus,
        grade,
        version: row.grade?.version ?? null,
        // Checked next to its handwriting, which can then be kept.
        scanId: scanned.find((scan) => scan.row === index)?.id,
      });
      update(
        index,
        reply.ok
          ? { status: 'saved' }
          : {
              status: 'open',
              error:
                reply.code === 'OFFLINE' || reply.code === 'GONE'
                  ? t('scan.offline')
                  : t(`common:domainErrors.${reply.code}`),
            },
      );
    }
    setIsSaving(false);
  }

  async function discard(index: number) {
    const id = scanned.find(({ row }) => row === index)?.id;
    update(index, { status: 'discarded', error: null });
    if (!id) return;
    const body = new URLSearchParams({ intent: 'discard', id });
    const response = await fetch(`/api/competitions/${competition.id}/scans`, {
      method: 'POST',
      body,
    }).catch(() => null);
    const answer = (await response?.json().catch(() => null)) as { error?: string } | null;
    if (response?.ok && answer && !answer.error) return;
    update(index, {
      status: 'open',
      error: answer?.error ?? t(response ? 'scan.refused' : 'scan.offline'),
    });
  }

  const open = rows.filter(
    ({ fields, status }, index) =>
      status === 'open' && evaluateFields(fields, sheet.rows[index].inputRule).grade !== null,
  ).length;

  return (
    <>
      <ol className="-mx-2 my-3 divide-y sm:grid sm:grid-cols-[minmax(0,1fr)_auto_auto]">
        {sheet.rows.map((row, index) => {
          const { fields, status, error } = rows[index];
          const name = fullName(row);
          const reading = readings[index];
          const isUnsure = status === 'open' && reading !== null && reading.confidence < SURE;
          const evaluated = evaluateFields(fields, row.inputRule);
          // What else it may say, to take with one tap; the reading too, once changed.
          const choices =
            isUnsure && reading?.value !== undefined && reading.alternatives
              ? [reading.value, ...reading.alternatives].filter(
                  (value) => value !== evaluated.grade?.value,
                )
              : [];
          return (
            // Name, handwriting and fields in the list's columns, so they line up from row to row.
            <li
              key={row.entryId}
              className={cn(
                'flex flex-wrap items-center gap-x-4 gap-y-1.5 px-2 py-2 sm:col-span-3 sm:grid sm:grid-cols-subgrid',
                isUnsure && 'bg-warning/15',
              )}
            >
              <span className={cn('min-w-0 flex-1 basis-32', row.withdrawn && 'line-through')}>
                <span className="block font-medium">{name}</span>
                {isUnsure && (
                  <span className="flex items-center gap-1 text-xs font-medium text-warning-foreground dark:text-warning">
                    <TriangleAlertIcon aria-hidden className="size-3.5" />
                    {t('grading.scannedUnsure')}
                  </span>
                )}
                {choices.length > 0 && (
                  <span className="mt-1 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                    {t('scan.alternatives')}
                    {choices.map((value) => (
                      <Button
                        key={value}
                        size="sm"
                        variant="outline"
                        disabled={isSaving}
                        aria-label={t('scan.useAlternative', { grade: formatEntered(value), name })}
                        onClick={() =>
                          update(index, {
                            fields: toFields({ value, attempts: [] }, row.inputRule),
                            error: null,
                          })
                        }
                      >
                        {formatEntered(value)}
                      </Button>
                    ))}
                  </span>
                )}
                {row.grade && status === 'open' && (
                  <span className="block text-xs text-muted-foreground">
                    {t('grading.scannedSaved', { grade: formatEntered(row.grade.value) })}
                  </span>
                )}
              </span>
              {urls[index] ? (
                <img
                  src={urls[index]}
                  alt={t('grading.scannedImage', { name })}
                  className="h-10 max-w-full rounded-sm bg-white"
                />
              ) : (
                <span />
              )}
              {row.withdrawn ? (
                <Badge variant="outline">{t('withdrawn')}</Badge>
              ) : status === 'saved' ? (
                <Badge variant="outline">
                  <CheckIcon aria-hidden />
                  {t('scan.saved')}
                </Badge>
              ) : status === 'discarded' ? (
                <Badge variant="outline">{t('scan.discarded')}</Badge>
              ) : (
                <div className="flex items-center gap-1">
                  <GradeInputs
                    fields={fields}
                    evaluated={evaluated}
                    rule={row.inputRule}
                    name={name}
                    compact
                    disabled={isSaving}
                    onChange={(changed) => update(index, { fields: changed, error: null })}
                    onSubmit={() => {}}
                  />
                  <Button
                    size="icon"
                    variant="ghost"
                    disabled={isSaving}
                    aria-label={t('grading.discardScanFor', { name })}
                    onClick={() => void discard(index)}
                  >
                    <XIcon aria-hidden />
                  </Button>
                </div>
              )}
              {error && (
                <p role="alert" className="w-full text-sm text-destructive sm:col-span-3">
                  {error}
                </p>
              )}
            </li>
          );
        })}
      </ol>
      {open > 0 && (
        <Button disabled={isSaving} onClick={() => void acceptAll()}>
          <CheckIcon aria-hidden />
          {t('scan.acceptAll', { count: open })}
        </Button>
      )}
    </>
  );
}
