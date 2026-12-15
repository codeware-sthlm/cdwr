import { Card, CardContent } from '@codeware/shared/ui/shadcn/components/card';
import { cn } from '@codeware/shared/util/ui';
import { ArrowRightIcon } from '@heroicons/react/24/outline';

import type { IconComponent, LinkComponent } from './types';

export type TaskCardProps = {
  href: string;
  label: string;
  description: string;
  icon: IconComponent;
  linkComponent?: LinkComponent;
  className?: string;
};

/** Primary "what would you like to do?" shortcut card. */
export function TaskCard({
  href,
  label,
  description,
  icon: Icon,
  linkComponent: LinkComp = 'a',
  className
}: TaskCardProps) {
  return (
    <LinkComp
      href={href}
      className={cn(
        'group block rounded-xl ring-offset-background focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none',
        className
      )}
    >
      <Card variant="bordered" interactive className="h-full gap-0 py-0">
        <CardContent className="flex h-full items-center gap-3.5 p-4.5">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-brand-600">
            <Icon className="size-5 text-white" aria-hidden />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-foreground">{label}</p>
            <p className="mt-0.5 text-xs leading-snug text-muted-foreground">
              {description}
            </p>
          </div>
          <ArrowRightIcon
            className="size-4 shrink-0 text-muted-foreground transition-[translate,color] duration-150 group-hover:translate-x-0.5 group-hover:text-(--link)"
            aria-hidden
          />
        </CardContent>
      </Card>
    </LinkComp>
  );
}
