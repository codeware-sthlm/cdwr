import { association } from './association';

const { documents } = association;
const bodies = documents.map((d) => d.body);

describe('association documents', () => {
  it('has eleven documents, six public and then five for the board', () => {
    expect(documents).toHaveLength(11);
    expect(documents.map((d) => d.tag)).toEqual([
      ...Array(6).fill('handlingar'),
      ...Array(5).fill('styrelsens-dokument')
    ]);
  });

  it('names every file assoc-doc-<words>.pdf, none as a substring of another', () => {
    const stems = documents.map((d) => d.filename.replace(/\.pdf$/, ''));
    for (const { filename } of documents) {
      expect(filename).toMatch(/^assoc-doc-[a-z]+(-[a-z]+)*\.pdf$/);
    }
    expect(new Set(stems).size).toBe(stems.length);
    for (const a of stems) {
      for (const b of stems) {
        if (a !== b) expect(b.includes(a), `${a} in ${b}`).toBe(false);
      }
    }
  });

  it('uses only phone numbers from the fiction series', () => {
    for (const body of bodies) {
      for (const match of body.match(/0\d{2}-\d{3} \d{2} \d{2}/g) ?? []) {
        expect(match).toMatch(/^070-174 06 (6|7|8|9)\d$/);
      }
      const international = body.match(/\+46/g) ?? [];
      const fiction = body.match(/\+46 70-174 06 (6|7|8|9)\d/g) ?? [];
      expect(fiction).toHaveLength(international.length);
    }
  });

  it('contains only characters Windows-1252 can encode', () => {
    const extra = new Set(['–', '—', '‘', '’', '“', '”', '•', '…']);
    for (const d of documents) {
      for (const text of [d.title, d.subtitle, d.body]) {
        for (const char of text) {
          const ok = (char.codePointAt(0) ?? 0) < 0x100 || extra.has(char);
          expect(ok, `${d.filename}: ${char}`).toBe(true);
        }
      }
    }
  });
});
