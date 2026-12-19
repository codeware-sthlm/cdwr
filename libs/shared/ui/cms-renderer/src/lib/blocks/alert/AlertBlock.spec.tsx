import type { AlertBlock as AlertBlockProps } from '@codeware/shared/util/payload-types';
import { render, screen } from '@testing-library/react';

import { AlertBlock } from './AlertBlock';

const payload = vi.hoisted(() => ({ locale: 'en' }));

vi.mock('../../providers/PayloadProvider', () => ({
  usePayload: () => payload
}));

beforeEach(() => {
  payload.locale = 'en';
});

const body = (text: string): AlertBlockProps['content'] =>
  ({
    root: {
      type: 'root',
      format: '',
      indent: 0,
      version: 1,
      direction: 'ltr',
      children: [
        {
          type: 'paragraph',
          format: '',
          indent: 0,
          version: 1,
          direction: 'ltr',
          children: [
            {
              type: 'text',
              text,
              format: 0,
              detail: 0,
              mode: 'normal',
              style: '',
              version: 1
            }
          ]
        }
      ]
    }
  }) as AlertBlockProps['content'];

describe('AlertBlock', () => {
  it.each([
    ['note', 'Note'],
    ['tip', 'Tip'],
    ['important', 'Important'],
    ['warning', 'Warning'],
    ['caution', 'Caution']
  ] as const)('draws the title of a %s', (kind, title) => {
    render(
      <AlertBlock blockType="alert" kind={kind} content={body('Mind this')} />
    );

    expect(screen.getByText(title)).toBeTruthy();
  });

  it('falls back to a note for a kind that is an Object.prototype key', () => {
    render(
      <AlertBlock
        blockType="alert"
        kind={'constructor' as unknown as AlertBlockProps['kind']}
        content={body('Mind this')}
      />
    );

    expect(screen.getByText('Note')).toBeTruthy();
  });

  it("draws the title in the reader's language", () => {
    payload.locale = 'sv';

    render(
      <AlertBlock blockType="alert" kind="warning" content={body('Akta')} />
    );

    expect(screen.getByText('Varning')).toBeTruthy();
  });

  it('draws the body text', () => {
    render(
      <AlertBlock
        blockType="alert"
        kind="note"
        content={body('Back up before you start')}
      />
    );

    expect(screen.getByText('Back up before you start')).toBeTruthy();
  });

  it('draws the body with the renderer it is given', () => {
    render(
      <AlertBlock
        blockType="alert"
        kind="tip"
        content={body('ignored')}
        renderContent={() => <p>from the host</p>}
      />
    );

    expect(screen.getByText('from the host')).toBeTruthy();
    expect(screen.queryByText('ignored')).toBeNull();
  });
});
