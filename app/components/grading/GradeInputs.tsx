import { ChevronDownIcon } from 'lucide-react';
import { useId, useRef, type KeyboardEvent, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Input } from '~/components/ui/input';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '~/components/ui/dropdown-menu';
import { formatEntered, type EvaluatedFields, type GradeFields } from '~/lib/domain/gradeInput';
import { cn } from '~/lib/utils';
import type { InputRule } from '~/modules/types';

/**
 * The fields of one grade: the final grade, or attempts with the final grade computed from them.
 * Enter moves through the attempts and then submits.
 */
export function GradeInputs({
  fields,
  evaluated,
  rule,
  name,
  large = false,
  compact = false,
  showRequired = false,
  disabled = false,
  choices,
  firstInput,
  onChange,
  onSubmit,
}: {
  fields: GradeFields;
  evaluated: EvaluatedFields;
  rule: InputRule;
  /** Whose grade it is. Labels are only visible in the large version. */
  name: string;
  large?: boolean;
  /** In a table with a column per apparatus. */
  compact?: boolean;
  /** Missing values are only errors after trying to save. */
  showRequired?: boolean;
  disabled?: boolean;
  /**
   * Values to pick from a menu, for each attempt or the grade alone. Given, every field is wide
   * enough for the menu's button, so that the fields of a list line up.
   */
  choices?: number[][];
  firstInput?: RefObject<HTMLInputElement | null>;
  onChange: (fields: GradeFields) => void;
  onSubmit: () => void;
}) {
  const { t } = useTranslation('judging');
  const id = useId();
  const container = useRef<HTMLDivElement>(null);
  const count = fields.attempts.length;
  const isDirect = fields.final.trim() !== '';
  const width = compact ? (choices ? 'w-24' : 'w-18') : choices ? 'w-30' : 'w-24';

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>, index: number) {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const inputs = container.current?.querySelectorAll('input');
    const isLast = index >= count - 1;
    if (isLast || evaluated.errors.attempts[index]) onSubmit();
    else inputs?.[index + 1]?.focus();
  }

  const finalLabel =
    count === 0
      ? t('input.grade')
      : evaluated.usesAttempts
        ? t(`input.finalComputed.${rule.aggregation}`)
        : t('input.final');
  const computed = evaluated.grade ? formatEntered(evaluated.grade.value) : '';

  const controls = [
    ...fields.attempts.map((value, index) => ({
      key: `attempt${index}`,
      label: t('input.attempt', { number: index + 1 }),
      value,
      error: evaluated.errors.attempts[index],
      readOnly: false,
      disabled: isDirect && !evaluated.usesAttempts,
      onChange: (next: string) =>
        onChange({ ...fields, attempts: fields.attempts.with(index, next) }),
      index,
    })),
    {
      key: 'final',
      label: finalLabel,
      value: evaluated.usesAttempts ? computed : fields.final,
      error: evaluated.isEmpty && count === 0 ? ('REQUIRED' as const) : evaluated.errors.final,
      readOnly: evaluated.usesAttempts,
      disabled: false,
      onChange: (next: string) => onChange({ ...fields, final: next }),
      index: count,
    },
  ];
  const emptyError = count > 0 && evaluated.isEmpty && showRequired;

  function shownError<Error>(error: Error) {
    return error === 'REQUIRED' && !showRequired ? null : error;
  }
  const lineId = `${id}-errors`;
  const errors = new Set(controls.map(({ error }) => shownError(error)).filter((error) => !!error));
  if (emptyError) errors.add('REQUIRED');

  return (
    <div
      ref={container}
      className={cn(
        'flex flex-wrap',
        // A label that wraps must not push its field below the others in the same line.
        large ? 'items-stretch gap-4' : cn('items-start', compact ? 'gap-1' : 'gap-2'),
        // Attempts and the final grade stay next to each other, errors go below.
        compact && count > 0 && (choices ? 'w-74' : 'w-57'),
      )}
    >
      {controls.map((control, position) => {
        const error = shownError(control.error);
        const errorId = large ? lineId : `${id}-${control.key}-error`;
        const options = control.readOnly ? [] : (choices?.[control.index] ?? []).map(formatEntered);
        const input = (
          <Input
            ref={position === 0 ? firstInput : undefined}
            id={`${id}-${control.key}`}
            type="text"
            inputMode="decimal"
            enterKeyHint={control.index < count - 1 ? 'next' : 'send'}
            autoComplete="off"
            value={control.value}
            placeholder={
              large
                ? undefined
                : compact
                  ? control.index < count
                    ? `${control.index + 1}.`
                    : count > 0
                      ? t('input.grade')
                      : undefined
                  : control.label
            }
            readOnly={control.readOnly}
            tabIndex={control.readOnly ? -1 : undefined}
            disabled={disabled || control.disabled}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? errorId : undefined}
            className={cn(
              'tabular-nums',
              large
                ? 'h-20 px-0 text-center text-5xl font-bold md:text-5xl'
                : cn('h-9 text-right text-base md:text-base', width, compact && 'px-2'),
              control.readOnly && 'bg-muted font-bold',
              // Room for the menu's button.
              options.length > 0 && 'pr-8',
            )}
            onChange={(event) => control.onChange(event.target.value)}
            onKeyDown={(event) => onKeyDown(event, control.index)}
          />
        );
        return (
          <div
            key={control.key}
            className={cn(
              'grid gap-1.5',
              large ? 'content-end' : 'content-start',
              large && (control.key === 'final' ? 'basis-full' : 'flex-1 basis-32'),
            )}
          >
            <label
              htmlFor={`${id}-${control.key}`}
              className={cn(large ? 'text-lg font-medium' : 'sr-only')}
            >
              {control.label}
              {!large && ` ${name}`}
            </label>
            {options.length > 0 ? (
              // The likely values in a menu at the field, which takes any other.
              <div className="relative">
                {input}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      disabled={disabled || control.disabled}
                      aria-label={t('input.choices', { label: control.label, name })}
                      className="absolute inset-y-0 right-0 flex w-8 items-center justify-center rounded-r-md text-muted-foreground hover:text-foreground disabled:opacity-50"
                    >
                      <ChevronDownIcon aria-hidden className="size-4" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuRadioGroup value={control.value} onValueChange={control.onChange}>
                      {options.map((option) => (
                        <DropdownMenuRadioItem key={option} value={option} className="tabular-nums">
                          {option}
                        </DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuRadioGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            ) : (
              input
            )}
            {!large && error && (
              <p id={errorId} className={cn('text-xs font-medium text-destructive', width)}>
                {t(`input.errors.${error}`)}
              </p>
            )}
          </div>
        );
      })}
      {large && (
        // Always there, so that nothing below moves.
        <p
          id={lineId}
          role={emptyError ? 'alert' : undefined}
          className={cn(
            'min-h-7 basis-full',
            errors.size > 0 ? 'text-lg font-medium text-destructive' : 'text-muted-foreground',
          )}
        >
          {errors.size > 0
            ? [...errors].map((error) => t(`input.errors.${error}`)).join(' ')
            : count > 0 && t('input.directHint')}
        </p>
      )}
      {!large && emptyError && (
        <p className="w-full text-xs font-medium text-destructive">{t('input.errors.REQUIRED')}</p>
      )}
    </div>
  );
}
