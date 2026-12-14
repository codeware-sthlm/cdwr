import { type TourImport, quoteAll } from './tour-import.schema';

export type TourImportLocale = 'sv' | 'en';

export type TourImportInstructionOptions = {
  locale: TourImportLocale;
  /** Places already in the workspace, which the tour may reuse by name */
  placeNames: Array<string>;
  /** The kinds a place may have */
  placeKinds: Array<string>;
};

/** A short, complete import per locale, shown to Claude as the format */
export const TOUR_IMPORT_EXAMPLE = {
  sv: {
    places: [
      {
        name: 'Hotel Am Torturm, Volkach',
        kind: 'hotel',
        note: 'Övernattning, två nätter'
      },
      {
        name: 'Weingut Max Müller, Volkach',
        kind: 'activity',
        note: 'Provning'
      }
    ],
    tour: {
      title: 'Vinresa till Franken',
      slug: 'vinresa-franken-2027',
      summary: 'Tre dagar med buss bland vinbönder i Franken.',
      destination: 'Franken, Tyskland',
      duration: '3 dagar',
      intent: 'interest',
      departureDate: '2027-05-23',
      price: 9900,
      currency: 'SEK',
      heroImage: 'Vinodlingar i Franken en solig dag',
      included: ['Bussresa', 'Två övernattningar med frukost'],
      notIncluded: ['Avbeställningsskydd'],
      itinerary: [
        {
          title: 'Avresa till Volkach',
          description:
            'Vi åker på morgonen.\nPå kvällen checkar vi in på hotellet.',
          places: ['Hotel Am Torturm, Volkach']
        },
        {
          title: 'Provning i Volkach',
          description: 'Förmiddagen är fri.\nPå eftermiddagen provar vi viner.',
          places: ['Weingut Max Müller, Volkach']
        }
      ],
      content: '## Bra att veta\n\n- **Enkelrumstillägg:** 1 200 kr.',
      meta: {
        title: 'Vinresa till Franken 2027',
        description: 'Tre dagar med buss och vinprovningar i Franken.'
      }
    }
  },
  en: {
    places: [
      {
        name: 'Hotel Am Torturm, Volkach',
        kind: 'hotel',
        note: 'Two nights'
      },
      {
        name: 'Weingut Max Müller, Volkach',
        kind: 'activity',
        note: 'Tasting'
      }
    ],
    tour: {
      title: 'Wine tour to Franconia',
      slug: 'wine-tour-franconia-2027',
      summary: 'Three days by coach among the winemakers of Franconia.',
      destination: 'Franconia, Germany',
      duration: '3 days',
      intent: 'interest',
      departureDate: '2027-05-23',
      price: 9900,
      currency: 'SEK',
      heroImage: 'Vineyards in Franconia on a sunny day',
      included: ['Coach travel', 'Two nights with breakfast'],
      notIncluded: ['Travel guarantee'],
      itinerary: [
        {
          title: 'Departure to Volkach',
          description:
            'We leave in the morning.\nIn the evening we check in at the hotel.',
          places: ['Hotel Am Torturm, Volkach']
        },
        {
          title: 'Tasting in Volkach',
          description: 'The morning is free.\nIn the afternoon we taste wines.',
          places: ['Weingut Max Müller, Volkach']
        }
      ],
      content: '## Good to know\n\n- **Single room supplement:** SEK 1,200.',
      meta: {
        title: 'Wine tour to Franconia 2027',
        description: 'Three days by coach with wine tastings in Franconia.'
      }
    }
  }
} as const satisfies Record<TourImportLocale, TourImport>;

/** What the prompt tells Claude about each field. `required` is mirrored by the schema. */
const FIELDS = {
  sv: {
    places: [
      '`name` (text, obligatorisk): platsens namn, till exempel "Hotel Zum Ritter, Fulda".',
      '`kind` (text, obligatorisk): en av de tillåtna sorterna nedan.',
      '`note` (text, valfri): en kort anteckning om platsen.',
      '`url` (text, valfri): webbadress.'
    ],
    tour: [
      '`title` (text, obligatorisk): resans namn.',
      '`slug` (text, valfri): resans webbadress, med små bokstäver och bindestreck, till exempel "vinresa-tyskland-2027".',
      '`summary` (text, obligatorisk): en kort lockande text, två eller tre meningar.',
      '`destination` (text, obligatorisk): var resan går, till exempel "Franken, Tyskland".',
      '`duration` (text, valfri): hur lång resan är, till exempel "6 dagar".',
      '`intent` (text, valfri): "booking" eller "interest".',
      '`departureDate` (text, valfri): avresedag som ÅÅÅÅ-MM-DD.',
      '`bookingDeadline` (text, valfri): sista anmälningsdag som ÅÅÅÅ-MM-DD, aldrig efter avresedagen.',
      '`departureNote` (text, valfri): fritext om tidpunkten när datumet inte är fastställt, till exempel "Hösten 2027".',
      '`price` (tal, obligatorisk): pris per person.',
      '`currency` (text, obligatorisk): "EUR", "SEK", "USD" eller "GBP".',
      '`heroImage` (text, valfri): en kort anteckning om vilken bild som ska användas.',
      '`included` (lista med text, valfri): vad priset omfattar, en sak per rad.',
      '`notIncluded` (lista med text, valfri): vad resenären betalar själv, en sak per rad.',
      '`itinerary` (lista, valfri): en post per dag med `title` (obligatorisk), `description` (valfri) och `places` (valfri lista med platsnamn).',
      '`content` (text, valfri): övrig text i Markdown.',
      '`meta` (objekt, valfri): `title` och `description` (båda valfria) för sökmotorer.'
    ]
  },
  en: {
    places: [
      '`name` (text, required): the name of the place, for example "Hotel Zum Ritter, Fulda".',
      '`kind` (text, required): one of the allowed kinds below.',
      '`note` (text, optional): a short note about the place.',
      '`url` (text, optional): a web address.'
    ],
    tour: [
      '`title` (text, required): the name of the tour.',
      '`slug` (text, optional): the tour\'s web address, lowercase with dashes, for example "wine-tour-germany-2027".',
      '`summary` (text, required): a short, inviting text of two or three sentences.',
      '`destination` (text, required): where the tour goes, for example "Franconia, Germany".',
      '`duration` (text, optional): how long the tour lasts, for example "6 days".',
      '`intent` (text, optional): "booking" or "interest".',
      '`departureDate` (text, optional): the departure day as YYYY-MM-DD.',
      '`bookingDeadline` (text, optional): the last day to sign up as YYYY-MM-DD, never after the departure day.',
      '`departureNote` (text, optional): free text about the timing while the date is unconfirmed, for example "Autumn 2027".',
      '`price` (number, required): the price per person.',
      '`currency` (text, required): "EUR", "SEK", "USD" or "GBP".',
      '`heroImage` (text, optional): a short note describing the picture to use.',
      '`included` (list of text, optional): what the price covers, one item per entry.',
      '`notIncluded` (list of text, optional): what travellers pay for themselves, one item per entry.',
      '`itinerary` (list, optional): one entry per day with `title` (required), `description` (optional) and `places` (optional list of place names).',
      '`content` (text, optional): any other text, as Markdown.',
      '`meta` (object, optional): `title` and `description` (both optional) for search engines.'
    ]
  }
} as const satisfies Record<
  TourImportLocale,
  { places: ReadonlyArray<string>; tour: ReadonlyArray<string> }
>;

const bullets = (lines: ReadonlyArray<string>): string =>
  lines.map((line) => `- ${line}`).join('\n');

const swedish = ({ placeNames, placeKinds }: TourImportInstructionOptions) =>
  `Jag vill lägga in en resa på vår webbplats. Nedan följer ett resprogram som text eller PDF. Gör om programmet till ett enda JSON-objekt som kan importeras. Svara med bara JSON, i ett enda kodblock, utan någon annan text.

## Format

Objektet har två delar: \`places\` (valfri lista med platser) och \`tour\` (obligatorisk, resan). Använd inga andra nycklar än de som står här.

Varje plats i \`places\` har:
${bullets(FIELDS.sv.places)}

Resan i \`tour\` har:
${bullets(FIELDS.sv.tour)}

## Regler

- Hitta inte på uppgifter som inte står i programmet. Utelämna ett valfritt fält när programmet inte säger något om det.
- Rätta uppenbara stavfel i namn.
- Den löpande texten i \`content\` skrivs i Markdown. Praktisk information, till exempel extra avgifter, tillägg och resegaranti, hör hemma där under en rubrik.
- \`description\` för en dag är vanlig text, utan Markdown. Använd \\n för radbrytning.
- Varje dag anger de platser som besöks i \`places\`, med exakt det namn platsen har.
- Varje plats som en dag nämner ska finnas i \`places\`, utom de som redan finns i listan över befintliga platser nedan.
- \`kind\` för en plats är en av: ${quoteAll(placeKinds)}.
- Datum skrivs som ÅÅÅÅ-MM-DD. Om programmet saknar årtal, härled året ur programmet.
- \`price\` är ett tal utan valuta, mellanslag eller tusentalsavgränsare, till exempel 19900.
- \`currency\` är en av "EUR", "SEK", "USD" och "GBP".
- \`intent\` är "booking" när avresan är bekräftad och resan ska kunna bokas, annars "interest". Är du osäker, välj "interest".
- \`heroImage\` är en kort anteckning om vilken bild som ska användas, inte ett filnamn eller webbadress.
- \`meta.title\` får vara högst 60 tecken och \`meta.description\` högst 160 tecken.
- \`slug\` skrivs med små bokstäver och bindestreck.

## Befintliga platser

Dessa platser finns redan. Använd exakt samma namn om resan besöker dem, och lägg dem inte i \`places\` igen.

${placeNames.length ? bullets(placeNames) : 'Inga ännu.'}

## Exempel

\`\`\`json
${JSON.stringify(TOUR_IMPORT_EXAMPLE.sv, null, 2)}
\`\`\`

Programmet följer här:
`;

const english = ({ placeNames, placeKinds }: TourImportInstructionOptions) =>
  `I want to add a tour to our website. A tour programme follows below, as text or a PDF. Turn the programme into a single JSON object that can be imported. Answer with only the JSON, in one code block, and no other text.

## Format

The object has two parts: \`places\` (an optional list of places) and \`tour\` (required, the tour). Use no keys other than the ones listed here.

Each place in \`places\` has:
${bullets(FIELDS.en.places)}

The tour in \`tour\` has:
${bullets(FIELDS.en.tour)}

## Rules

- Do not invent facts that are not in the programme. Leave an optional field out when the programme says nothing about it.
- Fix obvious typos in names.
- Free text in \`content\` is Markdown. Practical information, such as extra fees, supplements and the travel guarantee, belongs there under a heading.
- A day's \`description\` is plain text, without Markdown. Use \\n for line breaks.
- Each day lists the places it visits in \`places\`, using each place's exact name.
- Every place a day names must be in \`places\`, except the ones already in the list of existing places below.
- A place's \`kind\` is one of: ${quoteAll(placeKinds)}.
- Dates are written as YYYY-MM-DD. If the programme gives no year, derive the year from the programme.
- \`price\` is a number without currency, spaces or thousands separators, for example 19900.
- \`currency\` is one of "EUR", "SEK", "USD" and "GBP".
- \`intent\` is "booking" when the departure is confirmed and booking is wanted, otherwise "interest". When unsure, use "interest".
- \`heroImage\` is a short note describing the picture to use, not a file name or a web address.
- \`meta.title\` is at most 60 characters and \`meta.description\` at most 160 characters.
- \`slug\` is lowercase with dashes.

## Existing places

These places already exist. Use exactly the same name when the tour visits them, and do not list them in \`places\` again.

${placeNames.length ? bullets(placeNames) : 'None yet.'}

## Example

\`\`\`json
${JSON.stringify(TOUR_IMPORT_EXAMPLE.en, null, 2)}
\`\`\`

The programme follows here:
`;

/**
 * The prompt an editor pastes into claude.ai, followed by the programme as
 * text or a PDF. Claude answers with the JSON `parseTourImport` reads.
 */
export const tourImportInstruction = (
  options: TourImportInstructionOptions
): string => (options.locale === 'sv' ? swedish(options) : english(options));
