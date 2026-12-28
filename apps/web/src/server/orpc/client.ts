import { SpanKind } from '@opentelemetry/api';
import { createORPCClient } from '@orpc/client';
import { RPCLink } from '@orpc/client/fetch';
import { createTanstackQueryUtils } from '@orpc/tanstack-query';

import type { contract } from '@krak/contracts';

import { apiUrl, fetchApi, mapActions, traceOperation } from '@/lib/tracing';

import type { ContractRouterClient } from '@orpc/contract';

// ============================================================================
// Client-side link (browser) — includes credentials for cookie auth
// ============================================================================

const link = new RPCLink({
    url: apiUrl + '/rpc',
    interceptors: [
        ({ next, ...options }) => {
            const action = mapActions[options.path.join('.')];
            return action && typeof window !== 'undefined'
                ? traceOperation(action, SpanKind.INTERNAL, (parent) =>
                      next({ ...options, context: { ...options.context, parent } }),
                  )
                : next();
        },
    ],
    fetch: (request, init, { context }, path) =>
        fetchApi(request, { ...init, credentials: 'include' }, path.join('.'), context.parent),
});

export const client: ContractRouterClient<typeof contract> = createORPCClient(link);

// ============================================================================
// Tanstack Query integration — used in React components
// ============================================================================

export const orpc = createTanstackQueryUtils(client);

// ============================================================================
// Server-side client — for getServerSideProps (no credentials needed)
// ============================================================================

const serverLink = new RPCLink({
    url: apiUrl + '/rpc',
    fetch: (request, init, _, path) => fetchApi(request, init, path.join('.')),
});

export const serverClient: ContractRouterClient<typeof contract> = createORPCClient(serverLink);
