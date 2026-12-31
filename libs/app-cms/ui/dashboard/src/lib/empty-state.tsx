import type React from 'react';

import type { IconComponent } from './types';

export type EmptyStateProps = {
  icon: IconComponent;
  title: string;
  description?: string;
  /** Optional call to action, e.g. an outline button. */
  children?: React.ReactNode;
};

/** Centered panel placeholder when a list has nothing to show. */
export function EmptyState({
  icon: Icon,
  title,
  description,
  children
}: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center gap-1 px-4 py-8 text-center">
      <div className="mb-1.5 flex size-10 items-center justify-center rounded-full bg-accent">
        <Icon className="size-5 text-muted-foreground" aria-hidden />
      </div>
      <p className="text-sm font-medium text-foreground">{title}</p>
      {description && (
        <p className="text-xs text-muted-foreground">{description}</p>
      )}
      {children && <div className="mt-2.5">{children}</div>}
    </div>
  );
}
