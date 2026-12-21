import {
    readPersistedBreadcrumbs,
    writePersistedBreadcrumbs,
    type BreadcrumbStorage,
    type DiagnosticBreadcrumb
} from '../domain/breadcrumbs';

export interface BreadcrumbStoragePair {
    readonly fallback: BreadcrumbStorage | null;
    readonly primary: BreadcrumbStorage | null;
}

export interface BreadcrumbStorageOverrides {
    readonly fallback?: BreadcrumbStorage | null;
    readonly primary?: BreadcrumbStorage | null;
}

/**
 * Safely access a browser Storage object (localStorage or sessionStorage) without throwing in restricted sandboxes.
 * @param readStorage - Accessor returning a browser Storage object or null.
 * @returns Accessible BreadcrumbStorage instance, or null when unavailable or throwing.
 */
function readSafeBrowserStorage(
    readStorage: () => BreadcrumbStorage | null | undefined
): BreadcrumbStorage | null {
    try {
        return readStorage() ?? null;
    } catch {
        return null;
    }
}

/**
 * Resolve primary (localStorage) and fallback (sessionStorage) breadcrumb storage providers,
 * honoring explicit dependency-injected overrides when provided.
 * @param overrides - Optional injected storage overrides.
 * @returns Frozen BreadcrumbStoragePair safe to pass into pure domain breadcrumb helpers.
 */
export function resolveBreadcrumbStorage(
    overrides?: BreadcrumbStorageOverrides
): BreadcrumbStoragePair {
    const primary =
        overrides?.primary !== undefined
            ? overrides.primary
            : readSafeBrowserStorage(() =>
                  typeof window !== 'undefined' ? window.localStorage : null
              );
    const fallback =
        overrides?.fallback !== undefined
            ? overrides.fallback
            : readSafeBrowserStorage(() =>
                  typeof window !== 'undefined' ? window.sessionStorage : null
              );

    return Object.freeze({ fallback, primary });
}

/**
 * Hydrate persisted diagnostic breadcrumbs from the configured primary and fallback storage pair.
 * @param storage - Resolved BreadcrumbStoragePair.
 * @returns Frozen array of validated DiagnosticBreadcrumb entries.
 */
export function loadPersistedBreadcrumbs(
    storage: BreadcrumbStoragePair
): readonly DiagnosticBreadcrumb[] {
    return readPersistedBreadcrumbs(storage.primary, storage.fallback);
}

/**
 * Persist diagnostic breadcrumbs to the configured primary storage with fallback storage support.
 * @param trail - Updated breadcrumb trail.
 * @param storage - Resolved BreadcrumbStoragePair.
 */
export function savePersistedBreadcrumbs(
    trail: readonly DiagnosticBreadcrumb[],
    storage: BreadcrumbStoragePair
): void {
    writePersistedBreadcrumbs(trail, storage.primary, storage.fallback);
}
