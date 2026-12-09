import type { ErrorResult } from 'payload';

type PayloadishError = Error & {
  data?: unknown;
  isPublic?: boolean;
  status?: unknown;
};

/**
 * The response for a refusal whose message Payload dropped, or `undefined` to
 * leave Payload's response as it is.
 *
 * Payload's `formatErrors` keeps an `APIError`'s message only when the error
 * has `data` or a non-empty `name`, and answers "An unknown error occurred."
 * otherwise. The production build minifies class names, so `name` is `""` and
 * a refusal thrown as `new APIError(msg, 4xx)` or `new Forbidden()` reaches
 * the admin with that fallback. Those are the errors this answers for: no
 * `name`, no `data`, and a one-error response.
 *
 * Only a public error below 500 gets its message back, by the rule of Payload's
 * `isErrorPublic` (not exported): public with `debug`, or `isPublic: true`, or
 * a set status other than 500 unless `isPublic: false`.
 */
export const keepRefusalMessage = ({
  error,
  result,
  debug
}: {
  error: Error;
  result: ErrorResult | undefined;
  debug: boolean | undefined;
}): ErrorResult | undefined => {
  const { data, isPublic, name, message, status } = error as PayloadishError;
  if (name || data || typeof message !== 'string' || !message) {
    return undefined;
  }

  const code = typeof status === 'number' && status ? status : 500;
  if (code >= 500) {
    return undefined;
  }
  // Below 500, `isPublic: true` and a status other than 500 both hold
  const isErrorPublic = debug === true || isPublic !== false;
  if (!isErrorPublic || result?.errors?.length !== 1) {
    return undefined;
  }

  return { ...result, errors: [{ message }] };
};
