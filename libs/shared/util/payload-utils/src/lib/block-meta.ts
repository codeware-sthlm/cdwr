/* AUTO-GENERATED — do not edit manually. Run `pnpm nx sync` to update. */

import type { BlockSlug } from '@codeware/shared/util/payload-types';

/** What a definition says, per locale. `en` is always written. */
export type LocalizedText = Record<string, string>;

/** One field an editor fills in, as the admin presents it. */
export type BlockFieldMeta = {
  name: string;
  type: string;
  required?: boolean;
  /** Shown only when a sibling field says so, so `required` applies then */
  conditional?: boolean;
  localized?: boolean;
  label?: LocalizedText;
  description?: LocalizedText;
  /** For a blocks field: the slugs it accepts */
  blocks?: Array<string>;
  /** For a group or an array, the fields inside it */
  fields?: Array<BlockFieldMeta>;
};

/**
 * A layout field that offers blocks.
 *
 * `posts` and `tours` are absent on purpose: they gate their blocks inside a
 * Lexical editor config, which cannot be read from the block definitions.
 */
export type BlockHost = 'pages' | 'reusable-content' | 'content';

export type BlockMeta = {
  slug: BlockSlug;
  label: LocalizedText;
  /** Empty means registered and rendered, but not offered anywhere */
  availableIn: Array<BlockHost>;
  fields: Array<BlockFieldMeta>;
};

/**
 * Every registered block, and what an editor fills in for it.
 *
 * Keyed by `BlockSlug`, so a block registered in Payload without an entry
 * here stops the build — the same guarantee `blocksMap` gives the renderer.
 * `nx sync --check` is what keeps the values current.
 */
export const BLOCK_META: Record<BlockSlug, BlockMeta> = {
  about: {
    slug: 'about',
    label: {
      en: 'About',
      sv: 'Om'
    },
    availableIn: ['pages'],
    fields: [
      {
        name: 'heading',
        type: 'text',
        label: {
          en: 'Heading',
          sv: 'Rubrik'
        },
        description: {
          en: 'Optional heading shown above the deployment details.',
          sv: 'Valfri rubrik som visas ovanför distributionsdetaljerna.'
        }
      },
      {
        name: 'band',
        type: 'select',
        label: {
          en: 'Background',
          sv: 'Bakgrund'
        },
        description: {
          en: 'Sets the block apart with a background across the page. Strong shows it in the site’s dark colours and Gradient in a deep run of its brand colour, both also in light mode.',
          sv: 'Lyfter fram blocket med en bakgrund över hela sidan. Kraftig visar det i webbplatsens mörka färger och Färgtoning i en djup toning av dess profilfärg, båda även i ljust läge.'
        }
      }
    ]
  },
  alert: {
    slug: 'alert',
    label: {
      en: 'Alert',
      sv: 'Varning'
    },
    availableIn: [],
    fields: [
      {
        name: 'kind',
        type: 'select',
        required: true,
        label: {
          en: 'Kind',
          sv: 'Typ'
        }
      },
      {
        name: 'content',
        type: 'richText',
        required: true,
        label: {
          en: 'Content',
          sv: 'Innehåll'
        }
      }
    ]
  },
  'block-gallery': {
    slug: 'block-gallery',
    label: {
      en: 'Block gallery',
      sv: 'Blockgalleri'
    },
    availableIn: ['pages'],
    fields: [
      {
        name: 'eyebrow',
        type: 'text',
        localized: true,
        label: {
          en: 'Eyebrow',
          sv: 'Överrubrik'
        },
        description: {
          en: 'Small uppercase label shown above the heading',
          sv: 'Liten versal etikett som visas ovanför rubriken'
        }
      },
      {
        name: 'heading',
        type: 'text',
        required: true,
        localized: true,
        label: {
          en: 'Heading',
          sv: 'Rubrik'
        }
      },
      {
        name: 'intro',
        type: 'textarea',
        localized: true,
        label: {
          en: 'Intro',
          sv: 'Ingress'
        },
        description: {
          en: 'Short paragraph below the heading. Wrap code in `backticks`, and leave an empty line to start a new paragraph.',
          sv: 'Kort stycke under rubriken. Omge kod med `backticks` och lämna en tom rad för att börja ett nytt stycke.'
        }
      },
      {
        name: 'mode',
        type: 'select',
        required: true,
        label: {
          en: 'Mode',
          sv: 'Läge'
        },
        description: {
          en: 'The index lists everything registered. The browser shows one block with its fields and an example, and steps to the next.',
          sv: 'Indexet listar allt som är registrerat. Bläddraren visar ett block med dess fält och ett exempel, och stegar vidare till nästa.'
        }
      },
      {
        name: 'cardPicture',
        type: 'select',
        conditional: true,
        label: {
          en: 'Card picture',
          sv: 'Kortets bild'
        },
        description: {
          en: 'What each card in the index shows below its text: the illustration from the block picker, or the block drawn small with its example.',
          sv: 'Vad varje kort i indexet visar under texten: illustrationen från blockväljaren, eller blocket ritat i liten skala med sitt exempel.'
        }
      }
    ]
  },
  callout: {
    slug: 'callout',
    label: {
      en: 'Callout',
      sv: 'Callout'
    },
    availableIn: ['pages'],
    fields: [
      {
        name: 'showMark',
        type: 'checkbox',
        label: {
          en: 'Show brand mark',
          sv: 'Visa varumärke'
        }
      },
      {
        name: 'markStyle',
        type: 'select',
        conditional: true,
        label: {
          en: 'Mark colour',
          sv: 'Märkets färg'
        },
        description: {
          en: 'Dimmed makes the mark smaller and quieter, so the heading leads. The colour only reaches an icon drawn in the text colour; an icon from an uploaded image, or with colours of its own, is only made smaller and lighter.',
          sv: 'Nedtonad gör märket mindre och lugnare, så rubriken leder. Färgen når bara en ikon som är ritad i textfärgen; en ikon från en uppladdad bild, eller med egna färger, görs bara mindre och ljusare.'
        }
      },
      {
        name: 'heading',
        type: 'text',
        required: true,
        localized: true,
        label: {
          en: 'Heading',
          sv: 'Rubrik'
        }
      },
      {
        name: 'body',
        type: 'textarea',
        localized: true,
        label: {
          en: 'Body',
          sv: 'Text'
        }
      },
      {
        name: 'image',
        type: 'upload',
        label: {
          en: 'Image',
          sv: 'Bild'
        },
        description: {
          en: 'Optional. Sits beside the text and turns the band into a two-column section.',
          sv: 'Valfri. Placeras bredvid texten och gör bandet tvåspaltigt.'
        }
      },
      {
        name: 'illustration',
        type: 'textarea',
        label: {
          en: 'Illustration',
          sv: 'Illustration'
        },
        description: {
          en: 'SVG code, drawn in the page itself. Colours can use the theme, such as var(--brand-500) or var(--foreground), so it follows a change of theme. Shown instead of the visual when both are set.',
          sv: 'SVG-kod som ritas direkt i sidan. Färger kan hämtas från temat, till exempel var(--brand-500) eller var(--foreground), så att den följer med när temat byts. Visas i stället för bilden när båda är angivna.'
        }
      },
      {
        name: 'showLink',
        type: 'checkbox',
        label: {
          en: 'Show a button',
          sv: 'Visa en knapp'
        },
        description: {
          en: 'Uncheck for a band that says something without asking for a click.',
          sv: 'Avmarkera för ett band som säger något utan att be om ett klick.'
        }
      },
      {
        name: 'link',
        type: 'group',
        conditional: true,
        fields: [
          {
            name: 'type',
            type: 'radio'
          },
          {
            name: 'newTab',
            type: 'checkbox',
            label: {
              en: 'Open in new tab',
              sv: 'Öppna i ny flik'
            }
          },
          {
            name: 'reference',
            type: 'relationship',
            required: true,
            conditional: true,
            label: {
              en: 'Document to link to',
              sv: 'Dokument att länka till'
            }
          },
          {
            name: 'url',
            type: 'text',
            required: true,
            conditional: true,
            label: {
              en: 'Custom URL',
              sv: 'Anpassad URL'
            },
            description: {
              en: 'Add protocol (http:// or https://) if the link is external',
              sv: 'Lägg till protokoll (http:// eller https://) om länken är extern'
            }
          },
          {
            name: 'label',
            type: 'text',
            required: true,
            localized: true,
            label: {
              en: 'Label',
              sv: 'Etikett'
            }
          }
        ]
      },
      {
        name: 'band',
        type: 'select',
        label: {
          en: 'Background',
          sv: 'Bakgrund'
        },
        description: {
          en: 'Sets the block apart with a background across the page. Strong shows it in the site’s dark colours and Gradient in a deep run of its brand colour, both also in light mode.',
          sv: 'Lyfter fram blocket med en bakgrund över hela sidan. Kraftig visar det i webbplatsens mörka färger och Färgtoning i en djup toning av dess profilfärg, båda även i ljust läge.'
        }
      }
    ]
  },
  card: {
    slug: 'card',
    label: {
      en: 'Card',
      sv: 'Kort'
    },
    availableIn: ['pages', 'reusable-content', 'content'],
    fields: [
      {
        name: 'cards',
        type: 'array',
        fields: [
          {
            name: 'brand',
            type: 'group',
            label: {
              en: 'Branding',
              sv: 'Märkning'
            },
            description: {
              en: 'Select an icon and color that represent the card',
              sv: 'Välj en ikon och färg som representerar kortet'
            },
            fields: [
              {
                name: 'icon',
                type: 'text',
                label: {
                  en: 'Icon',
                  sv: 'Ikon'
                }
              },
              {
                name: 'color',
                type: 'text',
                label: {
                  en: 'Color',
                  sv: 'Färg'
                }
              }
            ]
          },
          {
            name: 'title',
            type: 'text',
            required: true,
            localized: true,
            label: {
              en: 'Title',
              sv: 'Titel'
            }
          },
          {
            name: 'description',
            type: 'text',
            localized: true,
            label: {
              en: 'Description',
              sv: 'Beskrivning'
            },
            description: {
              en: 'A text that will complement the title',
              sv: 'En text som ska komplettera titeln'
            }
          },
          {
            name: 'content',
            type: 'textarea',
            required: true,
            localized: true,
            label: {
              en: 'Main content',
              sv: 'Huvudinnehåll'
            }
          },
          {
            name: 'enableLink',
            type: 'checkbox',
            label: {
              en: 'Card link',
              sv: 'Länk på kortet'
            },
            description: {
              en: 'Let the card link to a page or external URL',
              sv: 'Låt kortet länka till en sida eller en extern URL'
            }
          },
          {
            name: 'link',
            type: 'group',
            conditional: true,
            fields: [
              {
                name: 'type',
                type: 'radio'
              },
              {
                name: 'newTab',
                type: 'checkbox',
                label: {
                  en: 'Open in new tab',
                  sv: 'Öppna i ny flik'
                }
              },
              {
                name: 'reference',
                type: 'relationship',
                required: true,
                conditional: true,
                label: {
                  en: 'Document to link to',
                  sv: 'Dokument att länka till'
                }
              },
              {
                name: 'url',
                type: 'text',
                required: true,
                conditional: true,
                label: {
                  en: 'Custom URL',
                  sv: 'Anpassad URL'
                },
                description: {
                  en: 'Add protocol (http:// or https://) if the link is external',
                  sv: 'Lägg till protokoll (http:// eller https://) om länken är extern'
                }
              },
              {
                name: 'navTrigger',
                type: 'radio',
                label: {
                  en: 'Navigation trigger',
                  sv: 'Navigering aktiveras'
                }
              },
              {
                name: 'label',
                type: 'text',
                required: true,
                conditional: true,
                localized: true,
                label: {
                  en: 'Link label',
                  sv: 'Länk text'
                }
              }
            ]
          }
        ]
      },
      {
        name: 'band',
        type: 'select',
        label: {
          en: 'Background',
          sv: 'Bakgrund'
        },
        description: {
          en: 'Sets the block apart with a background across the page. Strong shows it in the site’s dark colours and Gradient in a deep run of its brand colour, both also in light mode.',
          sv: 'Lyfter fram blocket med en bakgrund över hela sidan. Kraftig visar det i webbplatsens mörka färger och Färgtoning i en djup toning av dess profilfärg, båda även i ljust läge.'
        }
      }
    ]
  },
  code: {
    slug: 'code',
    label: {
      en: 'Code',
      sv: 'Kod'
    },
    availableIn: ['pages', 'reusable-content', 'content'],
    fields: [
      {
        name: 'eyebrow',
        type: 'text',
        localized: true,
        label: {
          en: 'Eyebrow',
          sv: 'Överrubrik'
        },
        description: {
          en: 'Small uppercase label shown above the heading',
          sv: 'Liten versal etikett som visas ovanför rubriken'
        }
      },
      {
        name: 'heading',
        type: 'text',
        localized: true,
        label: {
          en: 'Heading',
          sv: 'Rubrik'
        }
      },
      {
        name: 'intro',
        type: 'textarea',
        localized: true,
        label: {
          en: 'Intro',
          sv: 'Ingress'
        },
        description: {
          en: 'Short paragraph below the heading. Wrap code in `backticks`, and leave an empty line to start a new paragraph.',
          sv: 'Kort stycke under rubriken. Omge kod med `backticks` och lämna en tom rad för att börja ett nytt stycke.'
        }
      },
      {
        name: 'language',
        type: 'select',
        required: true,
        label: {
          en: 'Language',
          sv: 'Språk'
        }
      },
      {
        name: 'code',
        type: 'code',
        required: true
      },
      {
        name: 'visibleLines',
        type: 'number',
        label: {
          en: 'Visible lines',
          sv: 'Synliga rader'
        },
        description: {
          en: 'Longer code is cut off here and fades out, with a button to show all of it. Leave it empty to always show every line.',
          sv: 'Längre kod klipps här och tonas ut, med en knapp för att visa allt. Lämna tomt för att alltid visa alla rader.'
        }
      },
      {
        name: 'band',
        type: 'select',
        label: {
          en: 'Background',
          sv: 'Bakgrund'
        },
        description: {
          en: 'Sets the block apart with a background across the page. Strong shows it in the site’s dark colours and Gradient in a deep run of its brand colour, both also in light mode.',
          sv: 'Lyfter fram blocket med en bakgrund över hela sidan. Kraftig visar det i webbplatsens mörka färger och Färgtoning i en djup toning av dess profilfärg, båda även i ljust läge.'
        }
      }
    ]
  },
  'coming-soon': {
    slug: 'coming-soon',
    label: {
      en: 'Coming soon',
      sv: 'Kommer snart'
    },
    availableIn: ['pages'],
    fields: [
      {
        name: 'badge',
        type: 'text',
        localized: true,
        label: {
          en: 'Badge',
          sv: 'Etikett'
        },
        description: {
          en: 'A short line above the heading, such as "Opening soon".',
          sv: 'En kort rad ovanför rubriken, till exempel "Öppnar snart".'
        }
      },
      {
        name: 'heading',
        type: 'text',
        required: true,
        localized: true,
        label: {
          en: 'Heading',
          sv: 'Rubrik'
        }
      },
      {
        name: 'message',
        type: 'textarea',
        localized: true,
        label: {
          en: 'Message',
          sv: 'Meddelande'
        }
      },
      {
        name: 'openingDate',
        type: 'date',
        label: {
          en: 'Opening date',
          sv: 'Öppningsdatum'
        },
        description: {
          en: 'Optional. Shown as "Opening <date>" in the site’s language.',
          sv: 'Valfritt. Visas som "Öppnar <datum>" på sidans språk.'
        }
      },
      {
        name: 'contactEmail',
        type: 'email',
        label: {
          en: 'Contact email',
          sv: 'Kontakt-e-post'
        }
      },
      {
        name: 'contactPhone',
        type: 'text',
        label: {
          en: 'Contact phone',
          sv: 'Kontakttelefon'
        }
      },
      {
        name: 'notifyLabel',
        type: 'text',
        localized: true,
        label: {
          en: 'Notify button',
          sv: 'Aviseringsknapp'
        },
        description: {
          en: 'The label of a button that opens a form, such as "Notify me". Empty means no button.',
          sv: 'Texten på en knapp som öppnar ett formulär, till exempel "Avisera mig". Tomt betyder ingen knapp.'
        }
      },
      {
        name: 'notifyAnchor',
        type: 'text',
        conditional: true,
        label: {
          en: 'Form anchor',
          sv: 'Formulärets ankare'
        },
        description: {
          en: 'The anchor of a Form block on this page set to Overlay. The button opens that form.',
          sv: 'Ankaret för ett formulärblock på den här sidan som är satt till Överlägg. Knappen öppnar det formuläret.'
        }
      },
      {
        name: 'showIllustration',
        type: 'checkbox',
        label: {
          en: 'Show a drawing',
          sv: 'Visa en teckning'
        }
      },
      {
        name: 'illustration',
        type: 'textarea',
        conditional: true,
        label: {
          en: 'Illustration',
          sv: 'Illustration'
        },
        description: {
          en: 'SVG code drawn in place of the built-in drawing of the site’s pages coming home. Empty keeps the built-in one. Colours can use the theme, such as var(--brand-500).',
          sv: 'SVG-kod som ritas i stället för den inbyggda teckningen av webbplatsens sidor som kommer hem. Tomt behåller den inbyggda. Färger kan hämtas från temat, till exempel var(--brand-500).'
        }
      }
    ]
  },
  content: {
    slug: 'content',
    label: {
      en: 'Content',
      sv: 'Innehåll'
    },
    availableIn: ['pages', 'reusable-content'],
    fields: [
      {
        name: 'columns',
        type: 'array',
        fields: [
          {
            name: 'size',
            type: 'select',
            label: {
              en: 'Width',
              sv: 'Bredd'
            }
          },
          {
            name: 'richText',
            type: 'richText',
            localized: true
          },
          {
            name: 'blocks',
            type: 'blocks',
            blocks: [
              'card',
              'code',
              'custom-component',
              'form',
              'image',
              'reusable-content',
              'social-media',
              'spacing'
            ]
          }
        ]
      },
      {
        name: 'band',
        type: 'select',
        label: {
          en: 'Background',
          sv: 'Bakgrund'
        },
        description: {
          en: 'Sets the block apart with a background across the page. Strong shows it in the site’s dark colours and Gradient in a deep run of its brand colour, both also in light mode.',
          sv: 'Lyfter fram blocket med en bakgrund över hela sidan. Kraftig visar det i webbplatsens mörka färger och Färgtoning i en djup toning av dess profilfärg, båda även i ljust läge.'
        }
      }
    ]
  },
  'custom-component': {
    slug: 'custom-component',
    label: {
      en: 'Custom component',
      sv: 'Egen komponent'
    },
    availableIn: ['pages', 'reusable-content', 'content'],
    fields: [
      {
        name: 'component',
        type: 'relationship',
        required: true,
        label: {
          en: 'Component',
          sv: 'Komponent'
        }
      },
      {
        name: 'props',
        type: 'json',
        label: {
          en: 'Inputs',
          sv: 'Indata'
        },
        description: {
          en: 'The values for the inputs the component declares.',
          sv: 'Värdena för komponentens indata.'
        }
      },
      {
        name: 'band',
        type: 'select',
        label: {
          en: 'Background',
          sv: 'Bakgrund'
        },
        description: {
          en: 'Sets the block apart with a background across the page. Strong shows it in the site’s dark colours and Gradient in a deep run of its brand colour, both also in light mode.',
          sv: 'Lyfter fram blocket med en bakgrund över hela sidan. Kraftig visar det i webbplatsens mörka färger och Färgtoning i en djup toning av dess profilfärg, båda även i ljust läge.'
        }
      }
    ]
  },
  'feature-cards': {
    slug: 'feature-cards',
    label: {
      en: 'Feature cards',
      sv: 'Funktionskort'
    },
    availableIn: ['pages'],
    fields: [
      {
        name: 'eyebrow',
        type: 'text',
        localized: true,
        label: {
          en: 'Eyebrow',
          sv: 'Överrubrik'
        },
        description: {
          en: 'Small uppercase label shown above the heading',
          sv: 'Liten versal etikett som visas ovanför rubriken'
        }
      },
      {
        name: 'heading',
        type: 'text',
        required: true,
        localized: true,
        label: {
          en: 'Heading',
          sv: 'Rubrik'
        }
      },
      {
        name: 'intro',
        type: 'textarea',
        localized: true,
        label: {
          en: 'Intro',
          sv: 'Ingress'
        },
        description: {
          en: 'Short paragraph below the heading. Wrap code in `backticks`, and leave an empty line to start a new paragraph.',
          sv: 'Kort stycke under rubriken. Omge kod med `backticks` och lämna en tom rad för att börja ett nytt stycke.'
        }
      },
      {
        name: 'columns',
        type: 'select',
        label: {
          en: 'Columns',
          sv: 'Kolumner'
        },
        description: {
          en: 'Desktop column count. Auto fits to the number of items.',
          sv: 'Antal kolumner på desktop. Auto anpassar efter antal objekt.'
        }
      },
      {
        name: 'logoColor',
        type: 'select',
        label: {
          en: 'Logo colour',
          sv: 'Logotypens färg'
        },
        description: {
          en: 'With the brand colour, technology marks and SVG logos, fills and outlines alike, follow the site’s link colour. An uploaded image logo keeps its own colours.',
          sv: 'Med varumärkesfärgen följer teknikmärken och SVG-logotyper, både ytor och konturer, webbplatsens länkfärg. En uppladdad bildlogotyp behåller sina egna färger.'
        }
      },
      {
        name: 'items',
        type: 'array',
        label: {
          en: 'Cards',
          sv: 'Kort'
        },
        fields: [
          {
            name: 'brand',
            type: 'group',
            label: {
              en: 'Branding',
              sv: 'Märkning'
            },
            description: {
              en: 'Icon and color for this item',
              sv: 'Ikon och färg för objektet'
            },
            fields: [
              {
                name: 'icon',
                type: 'text',
                label: {
                  en: 'Icon',
                  sv: 'Ikon'
                }
              },
              {
                name: 'color',
                type: 'text',
                label: {
                  en: 'Color',
                  sv: 'Färg'
                }
              },
              {
                name: 'tech',
                type: 'select',
                label: {
                  en: 'Or a technology',
                  sv: 'Eller en teknik'
                },
                description: {
                  en: 'Shows the technology’s own mark, in place of the icon. Leave it empty to add a logo of your own.',
                  sv: 'Visar teknikens eget märke, i stället för ikonen. Lämna tomt för att lägga till en egen logotyp.'
                }
              },
              {
                name: 'logo',
                type: 'group',
                conditional: true,
                label: {
                  en: 'Own logo',
                  sv: 'Egen logotyp'
                },
                fields: [
                  {
                    name: 'source',
                    type: 'select',
                    label: {
                      en: 'Source',
                      sv: 'Källa'
                    }
                  },
                  {
                    name: 'svgCode',
                    type: 'textarea',
                    conditional: true,
                    label: {
                      en: 'SVG code',
                      sv: 'SVG-kod'
                    },
                    description: {
                      en: 'Paste the SVG markup, with a viewBox. A part filled with currentColor follows the text colour, so a dark mark stays visible on a dark background.',
                      sv: 'Klistra in SVG-koden, med en viewBox. En del som fylls med currentColor följer textfärgen, så att ett mörkt märke syns även mot mörk bakgrund.'
                    }
                  },
                  {
                    name: 'file',
                    type: 'upload',
                    conditional: true,
                    label: {
                      en: 'Image',
                      sv: 'Bild'
                    },
                    description: {
                      en: 'A square image reads best. An image keeps its colours, so pick one that shows against the block’s background.',
                      sv: 'En kvadratisk bild fungerar bäst. En bild behåller sina färger, så välj en som syns mot blockets bakgrund.'
                    }
                  }
                ]
              }
            ]
          },
          {
            name: 'title',
            type: 'text',
            required: true,
            localized: true,
            label: {
              en: 'Title',
              sv: 'Titel'
            }
          },
          {
            name: 'description',
            type: 'textarea',
            required: true,
            localized: true,
            label: {
              en: 'Description',
              sv: 'Beskrivning'
            }
          }
        ]
      },
      {
        name: 'band',
        type: 'select',
        label: {
          en: 'Background',
          sv: 'Bakgrund'
        },
        description: {
          en: 'Sets the block apart with a background across the page. Strong shows it in the site’s dark colours and Gradient in a deep run of its brand colour, both also in light mode.',
          sv: 'Lyfter fram blocket med en bakgrund över hela sidan. Kraftig visar det i webbplatsens mörka färger och Färgtoning i en djup toning av dess profilfärg, båda även i ljust läge.'
        }
      }
    ]
  },
  'feature-section': {
    slug: 'feature-section',
    label: {
      en: 'Feature section',
      sv: 'Funktionssektion'
    },
    availableIn: ['pages'],
    fields: [
      {
        name: 'eyebrow',
        type: 'text',
        localized: true,
        label: {
          en: 'Eyebrow',
          sv: 'Överrubrik'
        },
        description: {
          en: 'Small uppercase label shown above the heading',
          sv: 'Liten versal etikett som visas ovanför rubriken'
        }
      },
      {
        name: 'heading',
        type: 'text',
        required: true,
        localized: true,
        label: {
          en: 'Heading',
          sv: 'Rubrik'
        }
      },
      {
        name: 'intro',
        type: 'textarea',
        localized: true,
        label: {
          en: 'Intro',
          sv: 'Ingress'
        },
        description: {
          en: 'Short paragraph below the heading. Wrap code in `backticks`, and leave an empty line to start a new paragraph.',
          sv: 'Kort stycke under rubriken. Omge kod med `backticks` och lämna en tom rad för att börja ett nytt stycke.'
        }
      },
      {
        name: 'enableLink',
        type: 'checkbox',
        label: {
          en: 'Show a link below the intro',
          sv: 'Visa en länk under ingressen'
        }
      },
      {
        name: 'link',
        type: 'group',
        conditional: true,
        fields: [
          {
            name: 'type',
            type: 'radio'
          },
          {
            name: 'newTab',
            type: 'checkbox',
            label: {
              en: 'Open in new tab',
              sv: 'Öppna i ny flik'
            }
          },
          {
            name: 'reference',
            type: 'relationship',
            required: true,
            conditional: true,
            label: {
              en: 'Document to link to',
              sv: 'Dokument att länka till'
            }
          },
          {
            name: 'url',
            type: 'text',
            required: true,
            conditional: true,
            label: {
              en: 'Custom URL',
              sv: 'Anpassad URL'
            },
            description: {
              en: 'Add protocol (http:// or https://) if the link is external',
              sv: 'Lägg till protokoll (http:// eller https://) om länken är extern'
            }
          },
          {
            name: 'label',
            type: 'text',
            required: true,
            localized: true,
            label: {
              en: 'Label',
              sv: 'Etikett'
            }
          }
        ]
      },
      {
        name: 'linkStyle',
        type: 'select',
        conditional: true,
        label: {
          en: 'Link style',
          sv: 'Länkens utseende'
        },
        description: {
          en: 'A button asks to be clicked. Text reads as a reference, for a page that asks nothing of its visitor.',
          sv: 'En knapp uppmanar till ett klick. Text uppfattas som en hänvisning, för en sida som inte ber besökaren om något.'
        }
      },
      {
        name: 'media',
        type: 'upload',
        label: {
          en: 'Visual',
          sv: 'Bild'
        },
        description: {
          en: 'The image that carries the claim above it.',
          sv: 'Bilden som bär påståendet ovanför.'
        }
      },
      {
        name: 'illustration',
        type: 'textarea',
        label: {
          en: 'Illustration',
          sv: 'Illustration'
        },
        description: {
          en: 'SVG code, drawn in the page itself. Colours can use the theme, such as var(--brand-500) or var(--foreground), so it follows a change of theme. Shown instead of the visual when both are set.',
          sv: 'SVG-kod som ritas direkt i sidan. Färger kan hämtas från temat, till exempel var(--brand-500) eller var(--foreground), så att den följer med när temat byts. Visas i stället för bilden när båda är angivna.'
        }
      },
      {
        name: 'subFeatures',
        type: 'array',
        label: {
          en: 'Supporting points',
          sv: 'Stödpunkter'
        },
        description: {
          en: 'Shown as one divided row beneath the visual. Two to four reads best.',
          sv: 'Visas som en delad rad under bilden. Två till fyra fungerar bäst.'
        },
        fields: [
          {
            name: 'title',
            type: 'text',
            required: true,
            localized: true,
            label: {
              en: 'Title',
              sv: 'Titel'
            }
          },
          {
            name: 'body',
            type: 'textarea',
            required: true,
            localized: true,
            label: {
              en: 'Body',
              sv: 'Text'
            }
          }
        ]
      },
      {
        name: 'band',
        type: 'select',
        label: {
          en: 'Background',
          sv: 'Bakgrund'
        },
        description: {
          en: 'Sets the block apart with a background across the page. Strong shows it in the site’s dark colours and Gradient in a deep run of its brand colour, both also in light mode.',
          sv: 'Lyfter fram blocket med en bakgrund över hela sidan. Kraftig visar det i webbplatsens mörka färger och Färgtoning i en djup toning av dess profilfärg, båda även i ljust läge.'
        }
      }
    ]
  },
  'file-area': {
    slug: 'file-area',
    label: {
      en: 'File Area',
      sv: 'Filyta'
    },
    availableIn: ['pages', 'reusable-content'],
    fields: [
      {
        name: 'tags',
        type: 'relationship',
        label: {
          en: 'Tags',
          sv: 'Etiketter'
        },
        description: {
          en: 'Select tags that represent the files to show in the file area. The tagged files need External access ticked to reach visitors.',
          sv: 'Välj etiketter som representerar de filer som ska visas i filytan. Filerna behöver ha Extern åtkomst ikryssad för att nå besökare.'
        }
      },
      {
        name: 'files',
        type: 'array',
        fields: [
          {
            name: 'media',
            type: 'relationship'
          }
        ]
      },
      {
        name: 'band',
        type: 'select',
        label: {
          en: 'Background',
          sv: 'Bakgrund'
        },
        description: {
          en: 'Sets the block apart with a background across the page. Strong shows it in the site’s dark colours and Gradient in a deep run of its brand colour, both also in light mode.',
          sv: 'Lyfter fram blocket med en bakgrund över hela sidan. Kraftig visar det i webbplatsens mörka färger och Färgtoning i en djup toning av dess profilfärg, båda även i ljust läge.'
        }
      }
    ]
  },
  form: {
    slug: 'form',
    label: {
      en: 'Forms',
      sv: 'Formulär'
    },
    availableIn: ['pages', 'reusable-content', 'content'],
    fields: [
      {
        name: 'form',
        type: 'relationship',
        required: true
      },
      {
        name: 'enableIntro',
        type: 'checkbox',
        label: {
          en: 'Add an introduction to the form',
          sv: 'Lägg till en introduktion till formuläret'
        }
      },
      {
        name: 'introContent',
        type: 'richText',
        conditional: true,
        label: {
          en: 'Introduction',
          sv: 'Introduktion'
        }
      },
      {
        name: 'display',
        type: 'select',
        label: {
          en: 'Display',
          sv: 'Visning'
        },
        description: {
          en: 'On the page draws the form where the block sits. Overlay keeps it hidden until a link to #anchor opens it beside the page, as a panel on a wide screen and a sheet from the bottom on a phone.',
          sv: 'På sidan ritar formuläret där blocket ligger. Överlägg håller det dolt tills en länk till #ankare öppnar det bredvid sidan, som en panel på bred skärm och ett ark nedifrån på en telefon.'
        }
      },
      {
        name: 'anchor',
        type: 'text',
        label: {
          en: 'Anchor',
          sv: 'Ankare'
        },
        description: {
          en: 'What a link reaches the form by, as #anchor. Lowercase letters, digits and dashes.',
          sv: 'Det en länk når formuläret genom, som #ankare. Små bokstäver, siffror och bindestreck.'
        }
      },
      {
        name: 'overlayTitle',
        type: 'text',
        conditional: true,
        localized: true,
        label: {
          en: 'Overlay title',
          sv: 'Överläggets rubrik'
        },
        description: {
          en: 'The heading of the panel. Empty means the form’s own title.',
          sv: 'Panelens rubrik. Tomt betyder formulärets egen titel.'
        }
      },
      {
        name: 'band',
        type: 'select',
        label: {
          en: 'Background',
          sv: 'Bakgrund'
        },
        description: {
          en: 'Sets the block apart with a background across the page. Strong shows it in the site’s dark colours and Gradient in a deep run of its brand colour, both also in light mode.',
          sv: 'Lyfter fram blocket med en bakgrund över hela sidan. Kraftig visar det i webbplatsens mörka färger och Färgtoning i en djup toning av dess profilfärg, båda även i ljust läge.'
        }
      }
    ]
  },
  gallery: {
    slug: 'gallery',
    label: {
      en: 'Gallery',
      sv: 'Galleri'
    },
    availableIn: ['pages', 'reusable-content'],
    fields: [
      {
        name: 'eyebrow',
        type: 'text',
        localized: true,
        label: {
          en: 'Eyebrow',
          sv: 'Överrubrik'
        },
        description: {
          en: 'Small uppercase label shown above the heading',
          sv: 'Liten versal etikett som visas ovanför rubriken'
        }
      },
      {
        name: 'heading',
        type: 'text',
        localized: true,
        label: {
          en: 'Heading',
          sv: 'Rubrik'
        }
      },
      {
        name: 'intro',
        type: 'textarea',
        localized: true,
        label: {
          en: 'Intro',
          sv: 'Ingress'
        },
        description: {
          en: 'Short paragraph below the heading. Wrap code in `backticks`, and leave an empty line to start a new paragraph.',
          sv: 'Kort stycke under rubriken. Omge kod med `backticks` och lämna en tom rad för att börja ett nytt stycke.'
        }
      },
      {
        name: 'layout',
        type: 'select',
        label: {
          en: 'Layout',
          sv: 'Layout'
        },
        description: {
          en: 'Collage lays the photos out like a scrapbook, each a little askew, sized by the item. Row lines them up evenly, with a caption under each.',
          sv: 'Kollage lägger bilderna som i en klippbok, lite på sned, i den storlek varje bild anger. Rad radar upp dem jämnt, med en bildtext under var och en.'
        }
      },
      {
        name: 'items',
        type: 'array',
        label: {
          en: 'Photos',
          sv: 'Bilder'
        },
        fields: [
          {
            name: 'image',
            type: 'upload',
            required: true,
            label: {
              en: 'Image',
              sv: 'Bild'
            }
          },
          {
            name: 'size',
            type: 'select',
            conditional: true,
            label: {
              en: 'Size',
              sv: 'Storlek'
            },
            description: {
              en: 'Wide takes two columns, tall two rows.',
              sv: 'Bred tar två kolumner, hög två rader.'
            }
          },
          {
            name: 'caption',
            type: 'text',
            conditional: true,
            localized: true,
            label: {
              en: 'Caption',
              sv: 'Bildtext'
            }
          }
        ]
      },
      {
        name: 'band',
        type: 'select',
        label: {
          en: 'Background',
          sv: 'Bakgrund'
        },
        description: {
          en: 'Sets the block apart with a background across the page. Strong shows it in the site’s dark colours and Gradient in a deep run of its brand colour, both also in light mode.',
          sv: 'Lyfter fram blocket med en bakgrund över hela sidan. Kraftig visar det i webbplatsens mörka färger och Färgtoning i en djup toning av dess profilfärg, båda även i ljust läge.'
        }
      }
    ]
  },
  hero: {
    slug: 'hero',
    label: {
      en: 'Hero',
      sv: 'Hero'
    },
    availableIn: ['pages'],
    fields: [
      {
        name: 'badge',
        type: 'text',
        localized: true,
        label: {
          en: 'Badge',
          sv: 'Etikett'
        },
        description: {
          en: 'Optional pill above the headline. The tenant logo is shown automatically when available.',
          sv: 'Valfri etikett ovanför rubriken. Arbetsgruppens logotyp visas automatiskt när den är tillgänglig.'
        }
      },
      {
        name: 'heading',
        type: 'text',
        required: true,
        localized: true,
        label: {
          en: 'Headline',
          sv: 'Rubrik'
        }
      },
      {
        name: 'lede',
        type: 'textarea',
        required: true,
        localized: true,
        label: {
          en: 'Introduction',
          sv: 'Introduktion'
        },
        description: {
          en: 'The part that hooks the reader and conveys the most essential information (often answering who, what, when, where, why). Wrap code in `backticks`.',
          sv: 'Den del som fångar läsaren och förmedlar den mest väsentliga informationen (ofta svar på vem, vad, när, var, varför). Omge kod med `backticks`.'
        }
      },
      {
        name: 'layout',
        type: 'select',
        label: {
          en: 'Layout',
          sv: 'Layout'
        },
        description: {
          en: 'Standard sets the text to the left with a visual beneath. Fill centres the text and makes the block fill the screen under the header, with no visual.',
          sv: 'Standard placerar texten till vänster med en bild under. Fyll centrerar texten och låter blocket fylla skärmen under sidhuvudet, utan bild.'
        }
      },
      {
        name: 'decoration',
        type: 'select',
        label: {
          en: 'Decoration',
          sv: 'Dekoration'
        },
        description: {
          en: 'A static drawing in the theme’s own colour along the bottom of the block, fading upward.',
          sv: 'En stillbild i temats egen färg längs blockets nederkant, som tonar uppåt.'
        }
      },
      {
        name: 'media',
        type: 'upload',
        conditional: true,
        label: {
          en: 'Visual',
          sv: 'Bild'
        },
        description: {
          en: 'Shown below the actions. What makes the claim above checkable rather than asserted.',
          sv: 'Visas under knapparna. Det som gör påståendet ovanför kontrollerbart i stället för påstått.'
        }
      },
      {
        name: 'illustration',
        type: 'textarea',
        conditional: true,
        label: {
          en: 'Illustration',
          sv: 'Illustration'
        },
        description: {
          en: 'SVG code, drawn in the page itself. Colours can use the theme, such as var(--brand-500) or var(--foreground), so it follows a change of theme. Shown instead of the visual when both are set.',
          sv: 'SVG-kod som ritas direkt i sidan. Färger kan hämtas från temat, till exempel var(--brand-500) eller var(--foreground), så att den följer med när temat byts. Visas i stället för bilden när båda är angivna.'
        }
      },
      {
        name: 'actions',
        type: 'array',
        label: {
          en: 'Actions',
          sv: 'Åtgärder'
        },
        fields: [
          {
            name: 'link',
            type: 'group',
            fields: [
              {
                name: 'type',
                type: 'radio'
              },
              {
                name: 'newTab',
                type: 'checkbox',
                label: {
                  en: 'Open in new tab',
                  sv: 'Öppna i ny flik'
                }
              },
              {
                name: 'reference',
                type: 'relationship',
                required: true,
                conditional: true,
                label: {
                  en: 'Document to link to',
                  sv: 'Dokument att länka till'
                }
              },
              {
                name: 'url',
                type: 'text',
                required: true,
                conditional: true,
                label: {
                  en: 'Custom URL',
                  sv: 'Anpassad URL'
                },
                description: {
                  en: 'Add protocol (http:// or https://) if the link is external',
                  sv: 'Lägg till protokoll (http:// eller https://) om länken är extern'
                }
              },
              {
                name: 'label',
                type: 'text',
                required: true,
                localized: true,
                label: {
                  en: 'Label',
                  sv: 'Etikett'
                }
              }
            ]
          },
          {
            name: 'emphasis',
            type: 'select',
            label: {
              en: 'Emphasis',
              sv: 'Betoning'
            }
          }
        ]
      },
      {
        name: 'band',
        type: 'select',
        label: {
          en: 'Background',
          sv: 'Bakgrund'
        },
        description: {
          en: 'Sets the block apart with a background across the page. Strong shows it in the site’s dark colours and Gradient in a deep run of its brand colour, both also in light mode.',
          sv: 'Lyfter fram blocket med en bakgrund över hela sidan. Kraftig visar det i webbplatsens mörka färger och Färgtoning i en djup toning av dess profilfärg, båda även i ljust läge.'
        }
      }
    ]
  },
  image: {
    slug: 'image',
    label: {
      en: 'Image',
      sv: 'Bild'
    },
    availableIn: ['pages', 'reusable-content', 'content'],
    fields: [
      {
        name: 'media',
        type: 'upload',
        required: true,
        label: {
          en: 'Image',
          sv: 'Bild'
        },
        description: {
          en: 'Select an image.',
          sv: 'Välj en bild.'
        }
      },
      {
        name: 'band',
        type: 'select',
        label: {
          en: 'Background',
          sv: 'Bakgrund'
        },
        description: {
          en: 'Sets the block apart with a background across the page. Strong shows it in the site’s dark colours and Gradient in a deep run of its brand colour, both also in light mode.',
          sv: 'Lyfter fram blocket med en bakgrund över hela sidan. Kraftig visar det i webbplatsens mörka färger och Färgtoning i en djup toning av dess profilfärg, båda även i ljust läge.'
        }
      }
    ]
  },
  letter: {
    slug: 'letter',
    label: {
      en: 'Letter',
      sv: 'Brev'
    },
    availableIn: ['pages'],
    fields: [
      {
        name: 'heading',
        type: 'text',
        localized: true,
        label: {
          en: 'Heading',
          sv: 'Rubrik'
        }
      },
      {
        name: 'text',
        type: 'richText',
        localized: true,
        label: {
          en: 'Letter',
          sv: 'Brev'
        },
        description: {
          en: 'Write it the way you would say it. A few short paragraphs read best.',
          sv: 'Skriv som du skulle säga det. Några korta stycken fungerar bäst.'
        }
      },
      {
        name: 'signature',
        type: 'group',
        label: {
          en: 'Signature',
          sv: 'Underskrift'
        },
        description: {
          en: 'Optional. Only the parts you fill in are shown.',
          sv: 'Valfri. Bara de delar du fyller i visas.'
        },
        fields: [
          {
            name: 'greeting',
            type: 'text',
            localized: true,
            label: {
              en: 'Closing greeting',
              sv: 'Avslutande hälsning'
            },
            description: {
              en: 'For example "Warm regards".',
              sv: 'Till exempel "Varma hälsningar".'
            }
          },
          {
            name: 'name',
            type: 'text',
            localized: true,
            label: {
              en: 'Name',
              sv: 'Namn'
            }
          },
          {
            name: 'role',
            type: 'text',
            localized: true,
            label: {
              en: 'Role',
              sv: 'Roll'
            }
          },
          {
            name: 'portrait',
            type: 'upload',
            label: {
              en: 'Portrait',
              sv: 'Porträtt'
            },
            description: {
              en: 'Shown as a round picture beside the name.',
              sv: 'Visas som en rund bild bredvid namnet.'
            }
          },
          {
            name: 'signatureImage',
            type: 'upload',
            label: {
              en: 'Handwritten signature',
              sv: 'Handskriven namnteckning'
            },
            description: {
              en: 'An image of your signature. A dark signature on a transparent background works best.',
              sv: 'En bild av din namnteckning. En mörk namnteckning på genomskinlig bakgrund fungerar bäst.'
            }
          }
        ]
      },
      {
        name: 'band',
        type: 'select',
        label: {
          en: 'Background',
          sv: 'Bakgrund'
        },
        description: {
          en: 'Sets the block apart with a background across the page. Strong shows it in the site’s dark colours and Gradient in a deep run of its brand colour, both also in light mode.',
          sv: 'Lyfter fram blocket med en bakgrund över hela sidan. Kraftig visar det i webbplatsens mörka färger och Färgtoning i en djup toning av dess profilfärg, båda även i ljust läge.'
        }
      }
    ]
  },
  mermaid: {
    slug: 'mermaid',
    label: {
      en: 'Mermaid diagram',
      sv: 'Mermaid-diagram'
    },
    availableIn: [],
    fields: [
      {
        name: 'code',
        type: 'textarea',
        required: true,
        label: {
          en: 'Diagram',
          sv: 'Diagram'
        },
        description: {
          en: 'Mermaid syntax, for example `flowchart LR` followed by its nodes. Shown as plain code until the diagram is drawn.',
          sv: 'Mermaid-syntax, till exempel `flowchart LR` följt av noderna. Visas som vanlig kod tills diagrammet är ritat.'
        }
      },
      {
        name: 'caption',
        type: 'text',
        label: {
          en: 'Caption',
          sv: 'Bildtext'
        }
      }
    ]
  },
  'pill-list': {
    slug: 'pill-list',
    label: {
      en: 'Pill list',
      sv: 'Etikettlista'
    },
    availableIn: ['pages'],
    fields: [
      {
        name: 'eyebrow',
        type: 'text',
        localized: true,
        label: {
          en: 'Eyebrow',
          sv: 'Överrubrik'
        },
        description: {
          en: 'Small uppercase label shown above the heading',
          sv: 'Liten versal etikett som visas ovanför rubriken'
        }
      },
      {
        name: 'heading',
        type: 'text',
        required: true,
        localized: true,
        label: {
          en: 'Heading',
          sv: 'Rubrik'
        }
      },
      {
        name: 'intro',
        type: 'textarea',
        localized: true,
        label: {
          en: 'Intro',
          sv: 'Ingress'
        },
        description: {
          en: 'Short paragraph below the heading. Wrap code in `backticks`, and leave an empty line to start a new paragraph.',
          sv: 'Kort stycke under rubriken. Omge kod med `backticks` och lämna en tom rad för att börja ett nytt stycke.'
        }
      },
      {
        name: 'logoColor',
        type: 'select',
        label: {
          en: 'Logo colour',
          sv: 'Logotypens färg'
        },
        description: {
          en: 'With the brand colour, technology marks and SVG logos, fills and outlines alike, follow the site’s link colour. An uploaded image logo keeps its own colours.',
          sv: 'Med varumärkesfärgen följer teknikmärken och SVG-logotyper, både ytor och konturer, webbplatsens länkfärg. En uppladdad bildlogotyp behåller sina egna färger.'
        }
      },
      {
        name: 'items',
        type: 'array',
        label: {
          en: 'Pills',
          sv: 'Etiketter'
        },
        fields: [
          {
            name: 'label',
            type: 'text',
            required: true,
            label: {
              en: 'Label',
              sv: 'Etikett'
            },
            description: {
              en: 'e.g. "my-package"',
              sv: 't.ex. "mitt-paket"'
            }
          },
          {
            name: 'url',
            type: 'text',
            label: {
              en: 'URL',
              sv: 'URL'
            },
            description: {
              en: 'Optional external link',
              sv: 'Valfri extern länk'
            }
          },
          {
            name: 'icon',
            type: 'select',
            label: {
              en: 'Logo',
              sv: 'Logotyp'
            },
            description: {
              en: 'A technology’s own mark, drawn in its brand colour. Leave it empty to add a logo of your own.',
              sv: 'En tekniks eget märke, i dess egen färg. Lämna tomt för att lägga till en egen logotyp.'
            }
          },
          {
            name: 'logo',
            type: 'group',
            conditional: true,
            label: {
              en: 'Own logo',
              sv: 'Egen logotyp'
            },
            fields: [
              {
                name: 'source',
                type: 'select',
                label: {
                  en: 'Source',
                  sv: 'Källa'
                }
              },
              {
                name: 'svgCode',
                type: 'textarea',
                conditional: true,
                label: {
                  en: 'SVG code',
                  sv: 'SVG-kod'
                },
                description: {
                  en: 'Paste the SVG markup, with a viewBox. A part filled with currentColor follows the text colour, so a dark mark stays visible on a dark background.',
                  sv: 'Klistra in SVG-koden, med en viewBox. En del som fylls med currentColor följer textfärgen, så att ett mörkt märke syns även mot mörk bakgrund.'
                }
              },
              {
                name: 'file',
                type: 'upload',
                conditional: true,
                label: {
                  en: 'Image',
                  sv: 'Bild'
                },
                description: {
                  en: 'A square image reads best. An image keeps its colours, so pick one that shows against the block’s background.',
                  sv: 'En kvadratisk bild fungerar bäst. En bild behåller sina färger, så välj en som syns mot blockets bakgrund.'
                }
              }
            ]
          }
        ]
      },
      {
        name: 'band',
        type: 'select',
        label: {
          en: 'Background',
          sv: 'Bakgrund'
        },
        description: {
          en: 'Sets the block apart with a background across the page. Strong shows it in the site’s dark colours and Gradient in a deep run of its brand colour, both also in light mode.',
          sv: 'Lyfter fram blocket med en bakgrund över hela sidan. Kraftig visar det i webbplatsens mörka färger och Färgtoning i en djup toning av dess profilfärg, båda även i ljust läge.'
        }
      }
    ]
  },
  posts: {
    slug: 'posts',
    label: {
      en: 'Posts Listing',
      sv: 'Inlägglista'
    },
    availableIn: ['pages'],
    fields: [
      {
        name: 'title',
        type: 'text',
        localized: true,
        label: {
          en: 'Title',
          sv: 'Titel'
        },
        description: {
          en: 'A section heading. Leave empty when the listing needs none, such as under a hero.',
          sv: 'En rubrik för avsnittet. Lämna tomt när listan inte behöver någon, till exempel under en hero.'
        }
      },
      {
        name: 'description',
        type: 'textarea',
        localized: true,
        label: {
          en: 'Description',
          sv: 'Beskrivning'
        }
      },
      {
        name: 'limit',
        type: 'number',
        required: true,
        label: {
          en: 'Max posts',
          sv: 'Max inlägg'
        },
        description: {
          en: 'Maximum number of posts to display',
          sv: 'Maximalt antal inlägg att visa'
        }
      },
      {
        name: 'categories',
        type: 'relationship',
        label: {
          en: 'Categories',
          sv: 'Kategorier'
        },
        description: {
          en: 'Show only posts in at least one of these categories. Leave empty to show every post.',
          sv: 'Visa bara inlägg i minst en av dessa kategorier. Lämna tomt för att visa alla inlägg.'
        }
      },
      {
        name: 'band',
        type: 'select',
        label: {
          en: 'Background',
          sv: 'Bakgrund'
        },
        description: {
          en: 'Sets the block apart with a background across the page. Strong shows it in the site’s dark colours and Gradient in a deep run of its brand colour, both also in light mode.',
          sv: 'Lyfter fram blocket med en bakgrund över hela sidan. Kraftig visar det i webbplatsens mörka färger och Färgtoning i en djup toning av dess profilfärg, båda även i ljust läge.'
        }
      }
    ]
  },
  'reusable-content': {
    slug: 'reusable-content',
    label: {
      en: 'Reusable Content',
      sv: 'Delat Innehåll'
    },
    availableIn: ['pages', 'content'],
    fields: [
      {
        name: 'reusableContent',
        type: 'relationship',
        required: true
      },
      {
        name: 'refId',
        type: 'text',
        label: {
          en: 'Reference',
          sv: 'Referens'
        },
        description: {
          en: 'Optional reference that can be used to identify this block with CSS or JavaScript.',
          sv: 'Valfri referens som kan användas för att identifiera blocket med CSS eller JavaScript.'
        }
      }
    ]
  },
  showcase: {
    slug: 'showcase',
    label: {
      en: 'Showcase',
      sv: 'Showcase'
    },
    availableIn: ['pages'],
    fields: [
      {
        name: 'eyebrow',
        type: 'text',
        localized: true,
        label: {
          en: 'Eyebrow',
          sv: 'Överrubrik'
        },
        description: {
          en: 'Small uppercase label shown above the heading',
          sv: 'Liten versal etikett som visas ovanför rubriken'
        }
      },
      {
        name: 'heading',
        type: 'text',
        required: true,
        localized: true,
        label: {
          en: 'Heading',
          sv: 'Rubrik'
        }
      },
      {
        name: 'intro',
        type: 'textarea',
        localized: true,
        label: {
          en: 'Intro',
          sv: 'Ingress'
        },
        description: {
          en: 'Short paragraph below the heading. Wrap code in `backticks`, and leave an empty line to start a new paragraph.',
          sv: 'Kort stycke under rubriken. Omge kod med `backticks` och lämna en tom rad för att börja ett nytt stycke.'
        }
      },
      {
        name: 'enableHeaderLink',
        type: 'checkbox',
        label: {
          en: 'Show link in the header',
          sv: 'Visa länk i rubriken'
        }
      },
      {
        name: 'link',
        type: 'group',
        conditional: true,
        fields: [
          {
            name: 'type',
            type: 'radio'
          },
          {
            name: 'newTab',
            type: 'checkbox',
            label: {
              en: 'Open in new tab',
              sv: 'Öppna i ny flik'
            }
          },
          {
            name: 'reference',
            type: 'relationship',
            required: true,
            conditional: true,
            label: {
              en: 'Document to link to',
              sv: 'Dokument att länka till'
            }
          },
          {
            name: 'url',
            type: 'text',
            required: true,
            conditional: true,
            label: {
              en: 'Custom URL',
              sv: 'Anpassad URL'
            },
            description: {
              en: 'Add protocol (http:// or https://) if the link is external',
              sv: 'Lägg till protokoll (http:// eller https://) om länken är extern'
            }
          },
          {
            name: 'label',
            type: 'text',
            required: true,
            localized: true,
            label: {
              en: 'Label',
              sv: 'Etikett'
            }
          }
        ]
      },
      {
        name: 'items',
        type: 'array',
        label: {
          en: 'Items',
          sv: 'Objekt'
        },
        fields: [
          {
            name: 'tag',
            type: 'text',
            localized: true,
            label: {
              en: 'Tag',
              sv: 'Etikett'
            },
            description: {
              en: 'Small badge, e.g. "Platform"',
              sv: 'Liten etikett, t.ex. "Plattform"'
            }
          },
          {
            name: 'title',
            type: 'text',
            required: true,
            localized: true,
            label: {
              en: 'Title',
              sv: 'Titel'
            }
          },
          {
            name: 'description',
            type: 'textarea',
            required: true,
            localized: true,
            label: {
              en: 'Description',
              sv: 'Beskrivning'
            }
          },
          {
            name: 'meta',
            type: 'text',
            label: {
              en: 'Meta',
              sv: 'Meta'
            },
            description: {
              en: 'Short tags separated by | or ·, e.g. "Nx | Payload | Postgres". Each one shows as a badge.',
              sv: 'Korta etiketter åtskilda med | eller ·, t.ex. "Nx | Payload | Postgres". Var och en visas som en bricka.'
            }
          },
          {
            name: 'link',
            type: 'group',
            fields: [
              {
                name: 'type',
                type: 'radio'
              },
              {
                name: 'newTab',
                type: 'checkbox',
                label: {
                  en: 'Open in new tab',
                  sv: 'Öppna i ny flik'
                }
              },
              {
                name: 'reference',
                type: 'relationship',
                required: true,
                conditional: true,
                label: {
                  en: 'Document to link to',
                  sv: 'Dokument att länka till'
                }
              },
              {
                name: 'url',
                type: 'text',
                required: true,
                conditional: true,
                label: {
                  en: 'Custom URL',
                  sv: 'Anpassad URL'
                },
                description: {
                  en: 'Add protocol (http:// or https://) if the link is external',
                  sv: 'Lägg till protokoll (http:// eller https://) om länken är extern'
                }
              },
              {
                name: 'label',
                type: 'text',
                required: true,
                localized: true,
                label: {
                  en: 'Label',
                  sv: 'Etikett'
                }
              }
            ]
          }
        ]
      },
      {
        name: 'band',
        type: 'select',
        label: {
          en: 'Background',
          sv: 'Bakgrund'
        },
        description: {
          en: 'Sets the block apart with a background across the page. Strong shows it in the site’s dark colours and Gradient in a deep run of its brand colour, both also in light mode.',
          sv: 'Lyfter fram blocket med en bakgrund över hela sidan. Kraftig visar det i webbplatsens mörka färger och Färgtoning i en djup toning av dess profilfärg, båda även i ljust läge.'
        }
      }
    ]
  },
  'social-media': {
    slug: 'social-media',
    label: {
      en: 'Social Media',
      sv: 'Sociala Media'
    },
    availableIn: ['pages', 'reusable-content', 'content'],
    fields: [
      {
        name: 'social',
        type: 'array',
        label: {
          en: 'Social Media Links',
          sv: 'Länkar till sociala medier'
        },
        fields: [
          {
            name: 'platform',
            type: 'select',
            required: true,
            label: {
              en: 'Platform',
              sv: 'Plattform'
            }
          },
          {
            name: 'email',
            type: 'email',
            required: true,
            conditional: true,
            label: {
              en: 'Email',
              sv: 'E-post'
            }
          },
          {
            name: 'phone',
            type: 'text',
            required: true,
            conditional: true,
            label: {
              en: 'Phone',
              sv: 'Telefon'
            }
          },
          {
            name: 'url',
            type: 'text',
            required: true,
            conditional: true,
            label: {
              en: 'URL',
              sv: 'URL'
            }
          },
          {
            name: 'withLabel',
            type: 'checkbox',
            label: {
              en: 'With label',
              sv: 'Med text'
            }
          },
          {
            name: 'label',
            type: 'text',
            conditional: true,
            label: {
              en: 'Icon label',
              sv: 'Ikon text'
            },
            description: {
              en: 'Short text to display next to the icon',
              sv: 'Kort text som visas bredvid ikonen'
            }
          }
        ]
      },
      {
        name: 'direction',
        type: 'radio',
        conditional: true,
        label: {
          en: 'Direction',
          sv: 'Riktning'
        },
        description: {
          en: 'How the social media links are displayed',
          sv: 'Hur länkarna ska visas'
        }
      },
      {
        name: 'band',
        type: 'select',
        label: {
          en: 'Background',
          sv: 'Bakgrund'
        },
        description: {
          en: 'Sets the block apart with a background across the page. Strong shows it in the site’s dark colours and Gradient in a deep run of its brand colour, both also in light mode.',
          sv: 'Lyfter fram blocket med en bakgrund över hela sidan. Kraftig visar det i webbplatsens mörka färger och Färgtoning i en djup toning av dess profilfärg, båda även i ljust läge.'
        }
      }
    ]
  },
  spacing: {
    slug: 'spacing',
    label: {
      en: 'Empty Spacing',
      sv: 'Tomrum'
    },
    availableIn: ['pages', 'reusable-content', 'content'],
    fields: [
      {
        name: 'size',
        type: 'select',
        required: true,
        label: {
          en: 'Size',
          sv: 'Storlek'
        },
        description: {
          en: 'Regular spacing size matches the default spacing between blocks',
          sv: '"Regular" matchar det normala avståndet som finns mellan block'
        }
      },
      {
        name: 'divider',
        type: 'checkbox',
        label: {
          en: 'Horizontal divider',
          sv: 'Horisontell linje'
        }
      },
      {
        name: 'color',
        type: 'text',
        conditional: true,
        label: {
          en: 'Color',
          sv: 'Färg'
        },
        description: {
          en: 'Override divider theme color',
          sv: 'Sätt en annan färg än temats för divider'
        }
      }
    ]
  },
  testimonial: {
    slug: 'testimonial',
    label: {
      en: 'Testimonial',
      sv: 'Omdöme'
    },
    availableIn: ['pages'],
    fields: [
      {
        name: 'quote',
        type: 'textarea',
        required: true,
        localized: true,
        label: {
          en: 'Quote',
          sv: 'Citat'
        },
        description: {
          en: 'In their words, not yours. One or two sentences carry further than a paragraph.',
          sv: 'Med deras ord, inte dina. En eller två meningar bär längre än ett stycke.'
        }
      },
      {
        name: 'author',
        type: 'group',
        label: {
          en: 'Attribution',
          sv: 'Källa'
        },
        fields: [
          {
            name: 'name',
            type: 'text',
            required: true,
            label: {
              en: 'Name',
              sv: 'Namn'
            }
          },
          {
            name: 'role',
            type: 'text',
            localized: true,
            label: {
              en: 'Role and company',
              sv: 'Roll och företag'
            }
          },
          {
            name: 'avatar',
            type: 'upload',
            label: {
              en: 'Portrait',
              sv: 'Porträtt'
            }
          }
        ]
      },
      {
        name: 'logo',
        type: 'upload',
        label: {
          en: 'Company mark',
          sv: 'Företagsmärke'
        },
        description: {
          en: 'Shown beside the quote. Leave empty when the name is enough.',
          sv: 'Visas bredvid citatet. Lämna tomt när namnet räcker.'
        }
      },
      {
        name: 'enableLink',
        type: 'checkbox',
        label: {
          en: 'Link to the longer story',
          sv: 'Länka till hela berättelsen'
        }
      },
      {
        name: 'link',
        type: 'group',
        conditional: true,
        fields: [
          {
            name: 'type',
            type: 'radio'
          },
          {
            name: 'newTab',
            type: 'checkbox',
            label: {
              en: 'Open in new tab',
              sv: 'Öppna i ny flik'
            }
          },
          {
            name: 'reference',
            type: 'relationship',
            required: true,
            conditional: true,
            label: {
              en: 'Document to link to',
              sv: 'Dokument att länka till'
            }
          },
          {
            name: 'url',
            type: 'text',
            required: true,
            conditional: true,
            label: {
              en: 'Custom URL',
              sv: 'Anpassad URL'
            },
            description: {
              en: 'Add protocol (http:// or https://) if the link is external',
              sv: 'Lägg till protokoll (http:// eller https://) om länken är extern'
            }
          },
          {
            name: 'label',
            type: 'text',
            required: true,
            localized: true,
            label: {
              en: 'Label',
              sv: 'Etikett'
            }
          }
        ]
      },
      {
        name: 'band',
        type: 'select',
        label: {
          en: 'Background',
          sv: 'Bakgrund'
        },
        description: {
          en: 'Sets the block apart with a background across the page. Strong shows it in the site’s dark colours and Gradient in a deep run of its brand colour, both also in light mode.',
          sv: 'Lyfter fram blocket med en bakgrund över hela sidan. Kraftig visar det i webbplatsens mörka färger och Färgtoning i en djup toning av dess profilfärg, båda även i ljust läge.'
        }
      }
    ]
  },
  'theme-studio': {
    slug: 'theme-studio',
    label: {
      en: 'Theme studio',
      sv: 'Temastudio'
    },
    availableIn: ['pages'],
    fields: [
      {
        name: 'eyebrow',
        type: 'text',
        localized: true,
        label: {
          en: 'Eyebrow',
          sv: 'Överrubrik'
        },
        description: {
          en: 'Small uppercase label shown above the heading',
          sv: 'Liten versal etikett som visas ovanför rubriken'
        }
      },
      {
        name: 'heading',
        type: 'text',
        localized: true,
        label: {
          en: 'Heading',
          sv: 'Rubrik'
        }
      },
      {
        name: 'intro',
        type: 'textarea',
        localized: true,
        label: {
          en: 'Intro',
          sv: 'Ingress'
        },
        description: {
          en: 'Short paragraph below the heading. Wrap code in `backticks`, and leave an empty line to start a new paragraph.',
          sv: 'Kort stycke under rubriken. Omge kod med `backticks` och lämna en tom rad för att börja ett nytt stycke.'
        }
      },
      {
        name: 'startFrom',
        type: 'select',
        required: true,
        label: {
          en: 'Open with',
          sv: 'Öppna med'
        },
        description: {
          en: 'The platform theme the studio starts from. Its recipe is read from the committed theme, so the studio opens on the real thing.',
          sv: 'Plattformstemat studion utgår från. Receptet läses från det incheckade temat, så studion öppnar det riktiga.'
        }
      },
      {
        name: 'note',
        type: 'text',
        localized: true,
        label: {
          en: 'Note above the studio',
          sv: 'Notis ovanför studion'
        },
        description: {
          en: 'One line saying what this is. Leave the default unless it is wrong for the page.',
          sv: 'En rad som säger vad detta är. Behåll standardtexten om den inte är fel för sidan.'
        }
      },
      {
        name: 'band',
        type: 'select',
        label: {
          en: 'Background',
          sv: 'Bakgrund'
        },
        description: {
          en: 'Sets the block apart with a background across the page. Strong shows it in the site’s dark colours and Gradient in a deep run of its brand colour, both also in light mode.',
          sv: 'Lyfter fram blocket med en bakgrund över hela sidan. Kraftig visar det i webbplatsens mörka färger och Färgtoning i en djup toning av dess profilfärg, båda även i ljust läge.'
        }
      }
    ]
  },
  tours: {
    slug: 'tours',
    label: {
      en: 'Tour Listing',
      sv: 'Reslista'
    },
    availableIn: ['pages'],
    fields: [
      {
        name: 'title',
        type: 'text',
        required: true,
        localized: true,
        label: {
          en: 'Title',
          sv: 'Titel'
        }
      },
      {
        name: 'description',
        type: 'textarea',
        localized: true,
        label: {
          en: 'Description',
          sv: 'Beskrivning'
        }
      },
      {
        name: 'limit',
        type: 'number',
        required: true,
        label: {
          en: 'Max tours',
          sv: 'Max resor'
        },
        description: {
          en: 'Maximum number of tours to display',
          sv: 'Maximalt antal resor att visa'
        }
      },
      {
        name: 'band',
        type: 'select',
        label: {
          en: 'Background',
          sv: 'Bakgrund'
        },
        description: {
          en: 'Sets the block apart with a background across the page. Strong shows it in the site’s dark colours and Gradient in a deep run of its brand colour, both also in light mode.',
          sv: 'Lyfter fram blocket med en bakgrund över hela sidan. Kraftig visar det i webbplatsens mörka färger och Färgtoning i en djup toning av dess profilfärg, båda även i ljust läge.'
        }
      }
    ]
  }
};
