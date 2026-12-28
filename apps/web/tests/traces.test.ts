import { expect, test } from 'bun:test';

import traces from '../src/pages/api/traces';

import type { NextApiRequest, NextApiResponse } from 'next';

async function post(body: unknown[], origin = 'https://skatekrak.com') {
    const req = { method: 'POST', headers: { host: 'skatekrak.com', origin }, body };
    let status = 0;
    const res = {
        status(code: number) {
            status = code;
            return this;
        },
        end() {},
    };
    await traces(req as NextApiRequest, res as NextApiResponse);
    return status;
}

test('browser ingestion accepts only bounded first-party timings and fixes the service identity', async () => {
    const received: string[] = [];
    const collector = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        async fetch(request) {
            received.push(await request.text());
            return new Response(null, { status: 200 });
        },
    });
    const previous = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
    process.env.OTEL_EXPORTER_OTLP_ENDPOINT = collector.url.origin;
    const span = {
        name: 'spots.listInBounds',
        traceId: 'a'.repeat(32),
        spanId: 'b'.repeat(16),
        start: Date.now(),
        duration: 5,
        error: false,
    };
    try {
        expect(await post([span], 'https://example.org')).toBe(403);
        expect(await post([{ ...span, attributes: { token: 'private' } }])).toBe(400);
        expect(await post([{ ...span, name: 'spots.private' }])).toBe(400);
        expect(await post([{ ...span, start: 0 }])).toBe(400);
        expect(await post(Array(33).fill(span))).toBe(400);
        expect(await post([span])).toBe(204);
        expect(received).toHaveLength(1);
        const resource = JSON.parse(received[0]!).resourceSpans[0];
        expect(resource.resource.attributes).toContainEqual({
            key: 'service.name',
            value: { stringValue: 'krak-browser' },
        });
        expect(resource.scopeSpans[0].spans[0]).toMatchObject({
            name: span.name,
            traceId: span.traceId,
            spanId: span.spanId,
        });
    } finally {
        if (previous === undefined) delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
        else process.env.OTEL_EXPORTER_OTLP_ENDPOINT = previous;
        collector.stop(true);
    }
});
