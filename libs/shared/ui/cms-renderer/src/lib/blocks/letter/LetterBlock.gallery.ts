import type { LetterBlock as LetterBlockProps } from '@codeware/shared/util/payload-types';

import type { BlockGalleryDoc } from '../gallery-doc';

/**
 * A minimal Lexical document with one paragraph per string.
 *
 * Written out rather than imported from the rich text story: that one builds a
 * long editorial sample for reviewing typography, and a letter wants a few
 * short paragraphs.
 */
const paragraphs = (...texts: Array<string>) =>
  ({
    root: {
      type: 'root',
      version: 1,
      direction: 'ltr' as const,
      format: '' as const,
      indent: 0,
      children: texts.map((text) => ({
        type: 'paragraph',
        version: 1,
        direction: 'ltr' as const,
        format: '' as const,
        indent: 0,
        children: [{ type: 'text', version: 1, text }]
      }))
    }
    // The editor state is typed by the configured Lexical features, which a
    // fixture cannot satisfy without importing the editor itself
  }) as unknown as NonNullable<LetterBlockProps['text']>;

export const letterGallery: BlockGalleryDoc<LetterBlockProps> = {
  summary: {
    en: 'A personal note from a person to the site’s visitors.',
    sv: 'Ett personligt brev till webbplatsens besökare.'
  },
  whenToUse: {
    en: 'For a welcome, an announcement or a thank you that should sound like a person rather than a brand. It reads as one narrow column, with an optional signature below: a closing greeting, a name, a role, a portrait and a handwritten signature.',
    sv: 'För en välkomsthälsning, ett meddelande eller ett tack som ska låta som en person och inte som ett varumärke. Det visas som en smal spalt med en valfri underskrift under: en avslutande hälsning, ett namn, en roll, ett porträtt och en handskriven namnteckning.'
  },
  example: {
    blockType: 'letter',
    heading: 'Ny hemsida – nya resor och upplevelser',
    text: paragraphs(
      'Nu är den äntligen här! Efter många månaders arbete har vi en ny hemsida, och jag vill gärna visa dig runt.',
      'Här hittar du alla våra kommande resor på ett ställe, med datum, program och priser. Du ser direkt vilka resor som har lediga platser.',
      'Vi har också skrivit mer om våra vinprovningar. Där berättar vi vad du kan förvänta dig och vilka producenter vi besöker.',
      'Allt är gjort för att det ska bli enklare att hitta rätt resa och att boka den. Har du frågor är det bara att höra av dig.',
      'Under året lägger vi till fler resmål och berättar mer om människorna vi möter längs vägen.',
      'Tack för att du har följt med oss hittills. Jag ser fram emot att dela nästa glas med dig.'
    ),
    signature: {
      greeting: 'Varmt välkommen!',
      name: 'Anna Lindqvist',
      role: 'Vinresor & vinprovningar'
    }
  }
};
