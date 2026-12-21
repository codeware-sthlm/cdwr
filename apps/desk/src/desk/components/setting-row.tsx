import { Card } from '@codeware/shared/ui/shadcn/components/card';
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle
} from '@codeware/shared/ui/shadcn/components/item';
import { cn } from '@codeware/shared/util/ui';
import type {
  ComponentProps,
  ComponentPropsWithoutRef,
  ReactNode
} from 'react';

// The rows and cards the Agent and Guard pages share: a titled card of settings, each row a main
// column with what it is and, on the right, its value or button.

/** A card's small label: tracked uppercase mono, a heading or a plain span */
export const SectionLabel = ({
  as: Tag = 'span',
  className,
  ...props
}: ComponentPropsWithoutRef<'span'> & { as?: 'h2' | 'h3' | 'span' }) => (
  <Tag
    className={cn(
      'font-mono text-xs font-medium tracking-widest text-muted-foreground uppercase',
      className
    )}
    {...props}
  />
);

/** A section of a page: a titled card, and the file or table it is read from */
export const SettingsCard = ({
  title,
  src,
  className,
  children
}: {
  title: string;
  src?: string;
  className?: string;
  children: ReactNode;
}) => (
  <Card
    className={cn('gap-3 px-4 py-4 ring-border', className)}
    data-section={title}
  >
    <div className="flex items-center justify-between gap-2">
      <SectionLabel as="h2" className="cap-label">
        {title}
      </SectionLabel>
      {src ? <SectionLabel>{src}</SectionLabel> : null}
    </div>
    {children}
  </Card>
);

/** One setting: a main column, and on the right what it is set to or a button */
export const SettingRow = ({
  children,
  aside,
  className,
  ...props
}: Omit<ComponentProps<typeof Item>, 'children'> & {
  children: ReactNode;
  aside?: ReactNode;
}) => (
  <Item
    className={cn(
      'flex-nowrap items-start justify-between gap-4 rounded-none border-0 border-t border-border p-0 py-3 first:border-t-0 first:pt-0',
      className
    )}
    {...props}
  >
    <ItemContent className="min-w-0 gap-0.5">{children}</ItemContent>
    {aside ? <ItemActions className="min-w-0">{aside}</ItemActions> : null}
  </Item>
);

/** A setting's name */
export const SettingTitle = ({
  className,
  ...props
}: ComponentProps<typeof ItemTitle>) => (
  <ItemTitle
    className={cn('line-clamp-none w-auto leading-5 font-bold', className)}
    {...props}
  />
);

/** A setting's quiet line under its name */
export const SettingLine = ({
  className,
  ...props
}: ComponentProps<typeof ItemDescription>) => (
  <ItemDescription
    className={cn('line-clamp-none text-xs leading-4', className)}
    {...props}
  />
);
