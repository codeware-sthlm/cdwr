/**
 * Drawings for the salon showcase, in the theme's own colours.
 *
 * Stand-ins for photographs: the bundled stock images are vineyards and
 * villages, and new photos are a licence or a paid generation away. Every
 * colour is a theme variable with a warm fallback, so a drawing follows the
 * theme and the scheme like the rest of the page.
 */

/** The salon's mark: a pair of open scissors */
export const salonIconSvg =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" fill="none">' +
  '<g stroke="var(--primary, #c2410c)" stroke-width="3.5" stroke-linecap="round">' +
  '<circle cx="14" cy="36" r="6"/>' +
  '<circle cx="34" cy="36" r="6"/>' +
  '<path d="M18.5 31.5L37 6M29.5 31.5L11 6"/>' +
  '</g>' +
  '<circle cx="24" cy="19.5" r="2" fill="var(--primary, #c2410c)"/>' +
  '</svg>';

/** The home page hero: scissors and a comb over a warm sun */
export const salonHeroIllustration =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300" fill="none" role="img" aria-label="A pair of scissors and a comb in front of a warm sun">' +
  '<circle cx="230" cy="150" r="120" fill="var(--brand-100, #ffedd5)"/>' +
  '<circle cx="230" cy="150" r="84" fill="var(--brand-200, #fed7aa)"/>' +
  '<g transform="rotate(-18 120 160)">' +
  '<rect x="60" y="140" width="150" height="26" rx="8" fill="var(--foreground, #292524)" opacity="0.85"/>' +
  '<path d="M72 166v34M86 166v34M100 166v34M114 166v34M128 166v34M142 166v34M156 166v34M170 166v34M184 166v34M198 166v34" stroke="var(--foreground, #292524)" stroke-width="5" stroke-linecap="round" opacity="0.85"/>' +
  '</g>' +
  '<g stroke="var(--brand-600, #ea580c)" stroke-width="10" stroke-linecap="round">' +
  '<circle cx="230" cy="232" r="24"/>' +
  '<circle cx="306" cy="232" r="24"/>' +
  '<path d="M246 214L322 56M290 214L214 56"/>' +
  '</g>' +
  '<circle cx="268" cy="135" r="7" fill="var(--brand-600, #ea580c)"/>' +
  '</svg>';
