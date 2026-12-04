import { customTranslations } from '@codeware/app-cms/util/i18n';
import { defaultStudioCopy } from '@codeware/shared/ui/component-studio';
import { describe, expect, it } from 'vitest';

/** One value per parameter name the copy's functions take */
const values = {
  count: 3,
  duration: 'D',
  errors: 'E',
  label: 'L',
  message: 'M',
  names: 'N',
  parts: 'P',
  query: 'Q',
  seconds: 'S',
  warnings: 'W'
};

const fill = (text: string) =>
  text.replace(/\{\{(\w+)\}\}/g, (_, name: string) =>
    String(Object.entries(values).find(([key]) => key === name)?.[1])
  );

describe('component studio copy', () => {
  it('has English translations that read as the studio’s own defaults', () => {
    const copy = Object.fromEntries(
      Object.entries(defaultStudioCopy).filter(([key]) => key !== 'locale')
    );
    const english = new Map(
      Object.entries(customTranslations.en.componentStudio)
    );

    expect([...english.keys()].sort()).toEqual(Object.keys(copy).sort());
    for (const [key, text] of Object.entries(copy)) {
      const own = typeof text === 'function' ? text(values) : text;
      expect([key, fill(english.get(key) ?? '')]).toEqual([key, own]);
    }
  });
});
