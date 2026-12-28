import { context, propagation, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { logs } from '@opentelemetry/api-logs';
import { InMemoryLogRecordExporter, LoggerProvider, SimpleLogRecordProcessor } from '@opentelemetry/sdk-logs';
import { node } from '@opentelemetry/sdk-node';
import { expect, test } from 'bun:test';
import { Elysia } from 'elysia';
import { setImmediate } from 'node:timers/promises';
import pino from 'pino';

import { requestLogging } from './logging';
import { otelLogStream } from './otelLogStream';
import { traceIndexWrite, traceRequest } from './tracing';

test('concurrent requests keep the incoming parent, index operation and completion log together', async () => {
    const spans = new node.InMemorySpanExporter();
    const provider = new node.NodeTracerProvider({ spanProcessors: [new node.SimpleSpanProcessor(spans)] });
    const records = new InMemoryLogRecordExporter();
    const logger = new LoggerProvider({ processors: [new SimpleLogRecordProcessor(records)] });
    provider.register();
    logs.setGlobalLoggerProvider(logger);
    try {
        const app = new Elysia()
            .wrap(traceRequest)
            .use(requestLogging(pino(otelLogStream()), new Set()))
            .post('/rpc/*', () =>
                traceIndexWrite('spots.add', async () => {
                    await setImmediate();
                    throw new Error('private error');
                }),
            );
        const ids = ['a'.repeat(32), 'b'.repeat(32)];
        await Promise.all(
            ids.map((id) =>
                app.handle(
                    new Request('http://localhost/rpc/private?token=private', {
                        method: 'POST',
                        headers: { traceparent: `00-${id}-1111111111111111-01` },
                    }),
                ),
            ),
        );
        await setImmediate();
        await Promise.all([provider.forceFlush(), logger.forceFlush()]);

        for (const id of ids) {
            const group = spans.getFinishedSpans().filter((span) => span.spanContext().traceId === id);
            const server = group.find((span) => span.kind === SpanKind.SERVER);
            expect(server?.parentSpanContext?.spanId).toBe('1111111111111111');
            expect(server?.attributes['http.response.status_code']).toBe(500);
            expect(server?.status.code).toBe(SpanStatusCode.ERROR);
            const child = group.find((span) => span.name === 'meilisearch.spots.add');
            expect(child?.parentSpanContext?.spanId).toBe(server?.spanContext().spanId);
            expect(child?.status.code).toBe(SpanStatusCode.ERROR);
            const record = records.getFinishedLogRecords().find((log) => log.spanContext?.traceId === id);
            expect(record?.spanContext?.spanId).toBe(server?.spanContext().spanId);
            expect(
                JSON.stringify(group.map(({ name, attributes, status }) => ({ name, attributes, status }))),
            ).not.toContain('private');
        }
    } finally {
        logs.disable();
        trace.disable();
        propagation.disable();
        context.disable();
        await Promise.all([provider.shutdown(), logger.shutdown()]);
    }
});
