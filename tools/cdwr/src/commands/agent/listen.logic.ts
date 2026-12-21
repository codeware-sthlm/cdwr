import { z } from 'zod';

export const DEBOUNCE_MS = 15_000;
export const MIN_GAP_MS = 60_000;
export const BEAT_MS = 30_000;
export const UNHEALTHY_MS = 120_000;

export const listenerStateShape = z.object({
  state: z.enum(['live', 'down']),
  since: z.string(),
  lastBeat: z.string(),
  lastEvent: z.string().nullable(),
  pid: z.number().int()
});
export type ListenerState = z.infer<typeof listenerStateShape>;

/**
 * The tables the listener watches and the changes on each. A desk_commands UPDATE is the
 * scheduler's own ack, which must not wake the loop again, and a row the desk-command function
 * stored already applied or refused (an abandon, a stale host) has nothing left to apply
 */
export const WATCHED: readonly {
  table: string;
  events: readonly ('INSERT' | 'UPDATE')[];
  filter?: string;
}[] = [
  { table: 'issue_events', events: ['INSERT', 'UPDATE'] },
  { table: 'github_events', events: ['INSERT', 'UPDATE'] },
  { table: 'desk_commands', events: ['INSERT'], filter: 'status=eq.pending' }
];

/** Channel statuses supabase-js reports */
export type ChannelStatus =
  'SUBSCRIBED' | 'CHANNEL_ERROR' | 'TIMED_OUT' | 'CLOSED';

export interface Timers {
  set: (fn: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
}

const globalTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>)
};

/** A chat thread's id, as `chat_threads.id`; the only argument the listener ever gives chat.sh */
export const THREAD_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Moves of one thread's row inside this window start chat.sh once */
export const CHAT_DEBOUNCE_MS = 2_000;
/** The sweep on subscribe looks at threads this recent; an older one is closed at its next post */
export const CHAT_SWEEP_MS = 7 * 24 * 60 * 60 * 1000;

export interface ChatDeps {
  /** Starts chat.sh for the thread, detached */
  start: (thread: string) => void;
  log: (line: string) => void;
  timers?: Timers;
}

export interface ChatDispatcher {
  /** A thread's row moved: a message, the agent's own rows included */
  thread: (id: unknown) => void;
  /** Cancels the pending starts */
  stop: () => void;
}

/**
 * Starts chat.sh per thread, outside the scheduler's tick. Fixed-window like the wake: the first
 * move starts a CHAT_DEBOUNCE_MS timer and later ones join it. chat.sh decides whether the thread
 * has anything to answer and turns a busy thread away, so a start too many costs one lock check.
 */
export const createChatDispatcher = (deps: ChatDeps): ChatDispatcher => {
  const timers = deps.timers ?? globalTimers;
  const pending = new Map<string, unknown>();
  let stopped = false;
  return {
    thread: (id) => {
      if (stopped) return;
      if (typeof id !== 'string' || !THREAD_ID.test(id)) {
        deps.log('chat: ignored a thread row without a thread id');
        return;
      }
      if (pending.has(id)) return;
      pending.set(
        id,
        timers.set(() => {
          pending.delete(id);
          if (!stopped) deps.start(id);
        }, CHAT_DEBOUNCE_MS)
      );
    },
    stop: () => {
      stopped = true;
      for (const handle of pending.values()) timers.clear(handle);
      pending.clear();
    }
  };
};

export interface ListenerDeps {
  pid: number;
  now: () => Date;
  /** Wakes the scheduler; returns false when the target is gone */
  wake: () => boolean;
  /** Persists a state snapshot */
  persist: (state: ListenerState) => void;
  log: (line: string) => void;
  /** Called when the listener should exit with 1 */
  fail: (reason: string) => void;
  timers?: Timers;
}

export interface Listener {
  /** A row changed in a watched table */
  event: () => void;
  /** The channel status changed */
  status: (status: ChannelStatus) => void;
  /** Writes the state with a fresh beat; call every BEAT_MS */
  beat: () => void;
  /** Writes `down` and cancels timers */
  stop: () => void;
  state: () => ListenerState;
}

export const createListener = (deps: ListenerDeps): Listener => {
  const timers = deps.timers ?? globalTimers;
  const iso = (): string => deps.now().toISOString();
  let current: ListenerState = {
    state: 'down',
    since: iso(),
    lastBeat: iso(),
    lastEvent: null,
    pid: deps.pid
  };
  let wakeTimer: unknown;
  let unhealthyTimer: unknown;
  let lastWake: number | undefined;
  let stopped = false;

  const save = (patch: Partial<ListenerState> = {}): void => {
    current = { ...current, ...patch, lastBeat: iso() };
    deps.persist(current);
  };

  const setState = (state: ListenerState['state']): void => {
    if (state === current.state) return;
    deps.log(`listener ${state}`);
    save({ state, since: iso() });
  };

  /**
   * Debounce is fixed-window: the first event starts a DEBOUNCE_MS timer and
   * events inside it join that wake instead of pushing it later, so a steady
   * stream cannot starve the scheduler. A wake due inside MIN_GAP_MS of the
   * last one is deferred to the gap's end, never dropped.
   */
  const schedule = (delayMs: number): void => {
    if (stopped || wakeTimer !== undefined) return;
    const gapLeft =
      lastWake === undefined
        ? 0
        : Math.max(0, lastWake + MIN_GAP_MS - deps.now().getTime());
    wakeTimer = timers.set(fire, Math.max(delayMs, gapLeft));
  };

  const fire = (): void => {
    wakeTimer = undefined;
    if (stopped) return;
    lastWake = deps.now().getTime();
    if (deps.wake()) {
      deps.log('wake sent');
    } else {
      deps.log('wake target is gone');
      current = { ...current, state: 'down', since: iso() };
      save();
      stopped = true;
      deps.fail('wake target is gone');
    }
  };

  return {
    state: () => current,
    event: () => {
      save({ lastEvent: iso() });
      schedule(DEBOUNCE_MS);
    },
    status: (status) => {
      if (stopped) return;
      if (status === 'SUBSCRIBED') {
        if (unhealthyTimer !== undefined) {
          timers.clear(unhealthyTimer);
          unhealthyTimer = undefined;
        }
        setState('live');
        // Catch-up for events missed while not subscribed
        schedule(0);
        return;
      }
      setState('down');
      unhealthyTimer ??= timers.set(() => {
        unhealthyTimer = undefined;
        if (stopped) return;
        deps.log(`channel not back within ${UNHEALTHY_MS / 1000}s`);
        stopped = true;
        deps.fail('channel unhealthy');
      }, UNHEALTHY_MS);
    },
    beat: () => {
      if (!stopped) save();
    },
    stop: () => {
      stopped = true;
      if (wakeTimer !== undefined) timers.clear(wakeTimer);
      if (unhealthyTimer !== undefined) timers.clear(unhealthyTimer);
      wakeTimer = unhealthyTimer = undefined;
      current = { ...current, state: 'down', since: iso() };
      save();
    }
  };
};
