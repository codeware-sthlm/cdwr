/**
 * The media files that ship beside the definitions.
 *
 * Names only. The resolver that turns one into a path lives behind the
 * server-only entry point, because it needs `node:` builtins while this module
 * is reachable from the main barrel — and so from a browser bundle.
 */
export const BUNDLED_MEDIA = [
  'astronomer-avatar.png',
  'crater-field.png',
  'data-1.json',
  'data-2.json',
  'document-1.pdf',
  'document-2.pdf',
  'earthrise.png',
  'ks-vininfo-autumn-vines.jpg',
  'ks-vininfo-chocolate-dessert.jpg',
  'ks-vininfo-green-dessert.jpg',
  'ks-vininfo-pork.jpg',
  'ks-vininfo-portrait.jpg',
  'ks-vininfo-river-village.jpg',
  'ks-vininfo-tartelette.jpg',
  'ks-vininfo-terraces.jpg',
  'ks-vininfo-village-street.jpg',
  'moon-landscape.png',
  'moon-phases.png',
  'observing-night.png',
  'assoc-about-lighting.jpg',
  'assoc-about-playground.jpg',
  'assoc-about-roads.jpg',
  'assoc-about-water.jpg',
  'assoc-doc-arbetsmote.pdf',
  'assoc-doc-arshjul.pdf',
  'assoc-doc-budget-arsavgift.pdf',
  'assoc-doc-kallelse-arsstamma.pdf',
  'assoc-doc-kassarapport.pdf',
  'assoc-doc-kontaktlista.pdf',
  'assoc-doc-nya-agare.pdf',
  'assoc-doc-ordningsregler.pdf',
  'assoc-doc-stadgar.pdf',
  'assoc-doc-underhallsplan.pdf',
  'assoc-doc-verksamhetsberattelse.pdf',
  'assoc-home-hero-gravelroad.jpg',
  'assoc-notice-bins.jpg',
  'assoc-notice-guestparking.jpg',
  'assoc-notice-pathlights.jpg',
  'assoc-notice-playground.jpg',
  'assoc-notice-snowplough.jpg',
  'assoc-notice-watervalve.jpg',
  'salon-about-basins.jpg',
  'salon-about-benchtop.jpg',
  'salon-about-lights.jpg',
  'salon-about-window-street.jpg',
  'salon-home-hero-studio.jpg',
  'salon-news-colour-range.jpg',
  'salon-news-giftcard.jpg',
  'salon-news-nora-back.jpg',
  'salon-news-thursdays.jpg',
  'salon-service-barber.jpg',
  'salon-service-colour.jpg',
  'salon-service-cuts.jpg',
  'text-1.txt',
  'text-2.txt',
  'word-1.docx',
  'word-2.docx'
] as const;

export type BundledMediaFile = (typeof BUNDLED_MEDIA)[number];

/**
 * The platform's shared stock photo library, which ships beside the
 * definitions the same way a site's own media does.
 */
export const BUNDLED_STOCK_MEDIA = [
  'stock-hut-1.jpg',
  'stock-hut-2.jpg',
  'stock-rivervalley-1.jpg',
  'stock-rivervalley-2.jpg',
  'stock-rollinghills-2.jpg',
  'stock-terraces-1.jpg',
  'stock-terraces-2.jpg',
  'stock-terraces-3.jpg',
  'stock-village-1.jpg',
  'stock-village-2.jpg',
  'stock-village-3.jpg',
  'stock-vinerows-1.jpg',
  'stock-vinerows-2.jpg',
  'stock-tours-home-hero-skerry-dusk.jpg',
  'stock-tours-trailweek-ridge.jpg',
  'stock-tours-kayakweekend-skerries.jpg',
  'stock-tours-jamtland-fellhut.jpg',
  'stock-tours-bohuslan-granite.jpg',
  'stock-tours-paddleandtrail-fjord.jpg',
  'stock-tours-expedition-opensea.jpg',
  'stock-tours-about-group-trail.jpg',
  'stock-tours-about-hut-stove.jpg',
  'stock-tours-about-kayak-deck.jpg',
  'stock-tours-about-boots-jetty.jpg',
  'stock-tours-news-newloop.jpg',
  'stock-tours-news-packing.jpg',
  'stock-tours-news-firstpaddle.jpg',
  'stock-blog-home-hero-ridgepath.jpg',
  'stock-blog-post-frost.jpg',
  'stock-blog-post-nomap.jpg',
  'stock-blog-post-lakeshore.jpg',
  'stock-blog-post-boots.jpg',
  'stock-blog-post-drovers.jpg',
  'stock-blog-post-pack.jpg',
  'stock-blog-post-firstnight.jpg',
  'stock-blog-post-waterproofs.jpg',
  'stock-blog-post-forestroad.jpg',
  'stock-blog-post-notebook.jpg',
  'stock-blog-post-coastalpath.jpg',
  'stock-blog-post-beginagain.jpg'
] as const;

export type BundledStockMediaFile = (typeof BUNDLED_STOCK_MEDIA)[number];

export const isBundledMediaFile = (name: string): name is BundledMediaFile =>
  (BUNDLED_MEDIA as ReadonlyArray<string>).includes(name);

export const isBundledStockMediaFile = (
  name: string
): name is BundledStockMediaFile =>
  (BUNDLED_STOCK_MEDIA as ReadonlyArray<string>).includes(name);

/**
 * A file name without its extension, which is what the media lookup matches
 * on, so two names must not contain one another once it is gone.
 */
export const withoutExtension = (filename: string): string =>
  filename.replace(/\.[^/.]+$/, '');
