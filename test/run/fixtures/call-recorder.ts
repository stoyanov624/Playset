// Helpers for the step tests of the run: a controllable promise (deferred), a short wait for
// pending callbacks, a time limit for "rejects promptly" and an error catcher.
// Nothing here touches the network.

export interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(reason: unknown): void;
}

/** A promise the test settles by hand (or never). */
export function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Lets pending promise callbacks and timers run (real time, a few milliseconds). */
export const flush = (ms = 20) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Settles with `promise`, or rejects with a "still pending" error after `ms` (real time).
 * Used to check that a cancelled step rejects promptly, while a service call is still pending.
 */
export function within<T>(promise: Promise<T>, ms = 1000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`still pending after ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export async function captureError(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (err) {
    return err;
  }
  throw new Error("Expected the run to fail, but it finished");
}
