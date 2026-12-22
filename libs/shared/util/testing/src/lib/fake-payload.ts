import type { Payload, PayloadRequest } from 'payload';

// A spec's stand-in Payload and request. A stub takes Payload's own argument type, so an option
// that is renamed or removed fails to compile, but returns only the fields the spec needs. The
// generic methods are typed with their constraints: a collection is any slug, its data any one's.

/**
 * Every field optional and nullable, all the way down, since Payload returns null for a deleted
 * relation its types don't admit; functions are kept as they are
 */
export type DeepPartial<T> = T extends (...args: never[]) => unknown
  ? T
  : T extends readonly (infer U)[]
    ? DeepPartial<U>[]
    : T extends object
      ? { [K in keyof T]?: DeepPartial<T[K]> | null }
      : T;

/** The methods a spec stubs; one it leaves out throws when called */
export const STUBBED_METHODS = [
  'find',
  'findByID',
  'create',
  'update',
  'delete',
  'count'
] as const;
export type StubbedMethod = (typeof STUBBED_METHODS)[number];

// Each signature of a method, so `update` and `delete` take their by-id and many options both. A
// method with one signature matches it twice; one with more keeps only its last two
type Signatures<F> = F extends {
  (options: infer A): infer R;
  (options: infer B): infer S;
}
  ? [A, R] | [B, S]
  : never;

type StubArgs<K extends StubbedMethod> = Signatures<Payload[K]>[0];
// `findByID` with `disableErrors: true` resolves to null for a missing document
type StubResult<K extends StubbedMethod> =
  | DeepPartial<Awaited<Signatures<Payload[K]>[1]>>
  | (K extends 'findByID' ? null : never);

/** A stub of one method: Payload's argument type in, a partial result out, sync or async */
export type Stub<K extends StubbedMethod> = (
  options: StubArgs<K>
) => StubResult<K> | Promise<StubResult<K>>;

export type FakePayloadOverrides = { [K in StubbedMethod]?: Stub<K> } & Omit<
  DeepPartial<Payload>,
  StubbedMethod
>;

const notStubbed = Object.fromEntries(
  STUBBED_METHODS.map((name) => [
    name,
    () => {
      throw new Error(`not stubbed: payload.${name}`);
    }
  ])
);

/**
 * A stand-in Payload: the stubs given, a throw for any other stubbed method, the rest as given.
 * An override given as undefined leaves the throw in place.
 */
export const fakePayload = (overrides: FakePayloadOverrides = {}): Payload =>
  ({
    ...notStubbed,
    ...Object.fromEntries(
      Object.entries(overrides).filter(([, value]) => value !== undefined)
    )
  }) as unknown as Payload;

export type FakeReqOverrides = Omit<DeepPartial<PayloadRequest>, 'payload'> & {
  payload?: Payload;
};

/** A stand-in request, carrying an empty `fakePayload` unless one is given */
export const fakeReq = (overrides: FakeReqOverrides = {}): PayloadRequest =>
  ({
    ...overrides,
    payload: overrides.payload ?? fakePayload()
  }) as unknown as PayloadRequest;
