import { describe, expect, it } from 'vitest';

import {
  type LegalTemplateKind,
  type LegalTemplateVars,
  renderLegalTemplate
} from './render-legal-template';

const vars = (
  overrides: Partial<LegalTemplateVars> = {}
): LegalTemplateVars => ({
  published: false,
  forms: true,
  tenantName: 'Moon Tours',
  contactEmail: 'hello@moon.test',
  tourSignups: true,
  tourRetentionDays: 180,
  formsRetentionDays: 90,
  humanCheck: true,
  brevo: true,
  errorMonitoring: true,
  errorMonitoringEu: true,
  analytics: true,
  themeSwitch: true,
  memberSignIn: false,
  ...overrides
});

const flags = [
  'published',
  'forms',
  'tourSignups',
  'humanCheck',
  'brevo',
  'errorMonitoring',
  'errorMonitoringEu',
  'analytics',
  'themeSwitch',
  'memberSignIn'
] as const;

describe('renderLegalTemplate', () => {
  it('fills in the workspace details', () => {
    const { markdown, title } = renderLegalTemplate('privacy', 'en', vars());

    expect(title).toBe('Privacy');
    expect(markdown).toContain('Moon Tours');
    expect(markdown).toContain('hello@moon.test');
    expect(markdown).toContain('180 days after the tour departs');
    expect(markdown).toContain('90 days');
  });

  it('leaves out what the workspace does not use', () => {
    const { markdown } = renderLegalTemplate(
      'privacy',
      'en',
      vars({
        tourSignups: false,
        humanCheck: false,
        errorMonitoring: false
      })
    );

    expect(markdown).not.toContain('## Tour signups');
    expect(markdown).not.toContain('Turnstile');
    expect(markdown).not.toContain('Sentry');
  });

  it.each(['en', 'sv'] as const)(
    'describes visitor statistics only when they are on (%s)',
    (locale) => {
      const on = renderLegalTemplate('privacy', locale, vars()).markdown;
      const off = renderLegalTemplate(
        'privacy',
        locale,
        vars({ analytics: false })
      ).markdown;

      expect(on).toContain('Umami');
      expect(on).toMatch(/region|ort\)/);
      expect(off).not.toContain('Umami');
    }
  );

  it('asks for a period when form submissions are kept until deleted', () => {
    const kept = renderLegalTemplate('privacy', 'en', vars());
    const unset = renderLegalTemplate(
      'privacy',
      'en',
      vars({ formsRetentionDays: null })
    );

    expect(kept.markdown).not.toContain('**Fill in:** how long');
    expect(unset.markdown).toContain('**Fill in:** how long');
  });

  it('marks a missing contact address instead of leaving a gap', () => {
    const en = renderLegalTemplate('privacy', 'en', vars({ contactEmail: '' }));
    const sv = renderLegalTemplate('terms', 'sv', vars({ contactEmail: '' }));

    expect(en.markdown).toContain('**[fill in a contact address]**');
    expect(en.markdown).not.toContain('{{contactEmail}}');
    expect(sv.markdown).toContain('**[fyll i en kontaktadress]**');
  });

  it.each([
    ['en', '**Fill in:** which provider'],
    ['sv', '**Fyll i:** vilken leverantör']
  ] as const)(
    'names Brevo only when it sends the email (%s)',
    (locale, prompt) => {
      const brevo = renderLegalTemplate('privacy', locale, vars()).markdown;
      const other = renderLegalTemplate(
        'privacy',
        locale,
        vars({ brevo: false })
      ).markdown;

      expect(brevo).toContain('Brevo');
      expect(brevo).not.toContain(prompt);
      expect(other).not.toContain('Brevo');
      expect(other).toContain(prompt);
    }
  );

  it.each([
    ['en', '- the theme you pick', 'a year\n- light or dark mode'],
    ['sv', '- vilket tema du väljer', 'ett år\n- ljust eller mörkt läge']
  ] as const)(
    'lists the theme cookie only when visitors can switch theme (%s)',
    (locale, theme, joined) => {
      const scheme = joined.slice(joined.indexOf('\n') + 1);
      const switching = renderLegalTemplate('privacy', locale, vars()).markdown;
      const single = renderLegalTemplate(
        'privacy',
        locale,
        vars({ themeSwitch: false })
      ).markdown;

      // One list either way, with no blank line splitting it
      expect(switching).toContain(theme);
      expect(switching).toContain(joined);
      expect(single).not.toContain(theme);
      expect(single).toContain(`:\n\n${scheme}`);
    }
  );

  it.each([
    ['en', '## Contact'],
    ['sv', '## Kontakt']
  ] as const)(
    'puts the name and the address on lines of their own (%s)',
    (locale, heading) => {
      const { markdown } = renderLegalTemplate('privacy', locale, vars());

      expect(markdown).toMatch(
        new RegExp(`${heading}\\n\\nMoon Tours\\n\\nhello@moon\\.test$`)
      );
    }
  );

  it('keeps a section inside another one', () => {
    const withEu = renderLegalTemplate('privacy', 'en', vars()).markdown;
    const withoutEu = renderLegalTemplate(
      'privacy',
      'en',
      vars({ errorMonitoringEu: false })
    ).markdown;

    expect(withEu).toContain('stored in the EU');
    expect(withoutEu).toContain('Sentry');
    expect(withoutEu).not.toContain('stored in the EU');
  });

  it.each(
    (['privacy', 'terms'] as const).flatMap((kind) =>
      (['en', 'sv'] as const).map((locale) => [kind, locale] as const)
    )
  )('drops the draft banner when published (%s, %s)', (kind, locale) => {
    const draft = renderLegalTemplate(kind, locale, vars()).markdown;
    const published = renderLegalTemplate(
      kind,
      locale,
      vars({ published: true })
    ).markdown;

    expect(draft).toMatch(/Draft — review|Utkast — läs igenom/);
    expect(published).not.toMatch(/Draft — review|Utkast — läs igenom/);
    expect(published).toMatch(/^# /);
  });

  it.each([
    ['en', '## Forms', '**Fill in:** how long'],
    ['sv', '## Formulär', '**Fyll i:** hur länge']
  ] as const)(
    'drops the forms section when there are no forms (%s)',
    (locale, heading, prompt) => {
      const withForms = renderLegalTemplate(
        'privacy',
        locale,
        vars({ formsRetentionDays: null })
      ).markdown;
      const without = renderLegalTemplate(
        'privacy',
        locale,
        vars({ forms: false, formsRetentionDays: null })
      ).markdown;

      expect(withForms).toContain(heading);
      expect(withForms).toContain(prompt);
      expect(without).not.toContain(heading);
      expect(without).not.toContain(prompt);
    }
  );

  it.each([
    [
      'en',
      'only remembers choices you make yourself:',
      'only remembers that you are signed in and choices you make yourself:',
      '- signing in: payload-token keeps you signed in for 2 hours, and payload-totp, set when you enter a two-step sign-in code, lasts as long. A payload-totp-trust cookie, named with your user number, is set only if you choose to trust your device, and remembers it for 30 days. All three are strictly necessary for signing in, so they need no consent'
    ],
    [
      'sv',
      'bara ihåg val som du själv gör:',
      'bara ihåg att du är inloggad och val som du själv gör:',
      '- inloggning: payload-token håller dig inloggad i 2 timmar, och payload-totp, som sätts när du anger en kod för tvåstegsinloggning, gäller lika länge. En payload-totp-trust-cookie, namngiven med ditt användarnummer, sätts bara om du väljer att lita på din enhet och kommer ihåg den i 30 dagar. Alla tre är nödvändiga för att kunna logga in och kräver därför inget godkännande'
    ]
  ] as const)(
    'names the sign-in cookies only when members sign in (%s)',
    (locale, plainIntro, signInIntro, line) => {
      const members = renderLegalTemplate(
        'privacy',
        locale,
        vars({ memberSignIn: true })
      ).markdown;
      const others = renderLegalTemplate('privacy', locale, vars()).markdown;

      expect(members).toContain(signInIntro);
      expect(members).not.toContain(plainIntro);
      expect(members).toContain(line);
      expect(others).toContain(plainIntro);
      expect(others).not.toContain(signInIntro);
      expect(others).not.toContain('payload-token');
      expect(others).not.toContain('payload-totp-trust');
    }
  );

  // Every combination of the flags, so no template can leave a marker behind
  const combinations = Array.from({ length: 2 ** flags.length }, (_, bits) =>
    Object.fromEntries(flags.map((flag, i) => [flag, Boolean(bits & (1 << i))]))
  );

  it.each(
    (['privacy', 'terms'] as Array<LegalTemplateKind>).flatMap((kind) =>
      ['en', 'sv'].map((locale) => [kind, locale] as const)
    )
  )('leaves no markers or empty lines in %s (%s)', (kind, locale) => {
    for (const combination of combinations) {
      for (const formsRetentionDays of [30, null]) {
        const { markdown } = renderLegalTemplate(
          kind,
          locale,
          vars({ ...combination, formsRetentionDays })
        );

        expect(markdown).not.toMatch(/\{\{|\}\}/);
        expect(markdown).not.toMatch(/\n{3,}/);
      }
    }
  });
});
