import { traceRate } from './server/traceRate';

export async function register() {
    if (process.env.NEXT_RUNTIME !== 'nodejs' || !process.env.OTEL_EXPORTER_OTLP_ENDPOINT) return;

    const { registerOTel, OTLPHttpProtoTraceExporter } = await import('@vercel/otel');
    const { ParentBasedSampler, TraceIdRatioBasedSampler } = await import('@opentelemetry/sdk-trace-base');
    const exporter = new OTLPHttpProtoTraceExporter({
        url: `${process.env.OTEL_EXPORTER_OTLP_ENDPOINT.replace(/\/+$/, '')}/v1/traces`,
    });
    registerOTel({
        serviceName: 'krak-web',
        attributes: { 'deployment.environment.name': process.env.OTEL_ENVIRONMENT ?? process.env.NODE_ENV },
        instrumentations: [],
        propagators: ['tracecontext'],
        traceSampler: new ParentBasedSampler({ root: new TraceIdRatioBasedSampler(traceRate()) }),
        // The default processor would also send unfiltered copies to OTEL_EXPORTER_OTLP_ENDPOINT.
        spanProcessors: [],
        traceExporter: {
            export(spans, done) {
                // Next's automatic spans can include raw paths, search parameters and exception messages.
                const safe = spans
                    .filter(
                        (span) =>
                            span.attributes['http.route'] !== '/api/traces' && !span.name.endsWith(' /api/traces'),
                    )
                    .map((span) => ({
                        ...span,
                        spanContext: () => span.spanContext(),
                        name:
                            span.instrumentationScope.name === 'krak-web'
                                ? span.name
                                : String(span.attributes['next.span_type'] ?? 'next.request'),
                        attributes: {
                            'http.response.status_code':
                                span.attributes['http.response.status_code'] ?? span.attributes['http.status_code'],
                        },
                        status: { code: span.status.code },
                        events: [],
                        links: [],
                    }));
                if (safe.length) exporter.export(safe, done);
                else done({ code: 0 });
            },
            shutdown: () => exporter.shutdown(),
        },
    });
}
