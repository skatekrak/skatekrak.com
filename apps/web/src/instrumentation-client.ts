import { SpanStatusCode } from '@opentelemetry/api';
import { ExportResultCode, hrTimeToMilliseconds, W3CTraceContextPropagator } from '@opentelemetry/core';
import {
    BatchSpanProcessor,
    ParentBasedSampler,
    TraceIdRatioBasedSampler,
    WebTracerProvider,
    type SpanExporter,
} from '@opentelemetry/sdk-trace-web';

const exporter: SpanExporter = {
    async export(spans, done) {
        try {
            const response = await fetch('/api/traces', {
                method: 'POST',
                credentials: 'omit',
                redirect: 'error',
                keepalive: true,
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(
                    spans.map((span) => ({
                        traceId: span.spanContext().traceId,
                        spanId: span.spanContext().spanId,
                        parentSpanId: span.parentSpanContext?.spanId,
                        name: span.name,
                        start: hrTimeToMilliseconds(span.startTime),
                        duration: hrTimeToMilliseconds(span.duration),
                        error: span.status.code === SpanStatusCode.ERROR,
                        status: span.attributes['http.response.status_code'] || undefined,
                    })),
                ),
            });
            done({ code: response.ok ? ExportResultCode.SUCCESS : ExportResultCode.FAILED });
        } catch {
            done({ code: ExportResultCode.FAILED });
        }
    },
    async shutdown() {},
};

function register(rate: number) {
    if (!(rate > 0 && rate <= 1)) return;
    new WebTracerProvider({
        sampler: new ParentBasedSampler({ root: new TraceIdRatioBasedSampler(rate) }),
        spanProcessors: [new BatchSpanProcessor(exporter, { maxExportBatchSize: 32 })],
    }).register({ propagator: new W3CTraceContextPropagator() });
}

const rate = document.documentElement.dataset.traceRate;
if (rate !== undefined) {
    register(Number(rate));
} else {
    // Prerendered pages don't have access to the runtime collector configuration.
    fetch('/api/traces', { credentials: 'omit' })
        .then((response) => response.json())
        .then(register)
        .catch(() => console.warn('[otel] Browser tracing unavailable'));
}
