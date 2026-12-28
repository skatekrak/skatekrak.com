import { trace } from '@opentelemetry/api';
import { ORPCError } from '@orpc/server';
import { Elysia, StatusMap } from 'elysia';
import { MeilisearchApiError } from 'meilisearch';
import { createHash } from 'node:crypto';

import type { Media } from '@krak/prisma';

import { GeocodingError } from '../helpers/geocoding';

import type { Logger } from 'pino';

export function errorFields(error: unknown) {
    // Exception messages and stacks can contain request inputs, URLs and credentials.
    if (error instanceof GeocodingError) {
        return {
            'error.type': 'GeocodingError',
            'error.code': error.code,
            'upstream.status': error.httpStatus,
        };
    }

    if (error instanceof MeilisearchApiError) {
        return {
            'error.type': error.name,
            'error.code': error.cause?.code,
            'upstream.status': error.response.status,
        };
    }

    return {
        'error.type': error instanceof Error ? error.constructor.name : 'UnknownError',
        'error.code': error instanceof ORPCError ? error.code : undefined,
    };
}

export function sessionFields(session: { id: string; userId: string; impersonatedBy?: unknown }) {
    return {
        'user.id': session.userId,
        'session.hash': createHash('sha256').update(session.id).digest('hex'),
        'auth.impersonated_by': typeof session.impersonatedBy === 'string' ? session.impersonatedBy : undefined,
    };
}

export function logMediaChange(
    log: Logger,
    action: 'created' | 'updated' | 'deleted',
    media: Pick<Media, 'id' | 'addedById' | 'spotId' | 'type'>,
) {
    log.info(
        {
            'event.name': `media.${action}`,
            'media.id': media.id,
            'media.type': media.type,
            'profile.id': media.addedById,
            'spot.id': media.spotId,
        },
        `Media ${action}`,
    );
}

export function requestLogging(logger: Logger, authRoutes: ReadonlySet<string>) {
    const requestLogger = (request: Request, path: string, route: string) => {
        // Only use registered routes. Auth paths can contain reset tokens.
        const name = authRoutes.has(path) ? path : (route ?? 'unmatched');
        trace.getActiveSpan()?.updateName(`${request.method} ${name}`).setAttribute('http.route', name);
        return logger.child({
            'request.id': crypto.randomUUID(),
            'http.request.method': request.method,
            'http.route': name,
        });
    };

    return new Elysia()
        .derive(({ request, path, route }) => ({
            startedAt: performance.now(),
            log: requestLogger(request, path, route),
        }))
        .onError(({ log, error }) => {
            log?.setBindings(errorFields(error));
        })
        .onAfterResponse(({ log, startedAt, responseValue, set, request, path, route }) => {
            // Parse failures can finish before derive runs.
            const output = log ?? requestLogger(request, path, route);
            // Handlers can return a Response without changing Elysia's default set.status.
            const status =
                responseValue instanceof Response
                    ? responseValue.status
                    : typeof set.status === 'string'
                      ? StatusMap[set.status]
                      : (set.status ?? 200);
            const level = status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info';
            const fields = output.bindings();
            output[level](
                {
                    'event.name': 'http.request',
                    'http.response.status_code': status,
                    duration_ms:
                        startedAt == null ? undefined : Math.round((performance.now() - startedAt) * 100) / 100,
                },
                `${request.method} ${fields['rpc.method'] ?? fields['http.route']} ${status}`,
            );
        })
        .as('global');
}
