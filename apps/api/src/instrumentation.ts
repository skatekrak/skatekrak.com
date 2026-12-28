import { env } from './env';

// Guard: skip OTel setup entirely if no endpoint is configured
if (!env.OTEL_EXPORTER_OTLP_ENDPOINT) {
    console.log('[otel] OTEL_EXPORTER_OTLP_ENDPOINT not set — telemetry disabled');
} else {
    const { diag, DiagConsoleLogger, DiagLogLevel } = await import('@opentelemetry/api');
    const { NodeSDK } = await import('@opentelemetry/sdk-node');
    const { resourceFromAttributes } = await import('@opentelemetry/resources');
    const { ATTR_SERVICE_NAME } = await import('@opentelemetry/semantic-conventions');
    const { OTLPTraceExporter } = await import('@opentelemetry/exporter-trace-otlp-proto');
    const { OTLPMetricExporter } = await import('@opentelemetry/exporter-metrics-otlp-proto');
    const { OTLPLogExporter } = await import('@opentelemetry/exporter-logs-otlp-proto');
    const { PeriodicExportingMetricReader } = await import('@opentelemetry/sdk-metrics');
    const { BatchLogRecordProcessor } = await import('@opentelemetry/sdk-logs');
    const { PrismaInstrumentation } = await import('@prisma/instrumentation');

    const endpoint = env.OTEL_EXPORTER_OTLP_ENDPOINT.replace(/\/+$/, '');
    // Export failures must remain visible in Docker even when the collector is down.
    if (!process.env.OTEL_LOG_LEVEL) diag.setLogger(new DiagConsoleLogger(), DiagLogLevel.ERROR);

    const resource = resourceFromAttributes({
        [ATTR_SERVICE_NAME]: env.OTEL_SERVICE_NAME,
        'deployment.environment.name': env.OTEL_ENVIRONMENT,
        'deployment.environment': env.OTEL_ENVIRONMENT, // SigNoz's Deployment Environment quick filter
    });

    const exporter = new OTLPTraceExporter({ url: `${endpoint}/v1/traces` });
    const sdk = new NodeSDK({
        resource,
        traceExporter: {
            export(spans, done) {
                // Prisma query text and SDK exceptions can contain user input.
                for (const span of spans) {
                    delete span.attributes['db.query.text'];
                    delete span.attributes['db.statement'];
                    delete span.attributes['db.query.parameters'];
                    delete span.status.message;
                    span.events.length = 0;
                }
                exporter.export(spans, done);
            },
            shutdown: () => exporter.shutdown(),
        },
        metricReaders: [
            new PeriodicExportingMetricReader({
                exporter: new OTLPMetricExporter({ url: `${endpoint}/v1/metrics` }),
                exportIntervalMillis: 60_000,
            }),
        ],
        logRecordProcessors: [new BatchLogRecordProcessor(new OTLPLogExporter({ url: `${endpoint}/v1/logs` }))],
        // Bun uses native HTTP. Instrument the owned clients explicitly so third parties never receive trace headers.
        instrumentations: [new PrismaInstrumentation()],
    });

    try {
        sdk.start();
        console.log('[otel] Telemetry enabled');
    } catch (err) {
        console.error('[otel] Failed to start SDK, continuing without telemetry', err);
    }

    // Drain the API first so the last requests are included in the final batch.
    process.once('beforeExit', async () => {
        await sdk.shutdown().catch((err) => console.error('[otel] Shutdown error', err));
    });
}
