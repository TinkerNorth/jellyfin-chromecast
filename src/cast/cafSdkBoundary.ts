export type CafBoundaryResult<T> =
    Readonly<{ ok: false }> | Readonly<{ ok: true; value: T }>;

/**
 * Execute a single external CAF SDK read/query call without propagating SDK exceptions.
 * @param read - Direct CAF SDK method invocation.
 * @returns Discriminated result containing the returned value or failure status.
 */
export function tryCafRead<T>(read: () => T): CafBoundaryResult<T> {
    try {
        return { ok: true, value: read() };
    } catch {
        return { ok: false };
    }
}

/**
 * Execute a single external CAF SDK void mutation call without propagating SDK exceptions.
 * @param call - Direct CAF SDK void method invocation.
 * @returns True when the SDK call succeeded, false when CAF threw.
 */
export function tryCafCall(call: () => void): boolean {
    try {
        call();

        return true;
    } catch {
        return false;
    }
}
