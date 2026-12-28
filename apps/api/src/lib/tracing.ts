import { propagation, ROOT_CONTEXT, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';

import { errorFields } from './logging';

const tracer = trace.getTracer('krak-api');

// Wrap Elysia's dispatch so the session lookup and after-response logger share the request context.
export function traceRequest(next: (request: Request) => unknown) {
    return async (request: Request) => {
        if (request.method === 'OPTIONS') return next(request);

        const parent = propagation.extract(ROOT_CONTEXT, { traceparent: request.headers.get('traceparent') });
        const method = request.method;
        return tracer.startActiveSpan(
            method,
            { kind: SpanKind.SERVER, attributes: { 'http.request.method': method } },
            parent,
            async (span) => {
                try {
                    const response = await next(request);
                    if (response instanceof Response) {
                        span.setAttribute('http.response.status_code', response.status);
                        if (response.status >= 500) span.setStatus({ code: SpanStatusCode.ERROR });
                    }
                    return response;
                } catch (error) {
                    span.setStatus({ code: SpanStatusCode.ERROR });
                    span.setAttributes(errorFields(error));
                    throw error;
                } finally {
                    span.end();
                }
            },
        );
    };
}

export function traceIndexWrite<T>(operation: string, send: () => Promise<T>) {
    return tracer.startActiveSpan(
        `meilisearch.${operation}`,
        { kind: SpanKind.CLIENT, attributes: { 'db.system.name': 'meilisearch', 'db.operation.name': operation } },
        async (span) => {
            try {
                return await send();
            } catch (error) {
                span.setStatus({ code: SpanStatusCode.ERROR });
                span.setAttributes(errorFields(error));
                throw error;
            } finally {
                span.end();
            }
        },
    );
}
