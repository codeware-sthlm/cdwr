import { renderLegalTemplate } from '@codeware/app-cms/util/content-templates';
import {
  cdwrIo,
  cdwrIoLegalVars,
  cdwrIoPrivacyMarkdown,
  codewareSe,
  codewareSeLegalVars,
  codewareSePrivacyMarkdown,
  ksVininfo,
  ksVininfoLegalVars,
  ksVininfoPrivacyMarkdown,
  tours,
  toursLegalVars,
  toursPrivacyMarkdown,
  toursPrivacyMarkdownSv
} from '@codeware/shared/util/seed/site-definitions';

import { blog } from './showcases/blog';
import { salon } from './showcases/salon';
import { samfalligheten } from './showcases/samfalligheten';

/**
 * The definitions carry the legal text as literals, since the seed lib cannot
 * import the templates. This is what keeps those literals from going stale.
 */
describe.each([
  {
    site: 'cdwr.io',
    locale: 'en',
    definition: cdwrIo,
    vars: cdwrIoLegalVars,
    privacy: cdwrIoPrivacyMarkdown
  },
  {
    site: 'codeware.se',
    locale: 'sv',
    definition: codewareSe,
    vars: codewareSeLegalVars,
    privacy: codewareSePrivacyMarkdown
  },
  {
    site: 'kajstroberg.se',
    locale: 'sv',
    definition: ksVininfo,
    vars: ksVininfoLegalVars,
    privacy: ksVininfoPrivacyMarkdown
  },
  {
    site: 'tours.cdwr.io',
    locale: 'en',
    definition: tours(),
    vars: toursLegalVars,
    privacy: toursPrivacyMarkdown
  },
  {
    site: 'tours.cdwr.io, in Swedish',
    locale: 'sv',
    // The translation, which states the Swedish privacy page
    definition: tours().translations?.['sv'] as ReturnType<typeof tours>,
    vars: toursLegalVars,
    privacy: toursPrivacyMarkdownSv
  }
])('the legal pages of $site', ({ locale, definition, vars, privacy }) => {
  it('match the templates rendered with the same details', () => {
    expect(renderLegalTemplate('privacy', locale, vars).markdown).toBe(privacy);
  });

  it('list the theme cookie exactly when the site offers a choice of theme', () => {
    const general = definition.siteSettings?.general;
    const offered =
      (general?.themes?.length ?? 0) + (general?.customThemes?.length ?? 0);

    expect(vars.themeSwitch).toBe(offered > 1);
  });

  it('are the text of the pages the legal settings point at', () => {
    const markdownOf = (slug: string) =>
      JSON.stringify(definition.pages.find((page) => page.slug === slug));

    const slug = definition.siteSettings?.legal?.privacyPage?.lookupSlug;

    expect(slug).toBeDefined();
    expect(markdownOf(slug as string)).toContain(
      JSON.stringify(privacy).slice(1, -1)
    );
  });
});

describe('the sign-in cookies in the privacy text', () => {
  const privacyOf = (definition: typeof cdwrIo) => {
    const slug = definition.siteSettings?.legal?.privacyPage?.lookupSlug;
    return JSON.stringify(definition.pages.find((page) => page.slug === slug));
  };

  it.each([
    ['salon', salon()],
    ['blog', blog()],
    ['samfalligheten', samfalligheten()],
    ['tours.cdwr.io', tours()]
  ])('are named by the showcase %s', (_, definition) => {
    expect(privacyOf(definition)).toContain('payload-token');
  });

  it.each([
    ['cdwr.io', cdwrIo],
    ['codeware.se', codewareSe],
    ['kajstroberg.se', ksVininfo]
  ])('are left out by %s', (_, definition) => {
    expect(privacyOf(definition)).not.toContain('payload-token');
  });
});
