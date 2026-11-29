import { ArrowLeftIcon, ArrowRightIcon, LoaderCircleIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GradeInputs } from '~/components/grading/GradeInputs';
import { ConflictNotice, SaveState } from '~/components/grading/SaveState';
import { draftKey, type GradeDrafts } from '~/components/grading/useGradeDrafts';
import { Badge } from '~/components/ui/badge';
import { Button } from '~/components/ui/button';
import type { GradeResult } from '~/lib/gradeRequests';
import { categoryName } from '~/lib/categoryName';
import { cn } from '~/lib/utils';
import { gradeIssue } from './gradeIssue';
import { findNeighbour } from './judgeState';
import { fullName, type TabletSlot } from './types';

/** A save takes far less. The judge does not wait for a server that is down. */
const ANSWER_WAIT_MS = 1_500;

/** In the bar of the round: saved, not sent, needs the judge, open. */
function segmentColor(state: ReturnType<GradeDrafts['get']>, issue: ReturnType<typeof gradeIssue>) {
  if (issue) return issue.isError ? 'bg-destructive' : 'bg-warning';
  return state.saved ? 'bg-success' : 'bg-primary/20';
}

/** One starter: who it is, the grade and the way to the next one. */
export function StarterForm({
  slot,
  slots,
  drafts,
  fromReview = false,
  isPast = false,
  takeFocus,
  onMove,
}: {
  slot: TabletSlot;
  /** The round, only the starter itself when `isPast`. */
  slots: readonly TabletSlot[];
  drafts: GradeDrafts;
  fromReview?: boolean;
  /** A single grade of a confirmed round. */
  isPast?: boolean;
  /** Not when it appears by itself: the judge may be typing for someone else. */
  takeFocus: boolean;
  onMove: (view: 'review' | string) => void;
}) {
  const { t } = useTranslation(['judging', 'common']);
  const [showRequired, setShowRequired] = useState(false);
  const firstInput = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  const state = drafts.get(slot);
  const key = draftKey(slot);
  const index = slots.findIndex(({ entryId }) => entryId === slot.entryId);
  const next = findNeighbour(slots, slot.entryId, 1);
  const previous = findNeighbour(slots, slot.entryId, -1);

  const isShown = useRef(false);
  const initial = useRef({ takeFocus, isDirty: state.isDirty });

  useEffect(() => {
    isShown.current = true;
    const input = firstInput.current;
    if (initial.current.takeFocus) {
      if (!input) heading.current?.focus();
      input?.focus();
      // What is being typed goes on, a saved grade is replaced.
      input?.setSelectionRange(
        initial.current.isDirty ? input.value.length : 0,
        input.value.length,
      );
    }
    return () => {
      isShown.current = false;
    };
  }, []);

  const fields = useRef<HTMLDivElement>(null);
  const needsAnswer = state.isConflict || state.isWaiting;
  useEffect(() => {
    // In large type the question would appear behind the buttons.
    if (needsAnswer) fields.current?.lastElementChild?.scrollIntoView?.({ block: 'nearest' });
  }, [needsAnswer]);

  function moveOn() {
    onMove(fromReview ? 'review' : (next?.entryId ?? 'review'));
  }

  async function finish(answer: Promise<GradeResult>) {
    const late = new Promise<null>((resolve) => setTimeout(() => resolve(null), ANSWER_WAIT_MS));
    const result = await Promise.race([answer, late]);
    // Without an answer the grade stays on this device and is sent again by itself.
    const isKept = result === null || result.ok || result.code === 'OFFLINE';
    // The judge may have opened someone else meanwhile and be typing there.
    if (isKept && isShown.current) moveOn();
  }

  function submit() {
    if (slot.withdrawn) return moveOn();
    if (state.isSaving || state.isConflict) return;
    if (!state.evaluated.grade) {
      setShowRequired(true);
      firstInput.current?.focus();
      return;
    }
    if (!state.isDirty) return moveOn();
    void finish(drafts.submit(key));
  }

  return (
    <form
      noValidate
      className="grid grid-cols-1 gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {isPast ? (
        <p className="rounded-xl bg-warning px-5 py-3 text-lg font-semibold text-warning-foreground">
          {t('pastRound')}
        </p>
      ) : (
        <div className="flex items-center gap-4">
          <p className="shrink-0 text-lg text-muted-foreground">
            {t('position', { position: index + 1, total: slots.length })}
          </p>
          <div
            role="progressbar"
            aria-label={t('position', { position: index + 1, total: slots.length })}
            aria-valuenow={index + 1}
            aria-valuemin={1}
            aria-valuemax={slots.length}
            className="flex flex-1 gap-1"
          >
            {slots.map((item) => {
              const itemState = drafts.get(item);
              const issue = gradeIssue(itemState, t);
              return (
                <span
                  key={item.entryId}
                  title={issue?.title}
                  className={cn(
                    'h-3 flex-1 rounded-sm',
                    item.entryId === slot.entryId
                      ? 'bg-foreground'
                      : segmentColor(itemState, issue),
                  )}
                />
              );
            })}
          </div>
        </div>
      )}

      <div className="grid gap-1.5 text-center">
        <h2
          ref={heading}
          tabIndex={-1}
          className={cn(
            'font-display text-4xl leading-[1.05] wrap-anywhere outline-none @md:text-5xl @2xl:text-7xl',
            slot.withdrawn && 'text-muted-foreground line-through',
          )}
        >
          {fullName(slot)}
        </h2>
        <p className="text-lg wrap-anywhere @md:text-xl @2xl:text-2xl">
          {slot.clubName} ·{' '}
          <span className="font-bold">
            {categoryName(slot.category, t)} {t(`sexShort.${slot.sex}`)}
          </span>
        </p>
      </div>

      {slot.withdrawn ? (
        <div className="grid justify-items-center gap-2 text-center">
          <Badge variant="destructive" className="px-3 py-1 text-xl">
            {t('withdrawn')}
          </Badge>
          <p className="text-lg">{t('withdrawnText')}</p>
        </div>
      ) : (
        // Attempts and the grade they give are in one line, so the buttons need no scrolling.
        <div
          ref={fields}
          className="mx-auto grid w-full max-w-2xl grid-cols-1 gap-4 @2xl:[&_div:has(>input)]:flex-1 @2xl:[&_div:has(>input)]:basis-32 [&_input]:h-18 [&_input]:rounded-xl [&_input]:border-2 [&_input]:text-5xl [&_input]:[font-stretch:85%] @md:[&_input]:h-24 @md:[&_input]:text-6xl"
        >
          <GradeInputs
            large
            fields={state.fields}
            evaluated={state.evaluated}
            rule={slot.inputRule}
            name={fullName(slot)}
            showRequired={showRequired}
            disabled={state.isSaving}
            firstInput={firstInput}
            onChange={(fields) => drafts.change(slot, fields)}
            onSubmit={submit}
          />
          {!state.isConflict && !state.rejected && !state.isWaiting && (
            // As high as it gets, so that the buttons stay where they are.
            <SaveState
              state={state}
              className={cn(
                'min-h-13 justify-center rounded-xl px-4 text-xl font-semibold [&>svg]:size-6',
                !state.isSaving &&
                  (state.isDirty
                    ? 'bg-warning text-warning-foreground dark:text-warning-foreground'
                    : state.saved && 'bg-success text-success-foreground'),
              )}
            />
          )}
          {state.isConflict && (
            <ConflictNotice
              state={state}
              onUseSaved={() => drafts.discard(key)}
              onUseOwn={() => void finish(drafts.overwrite(key, state.saved))}
            />
          )}
        </div>
      )}

      <div
        data-slot="form-actions"
        className="sticky bottom-0 z-10 -mx-4 flex flex-wrap justify-between gap-3 bg-background px-4 py-2 sm:-mx-6 sm:px-6"
      >
        <Button
          type="button"
          variant="outline"
          className="h-16 rounded-xl px-5 text-lg @md:h-20 @md:px-6 @md:text-xl"
          disabled={!(previous || isPast) || state.isSaving}
          onClick={() => onMove(previous?.entryId ?? 'review')}
        >
          <ArrowLeftIcon aria-hidden className="size-6" />
          {t('common:actions.back')}
        </Button>
        <Button
          type="submit"
          className="h-auto grow rounded-xl px-6 py-4 text-xl whitespace-normal @md:py-6 @md:text-2xl @2xl:max-w-xl"
          disabled={state.isSaving || state.isConflict}
        >
          {state.isSaving && <LoaderCircleIcon aria-hidden className="size-6 animate-spin" />}
          {isPast
            ? t('common:actions.save')
            : fromReview
              ? t('toReviewAgain')
              : next
                ? t('common:actions.next')
                : t('toReview')}
          <ArrowRightIcon aria-hidden className="size-6" />
        </Button>
      </div>
      {!isPast && (
        <p className="truncate text-center text-xl text-muted-foreground">
          {next ? t('nextUp', { name: fullName(next) }) : t('lastOfRound')}
        </p>
      )}
    </form>
  );
}
