import * as Sentry from '@sentry/nextjs';
import type { TaskConfig, TypedJobs } from 'payload';

/**
 * Run `fn` in a Sentry scope with nothing left over from the caller.
 *
 * Payload creates its crons (and `onInit` its timers) inside the first
 * request, so they inherit that request's isolation scope and trace. Both
 * scopes are cleared of the request's user, data, tags and transaction name,
 * the request itself is dropped from the SDK metadata, and a new trace
 * starts. Only `tags` are set on it.
 */
export function inDetachedScope<R>(
  tags: Record<string, string>,
  fn: () => R
): R {
  return Sentry.withIsolationScope((scope) => {
    scope.clear();
    // `clear` keeps the metadata where the SDK holds the request
    scope.setSDKProcessingMetadata({ normalizedRequest: undefined });
    scope.setTags(tags);
    return Sentry.startNewTrace(() => {
      Sentry.getCurrentScope().clear();
      return fn();
    });
  });
}

/**
 * Run each execution of a task in its own scope and trace, tagged with the
 * job.
 *
 * Payload's crons inherit the first request's scope. Runs that a request
 * starts are detached too: the build after a component save runs after the
 * save's transaction, and `/api/payload-jobs/run` names only the system user
 * who ran it.
 *
 * A task whose handler is a path string is returned unchanged.
 */
export function withJobScope<
  T extends keyof TypedJobs['tasks'] | { input: object; output: object }
>(task: TaskConfig<T>): TaskConfig<T> {
  const { handler } = task;

  if (typeof handler === 'string') {
    return task;
  }

  return {
    ...task,
    handler: (args) => inDetachedScope({ job: task.slug }, () => handler(args))
  };
}
