/** Ten distinct hues that stay readable on white and on dark surfaces. */
export const COLLAB_PALETTE = [
  '#e11d48',
  '#ea580c',
  '#ca8a04',
  '#16a34a',
  '#0d9488',
  '#0284c7',
  '#4f46e5',
  '#9333ea',
  '#c026d3',
  '#78716c'
] as const;

/** A stable colour for an id: FNV-1a hash into the palette. */
export const colorFor = (id: string): string => {
  let hash = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return COLLAB_PALETTE[hash % COLLAB_PALETTE.length] as string;
};
