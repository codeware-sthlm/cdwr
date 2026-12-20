import type { LetterBlock as LetterBlockProps } from '@codeware/shared/util/payload-types';
import { render, screen } from '@testing-library/react';

import { LetterBlock } from './LetterBlock';
import { letterGallery } from './LetterBlock.gallery';

vi.mock('../../providers/PayloadProvider', () => ({
  usePayload: () => ({ localizePath: (path: string) => path, payloadUrl: '' })
}));

const { example } = letterGallery;

const setup = (props: Partial<LetterBlockProps> = {}) =>
  render(<LetterBlock {...example} {...props} />);

const signatureOf = (container: HTMLElement) =>
  container.querySelector('[data-slot="letter-signature"]');

describe('LetterBlock', () => {
  it('renders the heading and the text', () => {
    setup();

    expect(
      screen.getByRole('heading', { name: example.heading ?? '' })
    ).toBeTruthy();
    expect(screen.getByText(/Nu är den äntligen här/)).toBeTruthy();
  });

  it('draws the whole signature', () => {
    const { container } = setup();

    expect(signatureOf(container)).not.toBeNull();
    expect(screen.getByText('Varmt välkommen!')).toBeTruthy();
    expect(screen.getByText('Anna Lindqvist')).toBeTruthy();
    expect(screen.getByText('Vinresor & vinprovningar')).toBeTruthy();
  });

  it('has no signature element when every part is empty', () => {
    const { container } = setup({
      signature: { greeting: '', name: '  ', role: null }
    });

    expect(signatureOf(container)).toBeNull();
  });

  it('has no signature element without a signature', () => {
    const { container } = setup({ signature: undefined });

    expect(signatureOf(container)).toBeNull();
  });

  it('draws only the signature parts that are filled in', () => {
    const { container } = setup({
      signature: { name: 'Anna Lindqvist', role: '' }
    });

    expect(signatureOf(container)).not.toBeNull();
    expect(screen.getByText('Anna Lindqvist')).toBeTruthy();
    expect(screen.queryByText('Varmt välkommen!')).toBeNull();
    expect(screen.queryByText('Vinresor & vinprovningar')).toBeNull();
  });

  it('sets the column to a reading width', () => {
    const { container } = setup();

    expect(container.querySelector('section')?.className).toContain(
      'max-w-prose'
    );
  });

  it('keeps the rich text free of the global prose cap', () => {
    const { container } = setup();

    expect(container.querySelector('.prose')?.className).toContain(
      'max-w-none'
    );
  });
});
