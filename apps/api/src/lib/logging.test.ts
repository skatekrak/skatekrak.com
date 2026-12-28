import { createPinoLogger } from '@bogeychan/elysia-logger';
import { logs, SeverityNumber } from '@opentelemetry/api-logs';
import { InMemoryLogRecordExporter, LoggerProvider, SimpleLogRecordProcessor } from '@opentelemetry/sdk-logs';
import { expect, spyOn, test } from 'bun:test';
import { Elysia } from 'elysia';
import { MeilisearchApiError } from 'meilisearch';
import { setImmediate } from 'node:timers/promises';

import { reverseGeocode } from '../helpers/geocoding';
import { errorFields, logMediaChange, requestLogging, sessionFields } from './logging';
import { otelLogStream } from './otelLogStream';

test('logs only safe geocoding status fields and makes one request per lookup', async () => {
    const request = spyOn(globalThis, 'fetch')
        .mockRejectedValue(new Error('Unexpected extra geocoding request'))
        .mockResolvedValueOnce(Response.json({ status: 'REQUEST_DENIED', error_message: 'private details' }))
        .mockResolvedValueOnce(Response.json({ status: 'private details' }, { status: 403 }))
        .mockResolvedValueOnce(Response.json({ status: 'ZERO_RESULTS', results: [] }))
        .mockResolvedValueOnce(
            Response.json({
                status: 'OK',
                results: [{ address_components: [{ long_name: 'Paris', types: ['locality'] }] }],
            }),
        );
    try {
        expect(await reverseGeocode(1, 2, 'private key').catch(errorFields)).toEqual({
            'error.type': 'GeocodingError',
            'error.code': 'REQUEST_DENIED',
            'upstream.status': 200,
        });
        expect(await reverseGeocode(1, 2, 'private key').catch(errorFields)).toEqual({
            'error.type': 'GeocodingError',
            'error.code': 'INVALID_RESPONSE',
            'upstream.status': 403,
        });
        expect(await reverseGeocode(1, 2, 'private key')).toBeNull();
        expect(await reverseGeocode(1, 2, 'private key')).toMatchObject({ city: 'Paris' });
        expect(request).toHaveBeenCalledTimes(4);
    } finally {
        request.mockRestore();
    }
});

test('logs the Meilisearch rejection code and status without the response body', () => {
    const error = new MeilisearchApiError(new Response(null, { status: 403 }), {
        code: 'invalid_api_key',
        type: 'auth',
        message: 'private details',
        link: 'private URL',
    });

    expect(errorFields(error)).toEqual({
        'error.type': 'MeilisearchApiError',
        'error.code': 'invalid_api_key',
        'upstream.status': 403,
    });
});

test('exports the actual response status and a readable body without raw request or error data', async () => {
    const exporter = new InMemoryLogRecordExporter();
    const provider = new LoggerProvider({ processors: [new SimpleLogRecordProcessor(exporter)] });
    logs.setGlobalLoggerProvider(provider);
    try {
        const logger = createPinoLogger({ stream: otelLogStream() });
        const app = new Elysia()
            .use(requestLogging(logger, new Set(['/api/auth/get-session'])))
            .mount(async () => new Response('private response', { status: 401 }))
            .get('/failure', () => {
                throw new Error('private details');
            })
            .post('/json', ({ body }) => body);

        for (const path of ['/api/auth/get-session?token=private', '/api/auth/reset-password/private', '/failure']) {
            await app.handle(
                new Request(`http://localhost${path}`, {
                    headers: { referer: 'https://example.org/private', cookie: 'private', authorization: 'private' },
                }),
            );
        }
        await app.handle(
            new Request('http://localhost/json', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: 'private',
            }),
        );
        await setImmediate();
        await provider.forceFlush();

        const records = exporter.getFinishedLogRecords();
        expect(records).toHaveLength(4);
        expect(records[0]).toMatchObject({
            body: 'GET /api/auth/get-session 401',
            severityNumber: SeverityNumber.WARN,
            severityText: 'WARN',
            eventName: 'http.request',
            attributes: { 'http.response.status_code': 401 },
        });
        expect(records[2]).toMatchObject({ severityText: 'ERROR', attributes: { 'http.response.status_code': 500 } });
        expect(records[3]?.attributes['http.response.status_code']).toBe(400);
        expect(JSON.stringify(records.map(({ body, attributes }) => ({ body, attributes })))).not.toContain('private');
    } finally {
        logs.disable();
        await provider.shutdown();
    }
});

test('media and request logs share an account and a session fingerprint without exposing the session or caption', async () => {
    const lines: string[] = [];
    const logger = createPinoLogger({ stream: { write: (line) => lines.push(line) } });
    const session = { id: 'private id', token: 'private token', userId: 'user', impersonatedBy: 'admin' };
    const media = {
        id: 'photo',
        type: 'IMAGE' as const,
        spotId: 'spot',
        addedById: 'profile',
        caption: 'private text',
    };
    const app = new Elysia().use(requestLogging(logger, new Set())).post('/rpc/*', ({ log }) => {
        log.setBindings({ ...sessionFields(session), 'rpc.method': 'media.uploadToSpot' });
        logMediaChange(log, 'created', media);
        return new Response(null, { status: 201 });
    });

    await app.handle(new Request('http://localhost/rpc/media/uploadToSpot', { method: 'POST' }));
    await setImmediate();

    expect(lines).toHaveLength(2);
    expect(lines.join('')).not.toContain('private');
    const [created, request] = lines.map((line) => JSON.parse(line));
    expect(created).toMatchObject({
        'event.name': 'media.created',
        'media.id': 'photo',
        'user.id': 'user',
        'profile.id': 'profile',
        'spot.id': 'spot',
        'auth.impersonated_by': 'admin',
        'session.hash': expect.stringMatching(/^[0-9a-f]{64}$/),
        'request.id': expect.any(String),
    });
    expect(request).toMatchObject({
        msg: 'POST media.uploadToSpot 201',
        'request.id': created['request.id'],
        'session.hash': created['session.hash'],
    });
});
