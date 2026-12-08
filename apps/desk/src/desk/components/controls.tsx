import { buttonVariants } from '@codeware/shared/ui/shadcn/components/button';

import { NONE } from '../format';
import type { ControlView } from '../model';
import { busy, statusText } from '../view/controls';

// The desk's control buttons as components; shown only with a control token

/** The compact control button's utilities, after its `pf-mini` class: shadcn's small outline button */
export const MINI = buttonVariants({ variant: 'outline', size: 'sm' });
const STEP = buttonVariants({ variant: 'outline', size: 'icon-sm' });

/** What the state says next to its button; nothing when idle */
export const ControlStatus = ({ view }: { view: ControlView }) => {
  const text = statusText(view);
  return text ? (
    <small
      className={
        view.state === 'refused'
          ? `ctl-status ${view.state} text-warn-text text-xs`
          : `ctl-status ${view.state} text-muted-foreground text-xs`
      }
      role="status"
    >
      {text}
    </small>
  ) : null;
};

type CmdProps = {
  cmd: string;
  label: string;
  view: ControlView;
  onClick: () => void;
  /** The button's class, where it sits among buttons of another style */
  className?: string;
};

export const CmdButton = ({
  cmd,
  label,
  view,
  onClick,
  className = `pf-mini ${MINI}`
}: CmdProps) => (
  <button
    type="button"
    className={className}
    data-cmd={cmd}
    disabled={busy(view)}
    onClick={onClick}
  >
    {label}
  </button>
);

type StepperProps = {
  control: 'limit' | 'cap';
  range: { min: number; max: number; step: number };
  current: number | null;
  draft: number | null;
  view: ControlView;
  fmt: (n: number) => string;
  onStep: (delta: number) => void;
  onApply: () => void;
};

/** A `−` draft `+` group with Apply; `fmt` formats the draft */
export const Stepper = ({
  control,
  range,
  current,
  draft,
  view,
  fmt,
  onStep,
  onApply
}: StepperProps) => {
  const off = busy(view);
  const at = draft ?? range.min;
  return (
    <>
      <span className="ctl-stepper inline-flex items-center gap-1.5">
        <button
          type="button"
          className={`pf-mini ctl-step ${STEP}`}
          data-step={`${control}:${-range.step}`}
          aria-label="Decrease"
          disabled={off || at <= range.min}
          onClick={() => onStep(-range.step)}
        >
          −
        </button>
        <b className="ctl-draft min-w-8 text-center font-mono text-sm font-semibold tabular-nums">
          {draft === null ? NONE : fmt(draft)}
        </b>
        <button
          type="button"
          className={`pf-mini ctl-step ${STEP}`}
          data-step={`${control}:${range.step}`}
          aria-label="Increase"
          disabled={off || at >= range.max}
          onClick={() => onStep(range.step)}
        >
          +
        </button>
        <button
          type="button"
          className={`pf-mini ctl-apply ${MINI}`}
          data-apply={control}
          disabled={off || draft === null || draft === current}
          onClick={onApply}
        >
          Apply
        </button>
      </span>
      <ControlStatus view={view} />
    </>
  );
};

type ChoiceGroupProps<K extends string> = {
  label: string;
  choices: readonly { key: K; label: string; pressed: boolean }[];
  disabled: boolean;
  onPick: (key: K) => void;
};

/** A row of toggle buttons where one choice is pressed */
export const ChoiceGroup = <K extends string>({
  label,
  choices,
  disabled,
  onPick
}: ChoiceGroupProps<K>) => (
  <span
    className="inline-flex flex-wrap gap-1.5"
    role="group"
    aria-label={label}
  >
    {choices.map((choice) => (
      <button
        key={choice.key}
        type="button"
        className={`pf-mini ${MINI} text-muted-foreground aria-pressed:bg-secondary aria-pressed:text-foreground`}
        aria-pressed={choice.pressed}
        disabled={disabled}
        onClick={() => onPick(choice.key)}
      >
        {choice.label}
      </button>
    ))}
  </span>
);
