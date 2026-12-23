import { Button } from '@codeware/shared/ui/shadcn/components/button';
import type { ReactNode } from 'react';

import type { MenuItem, Press, RowButton } from '../view/needs-buttons';

import { MoreMenu } from './more-menu';

type ButtonProps = {
  button: RowButton;
  /** The filled button, for the action that settles the row */
  primary: boolean;
  onPress: (press: Press) => void;
  /** Drawn after the label, such as the key that presses it */
  hint?: ReactNode;
};

/** A row's button: what it says and whether it can be pressed come from the row's buttons */
export const PressButton = ({
  button,
  primary,
  onPress,
  hint
}: ButtonProps) => (
  <Button
    type="button"
    size="sm"
    variant={primary ? 'default' : 'outline'}
    className="text-sm"
    disabled={button.disabled}
    title={button.title}
    data-press={button.press.kind}
    onClick={() => onPress(button.press)}
  >
    {button.label}
    {hint}
  </Button>
);

/**
 * The ⋯ menu of a row's other actions. A row with none keeps an empty slot of the
 * ⋯ button's size (`size-7`, `MoreMenu`'s `icon-sm`), so every row's buttons line up
 */
export const RowMenu = ({
  ticket,
  menu,
  onPress
}: {
  ticket: string;
  menu: readonly MenuItem[];
  onPress: (press: Press) => void;
}) =>
  menu.length ? (
    <MoreMenu
      label={`More actions for ${ticket}`}
      items={menu.map((i) => ({
        label: i.label,
        title: i.title,
        disabled: i.disabled,
        separated: i.separated,
        onSelect: () => onPress(i.press)
      }))}
    />
  ) : (
    <span aria-hidden="true" data-menu-slot="" className="size-7 shrink-0" />
  );
