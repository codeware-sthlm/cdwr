import { Button } from '@codeware/shared/ui/shadcn/components/button';
import {
  ButtonGroup,
  ButtonGroupText
} from '@codeware/shared/ui/shadcn/components/button-group';
import {
  ToggleGroup,
  ToggleGroupItem
} from '@codeware/shared/ui/shadcn/components/toggle-group';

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
  const at = draft ?? range.min;
  return (
    <>
      <div className="ctl-stepper inline-flex items-center gap-1.5">
        <ButtonGroup aria-label={label}>
          <Button
            variant="outline"
            size="icon-sm"
            data-step={`${control}:${-range.step}`}
            aria-label="Decrease"
            disabled={off || at <= range.min}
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
            disabled={off || at >= range.max}
            onClick={() => onStep(range.step)}
          >
            +
          </Button>
        </ButtonGroup>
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
  <ToggleGroup
    type="single"
    variant="segmented"
    size="sm"
    aria-label={label}
    className="flex-wrap"
    disabled={disabled}
    value={choices.find((choice) => choice.pressed)?.key ?? ''}
    onValueChange={(next) => {
      // Ignore deselection: one choice stays pressed
      const hit = choices.find((choice) => choice.key === next);
      if (hit) onPick(hit.key);
    }}
  >
    {choices.map((choice) => (
      <ToggleGroupItem key={choice.key} value={choice.key}>
        {choice.label}
      </ToggleGroupItem>
    ))}
  </ToggleGroup>
);
