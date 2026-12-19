import type { SerializedEditorState } from '@payloadcms/richtext-lexical/lexical';
import { render } from '@testing-library/react';

import { RichText } from './RichText';

vi.mock('../providers/PayloadProvider', () => ({
  usePayload: () => ({ locale: 'en', localizePath: (path: string) => path })
}));

const text = (value: string) => ({
  type: 'text',
  text: value,
  format: 0,
  detail: 0,
  mode: 'normal',
  style: '',
  version: 1
});

const paragraph = (value: string) => ({
  type: 'paragraph',
  format: '',
  indent: 0,
  version: 1,
  direction: 'ltr',
  children: [text(value)]
});

const root = (children: Array<unknown>) =>
  ({
    root: {
      type: 'root',
      format: '',
      indent: 0,
      version: 1,
      direction: 'ltr',
      children
    }
  }) as unknown as SerializedEditorState;

const block = (fields: Record<string, unknown>) => ({
  type: 'block',
  format: '',
  version: 2,
  fields
});

const cell = (value: string, headerState: number) => ({
  type: 'tablecell',
  headerState,
  colSpan: 1,
  rowSpan: 1,
  version: 1,
  children: [paragraph(value)]
});

const row = (cells: Array<unknown>) => ({
  type: 'tablerow',
  version: 1,
  children: cells
});

const table = {
  type: 'table',
  version: 1,
  children: [
    row([cell('Flag', 1), cell('Effect', 1)]),
    row([cell('--yes', 0), cell('Skips prompts', 0)])
  ]
};

const code = block({
  blockType: 'code',
  language: 'sh',
  code: 'pnpm nx dev cms\npnpm nx seed cms'
});

const alert = (kind: string) =>
  block({
    blockType: 'alert',
    kind,
    content: root([paragraph('Mind this')])
  });

describe('RichText', () => {
  describe('docs variant', () => {
    it('gives the code a header with the language and a copy button', () => {
      const { container, getAllByLabelText } = render(
        <RichText data={root([code])} variant="docs" />
      );

      expect(container.querySelector('figure')?.textContent).toContain('sh');
      expect(getAllByLabelText('Copy code').length).toBeGreaterThan(0);
    });

    it('draws code without line numbers', () => {
      const { container } = render(
        <RichText data={root([code])} variant="docs" />
      );

      expect(container.querySelector('.text-right.select-none')).toBeNull();
    });

    it.each(['note', 'tip', 'important', 'warning', 'caution'])(
      'draws a %s alert with its accent bar',
      (kind) => {
        const { container } = render(
          <RichText data={root([alert(kind)])} variant="docs" />
        );
        const el = container.querySelector(`[data-kind="${kind}"]`);

        expect(el?.className).toContain('border-l-3');
        expect(el?.className).toContain('border-l-');
      }
    );

    it('draws a table in a bordered box that scrolls', () => {
      const { container } = render(
        <RichText data={root([table])} variant="docs" />
      );

      expect(
        container.querySelector('[data-slot="table-container"]')?.className
      ).toContain('overflow-x-auto');
      expect(container.querySelectorAll('th')).toHaveLength(2);
      expect(container.querySelectorAll('td')).toHaveLength(2);
      expect(container.querySelector('.lexical-table-container')).toBeNull();
    });
  });

  describe('inside an alert', () => {
    const nested = (variant?: 'docs') =>
      render(
        <RichText
          data={root([
            block({
              blockType: 'alert',
              kind: 'note',
              content: root([table, code])
            })
          ])}
          variant={variant}
        />
      ).container;

    it('draws a table and code the docs way in the docs variant', () => {
      const container = nested('docs');

      expect(
        container.querySelector('[data-slot="table-container"]')
      ).toBeTruthy();
      expect(container.querySelector('figure')).toBeTruthy();
    });

    it('draws them as before in the default variant', () => {
      const container = nested();

      expect(container.querySelector('.lexical-table-container')).toBeTruthy();
      expect(container.querySelector('figure')).toBeNull();
    });
  });

  describe('default variant', () => {
    it('keeps the code without a header and with line numbers', () => {
      const { container, getAllByLabelText } = render(
        <RichText data={root([code])} />
      );

      expect(container.querySelector('figure')).toBeNull();
      expect(container.querySelector('.text-right.select-none')).toBeTruthy();
      // The copy button sits in the panel's corner
      expect(getAllByLabelText('Copy code')[0]?.className).toContain(
        'absolute'
      );
    });

    it('keeps the alert as it was', () => {
      const { container } = render(<RichText data={root([alert('tip')])} />);
      const el = container.querySelector('[data-kind="tip"]');

      expect(el?.className).not.toContain('border-l-3');
    });

    it('keeps the table as Payload draws it', () => {
      const { container } = render(<RichText data={root([table])} />);

      expect(container.querySelector('.lexical-table-container')).toBeTruthy();
      expect(
        container.querySelector('[data-slot="table-container"]')
      ).toBeNull();
    });
  });
});
