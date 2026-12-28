export function traceRate() {
    if (!process.env.OTEL_EXPORTER_OTLP_ENDPOINT) return 0;
    const rate = Number(process.env.OTEL_TRACES_SAMPLER_ARG ?? '0.1');
    return rate >= 0 && rate <= 1 ? rate : 0;
}
