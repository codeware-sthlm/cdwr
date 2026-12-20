import type { LetterBlock as LetterBlockProps } from '@codeware/shared/util/payload-types';

import { ImageBlock } from '../image/ImageBlock';
import { RichText } from '../RichText';

/**
 * Letter block — a personal note from a person to the site's visitors.
 *
 * One column at a reading width, centred in the band. The signature draws only
 * the parts that are filled in, and nothing at all when none is.
 */
export const LetterBlock: React.FC<LetterBlockProps> = ({
  heading,
  text,
  signature
}) => {
  const greeting = signature?.greeting?.trim();
  const name = signature?.name?.trim();
  const role = signature?.role?.trim();
  // An id alone is an unpopulated relation, which ImageBlock renders as nothing
  const portrait =
    signature?.portrait && typeof signature.portrait === 'object'
      ? signature.portrait
      : null;
  const handwriting =
    signature?.signatureImage && typeof signature.signatureImage === 'object'
      ? signature.signatureImage
      : null;
  const hasSignature = Boolean(
    greeting || name || role || portrait || handwriting
  );
  const hasDetails = Boolean(greeting || name || role || handwriting);

  return (
    <section className="mx-auto w-full max-w-prose">
      {heading && (
        <h2 className="mb-6 text-3xl font-semibold tracking-tight text-core-headline md:text-4xl">
          {heading}
        </h2>
      )}

      {/* The column sets the measure, so prose gives up its own cap */}
      {text && <RichText data={text} className="max-w-none" />}

      {hasSignature && (
        <div
          data-slot="letter-signature"
          className="mt-10 flex items-center gap-5"
        >
          {portrait && (
            // Filled and cropped, so a portrait that is not square still
            // covers the circle instead of spilling past it or leaving a gap
            <div className="size-16 shrink-0 overflow-hidden rounded-full [&_img]:size-full [&_img]:rounded-full [&_img]:object-cover">
              <ImageBlock media={portrait} hideCaption />
            </div>
          )}
          {hasDetails && (
            <div className="flex min-w-0 flex-col gap-1">
              {greeting && (
                <p className="text-base font-medium text-foreground">
                  {greeting}
                </p>
              )}
              {handwriting && (
                <div className="max-w-40">
                  <ImageBlock media={handwriting} hideCaption />
                </div>
              )}
              {name && (
                <p className="text-base font-semibold text-foreground">
                  {name}
                </p>
              )}
              {role && <p className="text-sm text-muted-foreground">{role}</p>}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
