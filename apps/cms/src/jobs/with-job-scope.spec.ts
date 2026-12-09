import * as Sentry from '@sentry/nextjs';
import type { TaskConfig } from 'payload';

import { inDetachedScope, withJobScope } from './with-job-scope';

// The nextjs entry cannot load under jest. Its scope APIs come from core, a
// transitive dependency, with the async-local-storage strategy the server
// registers at init (the default stack strategy does not fork scopes)
jest.mock('@sentry/nextjs', () => {
  const { AsyncLocalStorage } = require('node:async_hooks');
  const { createRequire } = require('node:module');
  const core = jest.requireActual(
    createRequire(require.resolve('@sentry/nextjs/package.json')).resolve(
      '@sentry/core'
    )
  );

  const storage = new AsyncLocalStorage();
  const scopes = () =>
    storage.getStore() ?? {
      scope: core.getDefaultCurrentScope(),
      isolationScope: core.getDefaultIsolationScope()
    };

  core.setAsyncContextStrategy({
    withScope: (callback: (s: unknown) => unknown) => {
      const scope = scopes().scope.clone();
      return storage.run(
        { scope, isolationScope: scopes().isolationScope },
        () => callback(scope)
      );
    },
    withSetScope: (scope: unknown, callback: (s: unknown) => unknown) =>
      storage.run(
        { scope, isolationScope: scopes().isolationScope.clone() },
        () => callback(scope)
      ),
    withIsolationScope: (callback: (s: unknown) => unknown) => {
      const isolationScope = scopes().isolationScope.clone();
      return storage.run(
        { scope: scopes().scope.clone(), isolationScope },
        () => callback(isolationScope)
      );
    },
    withSetIsolationScope: (
      isolationScope: unknown,
      callback: (s: unknown) => unknown
    ) =>
      storage.run({ scope: scopes().scope.clone(), isolationScope }, () =>
        callback(isolationScope)
      ),
    getCurrentScope: () => scopes().scope,
    getIsolationScope: () => scopes().isolationScope
  });

  return core;
});

const task = (handler: TaskConfig['handler']): TaskConfig => ({
  slug: 'nightly-job' as never,
  handler
});

const run = (config: TaskConfig, user?: object) =>
  (config.handler as (args: never) => unknown)({
    req: { user }
  } as never);

const currentTags = () => Sentry.getIsolationScope().getScopeData().tags;

describe('inDetachedScope', () => {
  it('drops what the outer isolation scope holds and sets the given tags', () => {
    Sentry.withIsolationScope((outer) => {
      outer.setTag('tenant', 'acme');
      outer.setUser({ id: '1' });

      const inside = inDetachedScope({ job: 'x' }, () => ({
        tags: currentTags(),
        user: Sentry.getIsolationScope().getScopeData().user
      }));

      expect(inside.tags).toEqual({ job: 'x' });
      expect(inside.user).toEqual({});
      expect(currentTags()).toEqual({ tenant: 'acme' });
    });
  });

  it('returns what fn returns', () => {
    expect(inDetachedScope({}, () => 42)).toBe(42);
  });

  it('starts a new trace', () => {
    const outer = Sentry.getCurrentScope().getPropagationContext().traceId;

    const inner = inDetachedScope(
      {},
      () => Sentry.getCurrentScope().getPropagationContext().traceId
    );

    expect(inner).not.toBe(outer);
  });
});

describe('withJobScope', () => {
  it('detaches a run without a user', async () => {
    const handler = jest.fn(() => ({ output: currentTags() }));

    const result = await Sentry.withIsolationScope((outer) => {
      outer.setTag('tenant', 'acme');
      return run(withJobScope(task(handler as never)));
    });

    expect(result).toEqual({ output: { job: 'nightly-job' } });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('keeps the request scope for a run with a user', async () => {
    const handler = jest.fn(() => ({ output: currentTags() }));

    const result = await Sentry.withIsolationScope((outer) => {
      outer.setTag('tenant', 'acme');
      return run(withJobScope(task(handler as never)), { id: 1 });
    });

    expect(result).toEqual({ output: { tenant: 'acme' } });
  });

  it('tags the job on a run with a user without leaking it outward', () => {
    let jobTag: unknown;

    Sentry.withIsolationScope(() => {
      run(
        withJobScope(
          task((() => {
            jobTag = Sentry.getCurrentScope().getScopeData().tags['job'];
          }) as never)
        ),
        { id: 1 }
      );

      expect(Sentry.getCurrentScope().getScopeData().tags['job']).toBe(
        undefined
      );
    });

    expect(jobTag).toBe('nightly-job');
  });

  it('keeps the rest of the config', () => {
    const wrapped = withJobScope({ ...task(jest.fn()), label: 'Nightly' });

    expect(wrapped.slug).toBe('nightly-job');
    expect(wrapped.label).toBe('Nightly');
  });

  it('returns a task with a path handler unchanged', () => {
    const config = task('./handler.js');

    expect(withJobScope(config)).toBe(config);
  });
});
