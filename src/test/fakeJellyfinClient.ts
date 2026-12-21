import type { JellyfinAuthContext } from '../domain/serverUrl';
import { createJellyfinClient, type JellyfinClient } from '../jellyfin/client';

/**
 * Create a mock JellyfinClient backed by a 200-OK stub fetch with optional method overrides.
 * Shared across app-layer unit test suites to avoid repeating mock-client boilerplate.
 * @param auth - JellyfinAuthContext attached to the mock client.
 * @param overrides - Partial JellyfinClient method overrides.
 * @returns Mock JellyfinClient instance.
 */
export function createMockJellyfinClient(
    auth: JellyfinAuthContext,
    overrides: Partial<JellyfinClient> = {}
): JellyfinClient {
    const base = createJellyfinClient(auth, () =>
        Promise.resolve(new Response('{}', { status: 200 }))
    );

    return {
        ...base,
        ...overrides
    };
}
