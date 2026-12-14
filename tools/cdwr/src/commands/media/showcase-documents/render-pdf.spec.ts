import {
  encodeWinAnsi,
  parseBody,
  renderPdf,
  textWidth,
  wrap
} from './render-pdf';

const doc = (body: string) => ({
  header: 'Ljungtäppans samfällighetsförening',
  title: 'Stadgar',
  subtitle: 'Antagna av årsstämman',
  body
});

describe('parseBody', () => {
  it('reads headings, paragraphs, lists and tables', () => {
    expect(
      parseBody(
        [
          '## § 1 Namn',
          'Föreningen heter',
          'Ljungtäppan.',
          '',
          '- en',
          '- två',
          '| Post | Belopp |',
          '|---|---:|',
          '| Snö | 52 000 kr |',
          'Slut.'
        ].join('\n')
      )
    ).toEqual([
      { kind: 'heading', text: '§ 1 Namn' },
      { kind: 'paragraph', text: 'Föreningen heter Ljungtäppan.' },
      { kind: 'list', items: ['en', 'två'] },
      {
        kind: 'table',
        rows: [
          ['Post', 'Belopp'],
          ['Snö', '52 000 kr']
        ]
      },
      { kind: 'paragraph', text: 'Slut.' }
    ]);
  });

  it('starts a new table or list after a blank line', () => {
    expect(
      parseBody('| A | B |\n| 1 | 2 |\n\n| C | D |\n- a\n\n- b').map(
        (b) => b.kind
      )
    ).toEqual(['table', 'table', 'list', 'list']);
  });

  it('starts a new list after a paragraph', () => {
    expect(parseBody('- a\n\nText\n- b').map((b) => b.kind)).toEqual([
      'list',
      'paragraph',
      'list'
    ]);
  });
});

describe('encodeWinAnsi', () => {
  it('maps Swedish letters to Latin-1 and the dashes to their WinAnsi bytes', () => {
    expect(encodeWinAnsi('åäöÅÄÖ§')).toEqual([
      0xe5, 0xe4, 0xf6, 0xc5, 0xc4, 0xd6, 0xa7
    ]);
    expect(encodeWinAnsi('–•')).toEqual([0x96, 0x95]);
  });

  it('refuses a character the standard fonts lack', () => {
    expect(() => encodeWinAnsi('→')).toThrow(/U\+2192/);
  });
});

describe('wrap', () => {
  it('keeps every line within the width', () => {
    const text =
      'Styrelsen sammanträder första tisdagen i varje månad. '.repeat(8);
    const lines = wrap(text, 10.5, 200);
    expect(lines.length).toBeGreaterThan(5);
    for (const line of lines) expect(textWidth(line, 10.5)).toBeLessThan(200);
    expect(lines.join(' ')).toBe(text.trim());
  });

  it('measures an accented letter as the letter under it', () => {
    expect(textWidth('Å', 10)).toBe(textWidth('A', 10));
  });
});

describe('renderPdf', () => {
  const text = (file: Buffer) => file.toString('latin1');

  it('writes a PDF whose cross-reference table points at each object', () => {
    const out = text(
      renderPdf(doc('## Ändamål\n\nFöreningen förvaltar vägarna.'))
    );

    expect(out.startsWith('%PDF-1.4\n')).toBe(true);
    expect(out.trimEnd().endsWith('%%EOF')).toBe(true);
    const startxref = Number(/startxref\n(\d+)\n/.exec(out)?.[1]);
    expect(out.slice(startxref, startxref + 4)).toBe('xref');
    const offsets = [
      ...out.slice(startxref).matchAll(/^(\d{10}) 00000 n $/gm)
    ].map((m) => Number(m[1]));
    expect(offsets.length).toBeGreaterThan(5);
    offsets.forEach((offset, i) =>
      expect(out.slice(offset, offset + `${i + 1} 0 obj`.length)).toBe(
        `${i + 1} 0 obj`
      )
    );
  });

  it('declares each stream with its own length', () => {
    const out = text(renderPdf(doc('Text.')));
    for (const m of out.matchAll(
      /<< \/Length (\d+) >>\nstream\n([\s\S]*?)\nendstream/g
    )) {
      expect(m[2]?.length).toBe(Number(m[1]));
    }
  });

  it('writes Swedish text as octal escapes in ASCII', () => {
    const file = renderPdf(doc('Årsavgift'));
    expect([...file].every((byte) => byte < 0x80)).toBe(true);
    expect(text(file)).toContain('(\\305rsavgift) Tj');
  });

  it('is the same bytes on every run', () => {
    expect(renderPdf(doc('Text.')).equals(renderPdf(doc('Text.')))).toBe(true);
  });

  it('breaks a long document over pages and counts them', () => {
    const out = text(
      renderPdf(doc('Ett stycke text som fyller sidan.\n\n'.repeat(80)))
    );
    const count = Number(/\/Count (\d+)/.exec(out)?.[1]);
    expect(count).toBeGreaterThan(1);
    expect(out).toContain(`(Sida 1 av ${count})`);
    expect(out).toContain(`(Sida ${count} av ${count})`);
  });

  it('refuses a table wider than the line', () => {
    expect(() =>
      renderPdf(
        doc(
          `| ${'Mycket lång cell '.repeat(6)} | ${'och en till '.repeat(6)} |`
        )
      )
    ).toThrow(/A table in "Stadgar"/);
  });
});
