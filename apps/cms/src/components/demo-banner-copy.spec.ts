import { demoBannerCopy, demoBannerProps } from './demo-banner-copy';

describe('demoBannerProps', () => {
  const tenant = (fields: {
    slug: string;
    showcase?: boolean | null;
    demoPassword?: string | null;
  }) => ({ locale: 'sv', tenant: fields });

  it('names the demo login of a showcase', () => {
    expect(
      demoBannerProps(
        tenant({ slug: 'showcase-salon', showcase: true, demoPassword: 'pw' })
      )
    ).toEqual({
      locale: 'sv',
      email: 'demo@salon.cdwr.io',
      password: 'pw'
    });
  });

  it('shows nothing on the host app or a tenant that is no showcase', () => {
    expect(demoBannerProps(null)).toBeNull();
    for (const showcase of [false, null, undefined]) {
      expect(
        demoBannerProps(
          tenant({ slug: 'acme', showcase, demoPassword: 'stray' })
        )
      ).toBeNull();
    }
  });

  it('names no email for a showcase slug the registry lacks', () => {
    expect(demoBannerProps(tenant({ slug: 'acme', showcase: true }))).toEqual({
      locale: 'sv',
      email: null,
      password: null
    });
  });
});

describe('demoBannerCopy', () => {
  it('names the login in Swedish on a Swedish site', () => {
    const copy = demoBannerCopy('sv', 'demo@cdwr.io', 'hemligt');

    expect(copy.notice).toBe(
      'Detta är en demosajt. Allt återställs varje natt.'
    );
    expect(copy.login).toEqual({
      kind: 'ready',
      before: 'Logga in i admin som ',
      between: ' med lösenordet ',
      after: '.'
    });
    expect(copy.adminLink).toBe('Till admin');
    expect(copy.copy).toEqual({
      email: 'Kopiera e-postadressen',
      password: 'Kopiera lösenordet',
      copied: 'Kopierat'
    });
  });

  it('is English for any other locale', () => {
    const copy = demoBannerCopy('en', 'demo@cdwr.io', 'secret');

    expect(copy.notice).toBe(
      'This is a demo site. Everything is reset every night.'
    );
    expect(copy.login).toEqual({
      kind: 'ready',
      before: 'Log in to the admin as ',
      between: ' with the password ',
      after: '.'
    });
    expect(copy.adminLink).toBe('Go to admin');
    expect(copy.copy).toEqual({
      email: 'Copy the email',
      password: 'Copy the password',
      copied: 'Copied'
    });
    expect(demoBannerCopy(null, 'demo@cdwr.io', 'secret').adminLink).toBe(
      'Go to admin'
    );
  });

  it('says a login is on its way while the password is missing', () => {
    expect(demoBannerCopy('sv', 'demo@cdwr.io', '').login).toEqual({
      kind: 'pending',
      text: 'Ett demokonto för admin är på väg.'
    });
    expect(demoBannerCopy('en', 'demo@cdwr.io', null).login).toEqual({
      kind: 'pending',
      text: 'A demo login for the admin is on its way.'
    });
  });

  it('says nothing about a login without a demo user', () => {
    expect(demoBannerCopy('sv', null, 'secret').login).toBeNull();
    expect(demoBannerCopy('en', undefined, undefined).login).toBeNull();
  });
});
