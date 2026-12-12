import { randomInt } from 'node:crypto';

import type { Payload } from 'payload';

/**
 * Marks a write as the platform's own work on a showcase's demo login. The
 * users collection refuses anyone else a change to that login's email,
 * password, second factor, name or description.
 */
export const SHOWCASE_DEMO_CONTEXT = { seedAction: true, showcaseDemo: true };

/**
 * Plain ASCII, so any keyboard can type them. 256 words, four of them and two
 * digits: about 39 bits, enough for a password that lives a day and guards a
 * demo.
 */
// prettier-ignore
export const DEMO_WORDS = [
  'acorn', 'amber', 'anchor', 'apple', 'arrow', 'aspen', 'attic', 'autumn',
  'badge', 'baker', 'bamboo', 'banjo', 'barley', 'basket', 'beach', 'beacon',
  'bear', 'beetle', 'bell', 'berry', 'birch', 'bison', 'blanket', 'bloom',
  'boat', 'bonnet', 'boulder', 'bramble', 'branch', 'bread', 'breeze', 'brick',
  'bridge', 'brook', 'bucket', 'butter', 'cabin', 'cactus', 'camel', 'candle',
  'canoe', 'canyon', 'carrot', 'castle', 'cedar', 'cellar', 'chalk', 'cherry',
  'chess', 'cider', 'clay', 'cliff', 'clock', 'cloud', 'clover', 'cobalt',
  'cocoa', 'comet', 'copper', 'coral', 'cotton', 'cradle', 'crane', 'creek',
  'cricket', 'crow', 'crystal', 'cup', 'daisy', 'delta', 'desk', 'dew',
  'dolphin', 'door', 'dove', 'dragon', 'drum', 'dune', 'eagle', 'easel',
  'echo', 'elbow', 'elm', 'ember', 'falcon', 'feather', 'fern', 'ferry',
  'fiddle', 'field', 'fig', 'finch', 'fjord', 'flame', 'flute', 'fog',
  'forest', 'fox', 'frost', 'garden', 'garnet', 'ginger', 'glacier', 'globe',
  'goat', 'granite', 'grape', 'gravel', 'gull', 'hammer', 'harbor', 'hare',
  'harp', 'hazel', 'heath', 'hedge', 'heron', 'hill', 'honey', 'horizon',
  'island', 'ivory', 'ivy', 'jacket', 'jade', 'jam', 'jar', 'jasmine',
  'kayak', 'kettle', 'kite', 'koala', 'ladder', 'lake', 'lantern', 'larch',
  'lark', 'lava', 'lemon', 'lichen', 'lilac', 'lily', 'linen', 'lion',
  'lobster', 'lodge', 'lotus', 'lynx', 'maple', 'marble', 'meadow', 'melon',
  'mill', 'mint', 'mitten', 'moose', 'moss', 'moth', 'mountain', 'mug',
  'nectar', 'needle', 'nest', 'nutmeg', 'oak', 'oar', 'oasis', 'ocean',
  'olive', 'onion', 'orange', 'orchid', 'otter', 'owl', 'paddle', 'panda',
  'paper', 'parrot', 'peach', 'pear', 'pebble', 'pepper', 'piano', 'pier',
  'pine', 'planet', 'plum', 'pond', 'poppy', 'puffin', 'quail', 'quartz',
  'quill', 'rabbit', 'raft', 'rain', 'raven', 'reed', 'ridge', 'river',
  'robin', 'rocket', 'rose', 'rowan', 'saddle', 'saffron', 'sail', 'salmon',
  'sand', 'scarf', 'seal', 'shell', 'shore', 'silver', 'sled', 'slope',
  'snow', 'sparrow', 'spruce', 'squash', 'star', 'stone', 'storm', 'stream',
  'summit', 'swan', 'table', 'thistle', 'thunder', 'tiger', 'timber', 'toast',
  'tomato', 'torch', 'tower', 'trail', 'tulip', 'tundra', 'turnip', 'valley',
  'velvet', 'violet', 'walnut', 'walrus', 'wave', 'whale', 'wheat', 'willow',
  'window', 'winter', 'wolf', 'wool', 'yarn', 'yew', 'zebra', 'zinc'
] as const;

/** Four words and two digits, `otter-lantern-fjord-maple-42` */
export const generateDemoPassword = (
  pick: (max: number) => number = randomInt
): string => {
  const words = Array.from(
    { length: 4 },
    () => DEMO_WORDS[pick(DEMO_WORDS.length)]
  );
  const digits = String(pick(100)).padStart(2, '0');
  return [...words, digits].join('-');
};

type DemoUser = {
  /** The showcase tenant the login belongs to */
  tenantId: number;
  email: string;
  name: string;
};

/**
 * Make the showcase's demo login exist exactly as the registry says: a
 * verified editor of its own workspace and nothing else. An existing user
 * keeps its id and password; its role and memberships are put back.
 *
 * @returns The user's id
 */
export async function ensureDemoUser(
  payload: Payload,
  { tenantId, email, name }: DemoUser
): Promise<number> {
  const data = {
    name,
    // Visitors can't write one; a stored one is cleared all the same
    description: null,
    role: 'user' as const,
    tenants: [{ tenant: tenantId, role: 'user' as const }],
    _verified: true
  };

  const { docs } = await payload.find({
    collection: 'users',
    where: { email: { equals: email } },
    depth: 0,
    limit: 1,
    overrideAccess: true
  });
  const existing = docs[0];

  if (existing) {
    await payload.update({
      collection: 'users',
      id: existing.id,
      data,
      depth: 0,
      overrideAccess: true,
      context: SHOWCASE_DEMO_CONTEXT
    });
    return existing.id;
  }

  // The rotation that follows sets the password the banner shows
  const created = await payload.create({
    collection: 'users',
    data: { ...data, email, password: generateDemoPassword() },
    depth: 0,
    overrideAccess: true,
    context: SHOWCASE_DEMO_CONTEXT
  });
  return created.id;
}

/**
 * Give the demo login a new password and show it on the site, in one
 * transaction, so the banner never shows a password the login refuses.
 *
 * Setting the password without a user ends every session the old one opened
 * and forgets the trusted devices. The second factor is cleared and the
 * account unlocked, so whatever a visitor did to it ends with the day.
 */
export async function rotateDemoPassword(
  payload: Payload,
  {
    tenantId,
    userId,
    email
  }: { tenantId: number; userId: number; email: string },
  password: string = generateDemoPassword()
): Promise<void> {
  const transactionID = await payload.db.beginTransaction();

  // Without one, a failure between the writes would leave the login and the
  // banner on different passwords
  if (transactionID === null || transactionID === undefined) {
    throw new Error(
      'The database adapter started no transaction, so the demo password was not rotated.'
    );
  }

  const req = { transactionID };

  try {
    await payload.update({
      collection: 'users',
      id: userId,
      data: { password, totpSecret: null },
      depth: 0,
      overrideAccess: true,
      context: SHOWCASE_DEMO_CONTEXT,
      req
    });
    await payload.unlock({
      collection: 'users',
      // The generated type asks for a password; the unlock reads only the email
      data: { email } as { email: string; password: string },
      overrideAccess: true,
      req
    });
    await payload.update({
      collection: 'tenants',
      id: tenantId,
      data: { demoPassword: password },
      depth: 0,
      overrideAccess: true,
      req
    });
    await payload.db.commitTransaction(transactionID);
  } catch (error) {
    await payload.db.rollbackTransaction(transactionID);
    throw error;
  }
}

/** A showcase without a demo login shows no password */
export async function clearDemoPassword(
  payload: Payload,
  tenantId: number
): Promise<void> {
  await payload.update({
    collection: 'tenants',
    id: tenantId,
    data: { demoPassword: null },
    depth: 0,
    overrideAccess: true
  });
}
