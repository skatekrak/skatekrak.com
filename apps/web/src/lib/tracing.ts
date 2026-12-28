import { context, propagation, SpanKind, SpanStatusCode, trace, type Span } from '@opentelemetry/api';

export const apiUrl =
    typeof window === 'undefined'
        ? (process.env.KRAK_API_URL ?? process.env.NEXT_PUBLIC_KRAK_API_URL)
        : process.env.NEXT_PUBLIC_KRAK_API_URL;

export const mapActions: Record<string, string> = {
    'spots.getSpotsGeoJSON': 'map.loadViewport',
    'spots.listInBounds': 'map.loadFeed',
    'spots.getSpotOverview': 'map.openSpot',
};

// Pass parents explicitly: two React Query requests can overlap across an await.
export async function traceOperation<T>(
    name: string,
    kind: SpanKind,
    run: (span: Span) => Promise<T>,
    parent?: Span,
): Promise<T> {
    const ctx = parent ? trace.setSpan(context.active(), parent) : context.active();
    const span = trace.getTracer('krak-web').startSpan(name, { kind }, ctx);
    try {
        return await run(span);
    } catch (error) {
        span.setStatus({ code: SpanStatusCode.ERROR });
        throw error;
    } finally {
        span.end();
    }
}

export function fetchApi(request: Request, init: RequestInit, name: string, parent?: Span) {
    if (!apiUrl || new URL(request.url).origin !== new URL(apiUrl).origin) return fetch(request, init);

    return traceOperation(
        name,
        SpanKind.CLIENT,
        async (span) => {
            if (span.isRecording()) {
                const carrier: Record<string, string> = {};
                propagation.inject(trace.setSpan(context.active(), span), carrier);
                if (carrier.traceparent) request.headers.set('traceparent', carrier.traceparent);
            }
            const response = await fetch(
                request,
                request.headers.has('traceparent') ? { ...init, redirect: 'manual' } : init,
            );
            span.setAttribute('http.response.status_code', response.status);
            if (!response.ok) span.setStatus({ code: SpanStatusCode.ERROR });
            return response;
        },
        parent,
    );
}
