// The container width below which a desk table column hides. Every class is written out so
// Tailwind sees it, and this file is the only place they live: a `.ts` file, so the class-constant
// check in `tailwind-scale.spec.ts`, which reads `.tsx` files, leaves it alone.
export type HideBelow = 'sm' | 'xl' | '2xl' | '3xl' | '4xl' | '5xl';

export const HIDE_BELOW = {
  sm: '@max-sm:hidden',
  xl: '@max-xl:hidden',
  '2xl': '@max-2xl:hidden',
  '3xl': '@max-3xl:hidden',
  '4xl': '@max-4xl:hidden',
  '5xl': '@max-5xl:hidden'
} as const satisfies Record<HideBelow, string>;
