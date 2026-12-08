// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RowMenu } from './row-actions';

afterEach(() => cleanup());

describe('RowMenu', () => {
  it('keeps an empty slot of the ⋯ button’s size for a row with no menu', () => {
    const { container } = render(
      <RowMenu ticket="COD-1" menu={[]} onPress={vi.fn()} />
    );
    const slot = container.querySelector('[data-menu-slot]');
    expect(slot?.getAttribute('aria-hidden')).toBe('true');
    expect(slot?.className).toContain('size-7');
    expect(container.querySelector('[data-more]')).toBeNull();
    expect(container.querySelector('button')).toBeNull();
  });

  it('draws the ⋯ button and no slot for a row with a menu', () => {
    const { container } = render(
      <RowMenu
        ticket="COD-1"
        menu={[
          {
            label: 'Discard',
            press: { kind: 'url', url: 'https://x.test/' },
            disabled: false
          }
        ]}
        onPress={vi.fn()}
      />
    );
    expect(container.querySelector('[data-more]')).not.toBeNull();
    expect(container.querySelector('[data-menu-slot]')).toBeNull();
  });
});
