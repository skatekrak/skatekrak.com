import { adminClient, usernameClient } from 'better-auth/client/plugins';
import { createAuthClient } from 'better-auth/react';

import type { BetterAuthClientOptions } from 'better-auth/client';

export const createClient = (baseURL?: string, fetchOptions?: BetterAuthClientOptions['fetchOptions']) => {
    const client = createAuthClient({
        baseURL,
        fetchOptions,
        plugins: [usernameClient(), adminClient()],
    });

    return client;
};

export type AuthClient = ReturnType<typeof createClient>;
