/**
 * Whether the boot seed in Payload's `onInit` is running.
 *
 * Kept on `globalThis` under a registered symbol: the config and the health
 * route may land in separate bundles, each with its own copy of this module,
 * and a module-level flag would then read false in the route while the seed
 * runs. Payload caches its own instance on `global` for the same reason.
 *
 * A count, not a flag, so two overlapping inits never clear each other.
 */
const KEY = Symbol.for('cdwr.cms.bootPhase.seed');

type Holder = { [KEY]?: number };

const holder = globalThis as Holder;

/** The boot seed has started */
export const startSeed = () => {
  holder[KEY] = (holder[KEY] ?? 0) + 1;
};

/** The boot seed has finished, or failed */
export const endSeed = () => {
  holder[KEY] = Math.max(0, (holder[KEY] ?? 0) - 1);
};

/** Whether a boot seed is running right now */
export const seedRunning = (): boolean => (holder[KEY] ?? 0) > 0;

/** Lets a spec start from a process with no seed running */
export const resetSeedPhase = () => {
  holder[KEY] = 0;
};
