import { describe, expect, it } from 'vitest';

import { COLLAB_PALETTE, colorFor } from './color';

describe('colorFor', () => {
  it('is stable for the same id', () => {
    expect(colorFor('user-42')).toBe(colorFor('user-42'));
  });

  it('stays within the palette', () => {
    for (let i = 0; i < 200; i++) {
      expect(COLLAB_PALETTE).toContain(colorFor(`id-${i}`));
    }
  });

  it('spreads ids over several colours', () => {
    const colors = new Set(
      Array.from({ length: 200 }, (_, i) => colorFor(`id-${i}`))
    );
    expect(colors.size).toBeGreaterThan(5);
  });

  it('has ten distinct palette colours', () => {
    expect(new Set(COLLAB_PALETTE).size).toBe(10);
  });
});
