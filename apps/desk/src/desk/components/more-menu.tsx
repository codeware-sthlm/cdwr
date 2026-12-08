import { Button } from '@codeware/shared/ui/shadcn/components/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@codeware/shared/ui/shadcn/components/dropdown-menu';
import { Ellipsis } from 'lucide-react';
import { Fragment, type Ref } from 'react';

export type MoreItem = {
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  title?: string;
  /** A rule above it, where the last group starts */
  separated?: boolean;
  /** For a test or a script to find the item by */
  data?: string;
};

type Props = {
  /** What the ⋯ button is called, and the menu with it */
  label: string;
  items: readonly MoreItem[];
  className?: string;
  /** The ⋯ button, for a caller that returns focus to it */
  triggerRef?: Ref<HTMLButtonElement>;
  /** When the menu has closed and would hand focus back to the button */
  onCloseAutoFocus?: (event: Event) => void;
};

/** The ⋯ button and the menu of the actions a row or a widget keeps beside its main one */
export const MoreMenu = ({
  label,
  items,
  className,
  triggerRef,
  onCloseAutoFocus
}: Props) => (
  <DropdownMenu>
    {/* `RowMenu`'s empty slot has this button's size: change the two together */}
    <DropdownMenuTrigger asChild>
      <Button
        ref={triggerRef}
        type="button"
        variant="outline"
        size="icon-sm"
        className={className}
        aria-label={label}
        data-more=""
      >
        <Ellipsis />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent
      align="end"
      className="w-52"
      aria-label={label}
      onCloseAutoFocus={onCloseAutoFocus}
    >
      {items.map((item) => (
        <Fragment key={item.label}>
          {item.separated ? <DropdownMenuSeparator /> : null}
          <DropdownMenuItem
            disabled={item.disabled}
            title={item.title}
            data-item={item.data}
            onSelect={item.onSelect}
          >
            {item.label}
          </DropdownMenuItem>
        </Fragment>
      ))}
    </DropdownMenuContent>
  </DropdownMenu>
);
