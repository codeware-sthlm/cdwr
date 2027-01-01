import { Button } from '@codeware/shared/ui/shadcn/components/button';
import {
  ButtonGroup,
  ButtonGroupText
} from '@codeware/shared/ui/shadcn/components/button-group';

import { NONE } from '../format';
import type { ControlView } from '../model';
import { type StepControl, busy, statusText } from '../view/controls';

// The desk's control buttons as components; shown only with a control token

/** What the state says next to its button; nothing when idle */
export const ControlStatus = ({ view }: { view: ControlView }) => {
  const text = statusText(view);
  return text ? (
    <small
      className={
        view.state === 'refused'
          ? `ctl-status ${view.state} text-xs text-warn-text`
          : `ctl-status ${view.state} text-xs text-muted-foreground`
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
};

export const CmdButton = ({ cmd, label, view, onClick }: CmdProps) => (
  <Button
    variant="outline"
    size="sm"
    data-cmd={cmd}
    disabled={busy(view)}
    onClick={onClick}
  >
    {label}
  </Button>
);

type StepGroupProps = {
  /** Names the group in `data-step` and the buttons' test hooks */
  control: string;
  /** The group's accessible name */
  label: string;
  range: { min: number; max: number; step: number };
  draft: number | null;
  disabled: boolean;
  fmt: (n: number) => string;
  onStep: (delta: number) => void;
};

/** A `−` draft `+` group */
export const StepGroup = ({
  control,
  label,
  range,
  draft,
  disabled,
  fmt,
  onStep
}: StepGroupProps) => {
  const at = draft ?? range.min;
  return (
    <ButtonGroup aria-label={label}>
      <Button
        variant="outline"
        size="icon-sm"
        data-step={`${control}:${-range.step}`}
        aria-label="Decrease"
        disabled={disabled || at <= range.min}
        onClick={() => onStep(-range.step)}
      >
        −
      </Button>
      <ButtonGroupText asChild>
        <b className="ctl-draft min-w-8 justify-center text-center font-mono text-sm font-semibold tabular-nums">
          {draft === null ? NONE : fmt(draft)}
        </b>
      </ButtonGroupText>
      <Button
        variant="outline"
        size="icon-sm"
        data-step={`${control}:${range.step}`}
        aria-label="Increase"
        disabled={disabled || at >= range.max}
        onClick={() => onStep(range.step)}
      >
        +
      </Button>
    </ButtonGroup>
  );
};

type StepperProps = {
  control: StepControl;
  /** The stepper group's accessible name */
  label: string;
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
  label,
  range,
  current,
  draft,
  view,
  fmt,
  onStep,
  onApply
}: StepperProps) => {
  const off = busy(view);
  return (
    <>
      <div className="ctl-stepper inline-flex items-center gap-1.5">
        <StepGroup
          control={control}
          label={label}
          range={range}
          draft={draft}
          disabled={off}
          fmt={fmt}
          onStep={onStep}
        />
        <Button
          variant="outline"
          size="sm"
          className="ctl-apply"
          data-apply={control}
          disabled={off || draft === null || draft === current}
          onClick={onApply}
        >
          Apply
        </Button>
      </div>
      <ControlStatus view={view} />
    </>
  );
};
