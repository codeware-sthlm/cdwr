import {
  TOUR_IMPORT_EXAMPLE,
  tourImportInstruction
} from './tour-import-instruction';
import { parseTourImport } from './tour-import.schema';

const locales = ['sv', 'en'] as const;

describe('TOUR_IMPORT_EXAMPLE', () => {
  it.each(locales)('parses as an import in %s', (locale) => {
    const result = parseTourImport(JSON.stringify(TOUR_IMPORT_EXAMPLE[locale]));

    expect(result).toEqual({ ok: true, data: TOUR_IMPORT_EXAMPLE[locale] });
  });

  it.each(locales)('names only places its days visit in %s', (locale) => {
    const { places, tour } = TOUR_IMPORT_EXAMPLE[locale];
    const listed = places.map(({ name }) => name);

    for (const day of tour.itinerary) {
      for (const name of day.places) {
        expect(listed).toContain(name);
      }
    }
  });
});

describe('tourImportInstruction', () => {
  const placeNames = ['Hotel Zum Ritter, Fulda', 'Schloss Johannisberg'];
  const placeKinds = ['hotel', 'activity', 'restaurant'];

  it.each(locales)('lists existing places and kinds in %s', (locale) => {
    const text = tourImportInstruction({ locale, placeNames, placeKinds });

    for (const value of [...placeNames, ...placeKinds]) {
      expect(text).toContain(value);
    }
  });

  it.each(locales)('embeds the example in %s', (locale) => {
    const text = tourImportInstruction({ locale, placeNames, placeKinds });

    expect(text).toContain(
      JSON.stringify(TOUR_IMPORT_EXAMPLE[locale], null, 2)
    );
  });

  it('writes Swedish and English apart', () => {
    const sv = tourImportInstruction({ locale: 'sv', placeNames, placeKinds });
    const en = tourImportInstruction({ locale: 'en', placeNames, placeKinds });

    expect(sv).toContain('Befintliga platser');
    expect(en).toContain('Existing places');
    expect(sv).not.toContain('Existing places');
  });

  it('says none yet when there are no places', () => {
    const base = { placeNames: [], placeKinds };

    expect(tourImportInstruction({ locale: 'sv', ...base })).toContain(
      'Inga ännu.'
    );
    expect(tourImportInstruction({ locale: 'en', ...base })).toContain(
      'None yet.'
    );
  });
});
