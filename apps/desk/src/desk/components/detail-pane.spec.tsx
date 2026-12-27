// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DetailPane } from './detail-pane';
import { stubDom } from './dom-stubs';

afterEach(cleanup);

const mount = (phone = false) => {
  stubDom(phone);
  const onClose = vi.fn();
  const utils = render(
    <DetailPane
      label="Thing X"
      header={<span>the id</span>}
      title="The title"
      actions={<button type="button">Act</button>}
      onClose={onClose}
    >
      <p>a section</p>
    </DetailPane>
  );
  return { ...utils, onClose };
};

describe('DetailPane', () => {
  it('draws the header, the title, the actions and the sections', () => {
    mount();
    const pane = screen.getByRole('complementary', { name: 'Thing X' });
    expect(pane.textContent).toContain('the id');
    expect(screen.getByRole('heading', { name: 'The title' })).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Act' })).not.toBeNull();
    expect(screen.getByText('a section')).not.toBeNull();
  });

  it('closes from the close button on a wide screen and the back button on a narrow one', () => {
    const { onClose } = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Close pane' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back to the list' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('says where the back button goes on a phone, and leaves the arrow alone on a wider screen', () => {
    mount(true);
    expect(
      screen.getByRole('button', { name: 'Back to the list' }).textContent
    ).toBe('Back to the list');
    cleanup();
    mount(false);
    expect(
      screen.getByRole('button', { name: 'Back to the list' }).textContent
    ).toBe('');
  });

  // Its layout, a column of its own from xl that scrolls inside itself and the whole page
  // below, has no meaning in jsdom: apps/desk-e2e measures it in a browser
});
