import { customTranslations } from '@codeware/app-cms/util/i18n';
import { defaultThemeStudioCopy } from '@codeware/shared/ui/theme-studio';
import { CONTRAST_PAIR_IDS } from '@codeware/shared/util/color';
import { describe, expect, it } from 'vitest';

/** One value per parameter name the copy's functions take */
const values = {
  cause: 'C',
  count: 3,
  filter: 'Q',
  folder: 'F',
  minimum: 4.5,
  name: 'N',
  names: 'M',
  ratio: '2.59',
  reference: 'R',
  theme: 'T',
  usage: 'U'
};

const fill = (text: string) =>
  text.replace(/\{\{(\w+)\}\}/g, (_, name: string) =>
    String(Object.entries(values).find(([key]) => key === name)?.[1])
  );

const placeholders = (text: string) =>
  [...text.matchAll(/\{\{(\w+)\}\}/g)].map(([, name]) => name).sort();

/** The translation key holding one contrast pair's label */
const usageKey = (id: string) =>
  `usage${id.charAt(0).toUpperCase()}${id.slice(1)}`;

/** The copy as the translations hold it: the pair labels as keys of their own */
const { contrastUsage, ...flatCopy } = defaultThemeStudioCopy;
const translatedCopy: Record<string, unknown> = {
  ...flatCopy,
  ...Object.fromEntries(
    CONTRAST_PAIR_IDS.map((id) => [usageKey(id), contrastUsage[id]])
  )
};

describe('theme studio copy', () => {
  const english = new Map(Object.entries(customTranslations.en.themeStudio));
  const swedish = new Map(Object.entries(customTranslations.sv.themeStudio));

  it('has an English and a Swedish text for every key, none empty', () => {
    const keys = Object.keys(translatedCopy).sort();

    expect([...english.keys()].sort()).toEqual(keys);
    expect([...swedish.keys()].sort()).toEqual(keys);
    for (const [language, texts] of [
      ['en', english],
      ['sv', swedish]
    ] as const) {
      for (const key of keys) {
        expect([language, key, texts.get(key)?.trim()]).not.toEqual([
          language,
          key,
          ''
        ]);
        expect(texts.get(key)).toBeTypeOf('string');
      }
    }
  });

  it('has English translations that read as the studio’s own defaults', () => {
    for (const [key, text] of Object.entries(translatedCopy)) {
      const own = typeof text === 'function' ? text(values) : text;
      expect([key, fill(english.get(key) ?? '')]).toEqual([key, own]);
    }
  });

  it('takes the same values in Swedish as in English', () => {
    for (const [key, text] of english) {
      expect([key, placeholders(swedish.get(key) ?? '')]).toEqual([
        key,
        placeholders(text)
      ]);
    }
  });
});
