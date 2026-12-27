import { cn } from '@codeware/shared/util/ui';

/** The desk's icon, sized and rounded by the caller */
export const BrandMark = ({ className }: { className?: string }) => (
  <img
    className={cn('flex-none', className)}
    src={`${import.meta.env.BASE_URL}icons/icon-192.png`}
    alt=""
  />
);
