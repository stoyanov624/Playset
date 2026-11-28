// Cancelling a step that takes a signal, through an AbortSignal: an abort ends it promptly with a
// RunCancelledError and lets no further service call through; late answers are ignored.
import { RunCancelledError } from "./errors.js";

/** Ends the run (or step) at once when the signal has already aborted. */
export function throwIfCancelled(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new RunCancelledError();
}

/**
 * The call's answer, unless the signal aborts first: then a RunCancelledError comes at once and the late
 * answer is ignored. No call is made when the signal has already aborted.
 */
export async function unlessCancelled<T>(signal: AbortSignal | undefined, call: () => Promise<T>): Promise<T> {
  throwIfCancelled(signal);
  if (signal === undefined) return call();
  let onAbort: () => void = () => {};
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(new RunCancelledError());
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    return await Promise.race([call(), aborted]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}
