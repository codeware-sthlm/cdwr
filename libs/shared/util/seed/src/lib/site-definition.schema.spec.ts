import { SiteDefinitionSchema } from './site-definition.schema';

/** The smallest thing that should pass. */
const minimal = {
  name: 'Example',
  pages: [{ name: 'Home', slug: 'home', layout: [] }]
};

const errorsOf = (definition: unknown): Array<string> => {
  const result = SiteDefinitionSchema.safeParse(definition);
  return result.success
    ? []
    : result.error.issues.map(({ message }) => message);
};

describe('SiteDefinitionSchema', () => {
  it('accepts a definition that only states pages', () => {
    expect(SiteDefinitionSchema.safeParse(minimal).success).toBe(true);
  });

  it('requires at least a name and pages', () => {
    expect(errorsOf({ name: 'Example' }).length).toBeGreaterThan(0);
    expect(errorsOf({ pages: [] }).length).toBeGreaterThan(0);
  });

  describe('carries no identity', () => {
    // The reason this schema exists: a definition lives in version control and
    // may be generated, and neither is a place for a tenant's api key
    it.each([
      ['apiKey', { ...minimal, apiKey: 'secret' }],
      ['tenant', { ...minimal, tenant: 'moon' }],
      [
        'lookupApiKey',
        {
          ...minimal,
          pages: [
            {
              name: 'Home',
              slug: 'home',
              layout: [{ blockType: 'hero', lookupApiKey: 'secret' }]
            }
          ]
        }
      ],
      ['users', { ...minimal, users: [] }],
      [
        'password',
        { ...minimal, siteSettings: { general: { password: 'hunter2' } } }
      ]
    ])('refuses %s, wherever it appears', (key, definition) => {
      expect(errorsOf(definition).join(' ')).toContain(`'${key}'`);
    });

    it('finds one nested deep inside a block', () => {
      const buried = {
        ...minimal,
        pages: [
          {
            name: 'Home',
            slug: 'home',
            layout: [
              { blockType: 'card', cards: [{ brand: { apiKey: 'secret' } }] }
            ]
          }
        ]
      };

      expect(errorsOf(buried).join(' ')).toContain("'apiKey'");
    });
  });

  describe('references resolve within the definition', () => {
    it('refuses navigation pointing at a page it does not state', () => {
      const definition = {
        ...minimal,
        navigation: [
          { reference: { relationTo: 'pages', lookupSlug: 'nowhere' } }
        ]
      };

      expect(errorsOf(definition).join(' ')).toContain("'nowhere'");
    });

    it('accepts navigation pointing at a page it does state', () => {
      const definition = {
        ...minimal,
        navigation: [{ reference: { relationTo: 'pages', lookupSlug: 'home' } }]
      };

      expect(errorsOf(definition)).toEqual([]);
    });

    it('accepts a navigation group of links it does state', () => {
      const definition = {
        ...minimal,
        navigation: [
          {
            label: 'Explore',
            children: [
              { reference: { relationTo: 'pages', lookupSlug: 'home' } }
            ]
          }
        ]
      };

      expect(errorsOf(definition)).toEqual([]);
    });

    it('refuses a group child pointing at a page it does not state', () => {
      const definition = {
        ...minimal,
        navigation: [
          {
            label: 'Explore',
            children: [
              { reference: { relationTo: 'pages', lookupSlug: 'home' } },
              { reference: { relationTo: 'pages', lookupSlug: 'nowhere' } }
            ]
          }
        ]
      };

      const result = SiteDefinitionSchema.safeParse(definition);
      expect(result.success).toBe(false);
      expect(
        !result.success && result.error.issues.map((issue) => issue.path)
      ).toContainEqual(['navigation', 0, 'children', 1]);
    });

    it('refuses an item that is both a link and a group', () => {
      // Would otherwise pass as a link and lose its children in silence
      const definition = {
        ...minimal,
        navigation: [
          {
            reference: { relationTo: 'pages', lookupSlug: 'home' },
            label: 'Explore',
            children: [
              { reference: { relationTo: 'pages', lookupSlug: 'home' } }
            ]
          }
        ]
      };

      expect(errorsOf(definition)).not.toEqual([]);
    });

    it('refuses a group without children', () => {
      const definition = {
        ...minimal,
        navigation: [{ label: 'Explore', children: [] }]
      };

      expect(errorsOf(definition)).not.toEqual([]);
    });

    it('refuses a block referring to media it does not state', () => {
      // How a page ships without its image: the apply resolves the reference to
      // nothing and drops it, saying so only in a log nobody reads
      const definition = {
        ...minimal,
        pages: [
          {
            name: 'Home',
            slug: 'home',
            layout: [
              { blockType: 'hero', media: { lookupFilename: 'missing.jpg' } }
            ]
          }
        ]
      };

      expect(errorsOf(definition).join(' ')).toContain('missing.jpg');
    });

    it('accepts one that refers to media it does state', () => {
      const definition = {
        ...minimal,
        media: [{ filename: 'hero.jpg', alt: 'A hero', filePath: '/a/b.jpg' }],
        pages: [
          {
            name: 'Home',
            slug: 'home',
            layout: [
              { blockType: 'hero', media: { lookupFilename: 'hero.jpg' } }
            ]
          }
        ]
      };

      expect(errorsOf(definition)).toEqual([]);
    });

    it('refuses a gallery photo naming media it does not state', () => {
      const definition = {
        ...minimal,
        pages: [
          {
            name: 'Home',
            slug: 'home',
            layout: [
              {
                blockType: 'gallery',
                items: [{ image: { lookupFilename: 'missing.jpg' } }]
              }
            ]
          }
        ]
      };

      expect(errorsOf(definition).join(' ')).toContain('missing.jpg');
    });

    it('refuses media tagged with a tag it does not state', () => {
      const definition = {
        ...minimal,
        media: [
          {
            filename: 'a.jpg',
            alt: 'A',
            filePath: '/a.jpg',
            tags: [{ lookupSlug: 'absent' }]
          }
        ]
      };

      expect(errorsOf(definition).join(' ')).toContain("'absent'");
    });
  });

  describe('slug references inside arrays', () => {
    it('refuses a post in a category the definition does not state', () => {
      const definition = {
        ...minimal,
        posts: [
          {
            title: 'A post',
            slug: 'a-post',
            content: 'Text',
            categories: [{ lookupSlug: 'absent' }]
          }
        ]
      };

      expect(errorsOf(definition).join(' ')).toContain("category 'absent'");
    });

    it('refuses a file area filtered by a tag the definition does not state', () => {
      const definition = {
        ...minimal,
        pages: [
          {
            name: 'Home',
            slug: 'home',
            layout: [
              { blockType: 'file-area', tags: [{ lookupSlug: 'absent' }] }
            ]
          }
        ]
      };

      expect(errorsOf(definition).join(' ')).toContain("tag 'absent'");
    });
  });

  describe('meta', () => {
    const withMeta = (meta: unknown) => ({
      ...minimal,
      pages: [{ name: 'Home', slug: 'home', layout: [], meta }]
    });

    it('accepts a title and description on a page and a post', () => {
      expect(
        errorsOf({
          ...withMeta({ title: 'Home', description: 'Welcome' }),
          posts: [
            {
              title: 'Hi',
              slug: 'hi',
              content: '',
              meta: { title: 'Hi', description: 'A post' }
            }
          ]
        })
      ).toEqual([]);
    });

    it('refuses a key it does not know', () => {
      expect(errorsOf(withMeta({ descripton: 'typo' })).length).toBeGreaterThan(
        0
      );
    });

    it('refuses an empty title', () => {
      expect(errorsOf(withMeta({ title: '' })).length).toBeGreaterThan(0);
    });

    it('refuses an image the definition does not state', () => {
      expect(
        errorsOf(withMeta({ image: { lookupFilename: 'x.png' } }))
      ).toEqual(["No media named 'x.png' in this definition"]);
    });

    it('accepts an image the definition states', () => {
      expect(
        errorsOf({
          ...withMeta({ image: { lookupFilename: 'x.png' } }),
          media: [{ filename: 'x.png', alt: 'x', filePath: 'x.png' }]
        })
      ).toEqual([]);
    });
  });

  describe('slugs', () => {
    it('refuses two pages with the same slug', () => {
      const definition = {
        ...minimal,
        pages: [
          { name: 'Home', slug: 'home', layout: [] },
          { name: 'Home again', slug: 'home', layout: [] }
        ]
      };

      expect(errorsOf(definition).join(' ')).toContain("'home'");
    });

    it.each(['Home', 'my page', 'trailing-', '--'])(
      'refuses %s as a slug',
      (slug) => {
        const definition = {
          ...minimal,
          pages: [{ name: 'A', slug, layout: [] }]
        };

        expect(errorsOf(definition).length).toBeGreaterThan(0);
      }
    );
  });

  it('refuses a link that points at a document by id', () => {
    const errors = errorsOf({
      ...minimal,
      pages: [
        {
          name: 'Home',
          slug: 'home',
          layout: [
            {
              blockType: 'hero',
              heading: 'Hi',
              actions: [
                {
                  link: {
                    type: 'reference',
                    label: 'Go',
                    reference: { relationTo: 'pages', value: 42 }
                  }
                }
              ]
            }
          ]
        }
      ]
    });

    expect(errors).toContainEqual(expect.stringContaining('by id'));
  });

  it('allows a custom link, which carries no identity', () => {
    const errors = errorsOf({
      ...minimal,
      pages: [
        {
          name: 'Home',
          slug: 'home',
          layout: [
            {
              blockType: 'hero',
              heading: 'Hi',
              actions: [
                { link: { type: 'custom', url: '/blocks', label: 'Go' } }
              ]
            }
          ]
        }
      ]
    });

    expect(errors).toEqual([]);
  });

  it('refuses a form reference the definition does not state', () => {
    const errors = errorsOf({
      ...minimal,
      pages: [
        {
          name: 'Home',
          slug: 'home',
          layout: [{ blockType: 'form', form: { lookupTitle: 'Nowhere' } }]
        }
      ]
    });

    expect(errors).toContainEqual("No form named 'Nowhere' in this definition");
  });

  describe('a form with fields of its own', () => {
    const base = {
      title: 'Interest',
      submitLabel: 'Send',
      confirmation: 'Thanks',
      subject: 'From {{email}}'
    };
    const email = { blockType: 'email', name: 'email', label: 'Email' };

    it('accepts the single-email shape and the fields shape', () => {
      expect(
        errorsOf({
          ...minimal,
          forms: [{ ...base, emailLabel: 'Email', emailPlaceholder: 'a@b.se' }]
        })
      ).toEqual([]);
      expect(
        errorsOf({
          ...minimal,
          forms: [
            {
              ...base,
              fields: [
                { blockType: 'text', name: 'name', label: 'Name', width: 6 },
                email
              ]
            }
          ]
        })
      ).toEqual([]);
    });

    it.each([
      [
        'both shapes',
        { emailLabel: 'E', emailPlaceholder: 'p', fields: [email] }
      ],
      ['neither shape', {}],
      ['only an emailLabel', { emailLabel: 'E' }]
    ])('refuses a form with %s', (_case, shape) => {
      expect(errorsOf({ ...minimal, forms: [{ ...base, ...shape }] })).toEqual([
        expect.stringMatching(/^A form (states either|needs either)/)
      ]);
    });

    it.each([
      ['no label', { blockType: 'text', name: 'name' }],
      ['an empty label', { blockType: 'text', name: 'name', label: '' }],
      ['a width of 0', { ...email, width: 0 }],
      ['a width of 7', { ...email, width: 7 }],
      ['a fractional width', { ...email, width: 2.5 }]
    ])('refuses a field with %s', (_case, field) => {
      const fields = field.blockType === 'email' ? [field] : [field, email];

      expect(
        errorsOf({ ...minimal, forms: [{ ...base, fields }] }).length
      ).toBeGreaterThan(0);
    });

    it.each([
      ['no email field', [{ blockType: 'text', name: 'name', label: 'Name' }]],
      ['an email field not named email', [{ ...email, name: 'mail' }]],
      ['two email fields', [email, email]],
      [
        'a second email field under another name',
        [email, { ...email, name: 'alternateEmail' }]
      ]
    ])('refuses fields with %s', (_case, fields) => {
      expect(errorsOf({ ...minimal, forms: [{ ...base, fields }] })).toContain(
        "A form with its own fields needs exactly one email field named 'email'"
      );
    });

    it('refuses two fields with one name', () => {
      const fields = [email, { blockType: 'text', name: 'email', label: 'E' }];

      expect(errorsOf({ ...minimal, forms: [{ ...base, fields }] })).toContain(
        'Each field of a form needs a name of its own'
      );
    });
  });

  it('accepts a form reference the definition states', () => {
    const errors = errorsOf({
      ...minimal,
      forms: [
        {
          title: 'Contact',
          emailLabel: 'Email',
          emailPlaceholder: 'a@b.se'
        }
      ],
      pages: [
        {
          name: 'Home',
          slug: 'home',
          layout: [{ blockType: 'form', form: { lookupTitle: 'Contact' } }]
        }
      ]
    });

    expect(errors).toEqual([]);
  });

  describe('custom components', () => {
    const component = { name: 'Metric card', slug: 'metric-card', source: 'x' };
    const pageWith = (slug: string) => [
      {
        name: 'Home',
        slug: 'home',
        layout: [
          { blockType: 'custom-component', component: { lookupSlug: slug } }
        ]
      }
    ];

    it('refuses two components sharing a slug', () => {
      const definition = {
        ...minimal,
        customComponents: [component, component]
      };

      expect(errorsOf(definition).join(' ')).toContain("'metric-card'");
    });

    it('refuses a block referring to a component it does not state', () => {
      const definition = { ...minimal, pages: pageWith('nowhere') };

      expect(errorsOf(definition)).toContainEqual(
        "No custom component 'nowhere' in this definition"
      );
    });

    it('accepts a block referring to a component it states', () => {
      const definition = {
        ...minimal,
        customComponents: [component],
        pages: pageWith('metric-card')
      };

      expect(errorsOf(definition)).toEqual([]);
    });
  });

  describe('reusable content', () => {
    it('refuses two entries sharing a title', () => {
      const definition = {
        ...minimal,
        reusableContent: [
          { title: 'Shared', layout: [] },
          { title: 'Shared', layout: [] }
        ]
      };

      expect(errorsOf(definition).join(' ')).toContain("'Shared'");
    });

    it('refuses a block referring to reusable content it does not state', () => {
      const definition = {
        ...minimal,
        pages: [
          {
            name: 'Home',
            slug: 'home',
            layout: [
              {
                blockType: 'reusable-content',
                reusableContent: { lookupTitle: 'Nowhere' }
              }
            ]
          }
        ]
      };

      expect(errorsOf(definition)).toContainEqual(
        "No reusable content named 'Nowhere' in this definition"
      );
    });

    it('accepts a block referring to reusable content it states, and validates its own layout the same way pages are', () => {
      const definition = {
        ...minimal,
        media: [{ filename: 'hero.jpg', alt: 'A hero', filePath: '/a/b.jpg' }],
        reusableContent: [
          {
            title: 'Shared',
            layout: [
              { blockType: 'image', media: { lookupFilename: 'hero.jpg' } }
            ]
          }
        ],
        pages: [
          {
            name: 'Home',
            slug: 'home',
            layout: [
              {
                blockType: 'reusable-content',
                reusableContent: { lookupTitle: 'Shared' }
              }
            ]
          }
        ]
      };

      expect(errorsOf(definition)).toEqual([]);
    });

    it("refuses a reference inside its own layout that does not resolve, the same way a page's would", () => {
      const definition = {
        ...minimal,
        reusableContent: [
          {
            title: 'Shared',
            layout: [
              { blockType: 'image', media: { lookupFilename: 'missing.jpg' } }
            ]
          }
        ]
      };

      expect(errorsOf(definition).join(' ')).toContain('missing.jpg');
    });
  });

  describe('places and tours', () => {
    it('refuses two places sharing a name', () => {
      const definition = {
        ...minimal,
        places: [
          { name: 'The Hut', kind: 'hotel' },
          { name: 'The Hut', kind: 'activity' }
        ]
      };

      expect(errorsOf(definition).join(' ')).toContain("'The Hut'");
    });

    it('refuses two tours sharing a slug', () => {
      const definition = {
        ...minimal,
        tours: [
          {
            title: 'A',
            slug: 'a-tour',
            heroImage: { lookupFilename: 'stock-a.jpg' },
            content: 'hi'
          },
          {
            title: 'B',
            slug: 'a-tour',
            heroImage: { lookupFilename: 'stock-b.jpg' },
            content: 'hi'
          }
        ]
      };

      expect(errorsOf(definition).join(' ')).toContain("'a-tour'");
    });

    it("refuses an itinerary naming a place the definition doesn't state", () => {
      const definition = {
        ...minimal,
        tours: [
          {
            title: 'A',
            slug: 'a-tour',
            heroImage: { lookupFilename: 'stock-a.jpg' },
            content: 'hi',
            itinerary: [{ title: 'Day 1', places: [{ lookupName: 'Nowhere' }] }]
          }
        ]
      };

      expect(errorsOf(definition).join(' ')).toContain("'Nowhere'");
    });

    it('accepts an itinerary naming a place the definition states', () => {
      const definition = {
        ...minimal,
        places: [{ name: 'The Hut', kind: 'hotel' }],
        tours: [
          {
            title: 'A',
            slug: 'a-tour',
            heroImage: { lookupFilename: 'stock-a.jpg' },
            content: 'hi',
            itinerary: [{ title: 'Day 1', places: [{ lookupName: 'The Hut' }] }]
          }
        ]
      };

      expect(errorsOf(definition)).toEqual([]);
    });

    it("never checks a tour's hero image against this definition's media — it names the platform's stock library instead", () => {
      const definition = {
        ...minimal,
        tours: [
          {
            title: 'A',
            slug: 'a-tour',
            heroImage: { lookupFilename: 'stock-not-in-media.jpg' },
            content: 'hi'
          }
        ]
      };

      expect(errorsOf(definition)).toEqual([]);
    });
  });

  it('keeps a block it does not understand, rather than refusing it', () => {
    // Block internals are Payload's to judge, inside the rolled-back
    // transaction the dry run uses. This schema only asks that it is a block
    const definition = {
      ...minimal,
      pages: [
        {
          name: 'Home',
          slug: 'home',
          layout: [{ blockType: 'hero', whateverPayloadWants: 42 }]
        }
      ]
    };

    const result = SiteDefinitionSchema.safeParse(definition);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.pages[0].layout[0]).toMatchObject({
        whateverPayloadWants: 42
      });
    }
  });

  describe('translations', () => {
    const swedish = {
      name: 'Exempel',
      forms: [
        { title: 'Contact', emailLabel: 'E-post', emailPlaceholder: 'du@sv.se' }
      ],
      pages: [
        {
          name: 'Hem',
          slug: 'home',
          layout: [
            { blockType: 'hero', heading: 'Hej', columns: 2 },
            { blockType: 'text', body: 'Välkommen' }
          ]
        }
      ]
    };

    const main = {
      name: 'Example',
      forms: [
        {
          title: 'Contact',
          emailLabel: 'Email',
          emailPlaceholder: 'you@example.com'
        }
      ],
      pages: [
        {
          name: 'Home',
          slug: 'home',
          layout: [
            { blockType: 'hero', heading: 'Hello', columns: 2 },
            { blockType: 'text', body: 'Welcome' }
          ]
        }
      ]
    };

    const issuePaths = (definition: unknown): Array<string> => {
      const result = SiteDefinitionSchema.safeParse(definition);
      return result.success
        ? []
        : result.error.issues.map(({ path }) => path.join('.'));
    };

    const homeLink = { reference: { relationTo: 'pages', lookupSlug: 'home' } };

    const withTwin = (twin: unknown) => ({
      ...main,
      translations: { sv: twin }
    });

    it('accepts a definition without translations', () => {
      expect(errorsOf(main)).toEqual([]);
    });

    it('accepts a twin that changes only copy', () => {
      expect(errorsOf(withTwin(swedish))).toEqual([]);
    });

    it('refuses a twin with another page slug', () => {
      const twin = {
        ...swedish,
        pages: [{ ...swedish.pages[0], slug: 'hem' }]
      };

      expect(issuePaths(withTwin(twin))).toContain(
        'translations.sv.pages.0.slug'
      );
    });

    it('refuses a twin with an extra block', () => {
      const twin = {
        ...swedish,
        pages: [
          {
            ...swedish.pages[0],
            layout: [
              ...swedish.pages[0].layout,
              { blockType: 'text', body: 'Extra' }
            ]
          }
        ]
      };

      expect(issuePaths(withTwin(twin))).toContain(
        'translations.sv.pages.0.layout'
      );
    });

    it('refuses a twin with another blockType', () => {
      const twin = {
        ...swedish,
        pages: [
          {
            ...swedish.pages[0],
            layout: [
              { blockType: 'banner', heading: 'Hej', columns: 2 },
              swedish.pages[0].layout[1]
            ]
          }
        ]
      };

      expect(issuePaths(withTwin(twin))).toContain(
        'translations.sv.pages.0.layout.0.blockType'
      );
    });

    it('refuses a twin with another number', () => {
      const twin = {
        ...swedish,
        pages: [
          {
            ...swedish.pages[0],
            layout: [
              { blockType: 'hero', heading: 'Hej', columns: 3 },
              swedish.pages[0].layout[1]
            ]
          }
        ]
      };

      expect(issuePaths(withTwin(twin))).toContain(
        'translations.sv.pages.0.layout.0.columns'
      );
    });

    it('refuses a twin with another form title', () => {
      const twin = {
        ...swedish,
        forms: [{ ...swedish.forms[0], title: 'Kontakta oss' }]
      };

      expect(issuePaths(withTwin(twin))).toContain(
        'translations.sv.forms.0.title'
      );
    });

    it.each([
      [
        'a navigation label',
        { navigation: [{ label: 'Explore', children: [homeLink] }] },
        { navigation: [{ label: 'Utforska', children: [homeLink] }] },
        'translations.sv.navigation.0.label'
      ],
      [
        'a media alt text',
        {
          media: [{ filename: 'hero.jpg', alt: 'A hero', filePath: '/a.jpg' }]
        },
        {
          media: [
            { filename: 'hero.jpg', alt: 'En hjälte', filePath: '/a.jpg' }
          ]
        },
        'translations.sv.media.0.alt'
      ],
      [
        "the site settings' app name",
        { siteSettings: { general: { appName: 'Tours' } } },
        { siteSettings: { general: { appName: 'Resor' } } },
        'translations.sv.siteSettings.general.appName'
      ]
    ])(
      'refuses copy in %s, which the apply never translates',
      (_where, mainPart, twinPart, path) => {
        const definition = {
          ...main,
          ...mainPart,
          translations: { sv: { ...swedish, ...twinPart } }
        };

        expect(issuePaths(definition)).toContain(path);
      }
    );

    it("accepts copy in the site settings' footer", () => {
      const definition = {
        ...main,
        siteSettings: { footer: { copyright: 'All rights reserved' } },
        translations: {
          sv: {
            ...swedish,
            siteSettings: {
              footer: { copyright: 'Alla rättigheter förbehållna' }
            }
          }
        }
      };

      expect(issuePaths(definition)).toEqual([]);
    });

    it('refuses translations nested in a twin', () => {
      const twin = { ...swedish, translations: { de: swedish } };

      expect(issuePaths(withTwin(twin))).toContain(
        'translations.sv.translations'
      );
    });

    it('refuses a locale that is not two letters', () => {
      const definition = { ...main, translations: { swedish } };

      expect(
        issuePaths(definition).some((p) => p.startsWith('translations'))
      ).toBe(true);
    });

    it('refuses a twin that fails the definition schema itself', () => {
      const twin = {
        ...swedish,
        pages: [swedish.pages[0], swedish.pages[0]]
      };

      expect(
        issuePaths(withTwin(twin)).every((p) => p.startsWith('translations.sv'))
      ).toBe(true);
      expect(errorsOf(withTwin(twin)).join(' ')).toContain('share the slug');
    });
  });
});
