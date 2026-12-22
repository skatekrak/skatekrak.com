import { type LogAttributes, logs, SeverityNumber } from '@opentelemetry/api-logs';
import { Writable } from 'node:stream';

const pinoLevelToSeverity: Record<number, SeverityNumber> = {
    10: SeverityNumber.TRACE,
    20: SeverityNumber.DEBUG,
    30: SeverityNumber.INFO,
    40: SeverityNumber.WARN,
    50: SeverityNumber.ERROR,
    60: SeverityNumber.FATAL,
};

/** Pino fields that are handled separately and should not appear in attributes. */
const skipKeys = new Set(['level', 'time', 'msg', 'pid', 'hostname']);

/**
 * Flatten a pino JSON record into OTel-compatible flat attributes.
 * Nested objects are expanded with dot-separated keys (e.g. `request.method`).
 * Values that aren't primitives or arrays of primitives are JSON-stringified.
 */
function flattenAttributes(obj: Record<string, unknown>, prefix = ''): LogAttributes {
    const attrs: LogAttributes = {};

    for (const [key, value] of Object.entries(obj)) {
        if (!prefix && skipKeys.has(key)) continue;

        const fullKey = prefix ? `${prefix}.${key}` : key;

        if (value == null) continue;

        if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
            attrs[fullKey] = value;
        } else if (Array.isArray(value) && value.every((v) => typeof v === 'string' || typeof v === 'number')) {
            attrs[fullKey] = value;
        } else if (typeof value === 'object' && !Array.isArray(value)) {
            Object.assign(attrs, flattenAttributes(value as Record<string, unknown>, fullKey));
        } else {
            attrs[fullKey] = JSON.stringify(value);
        }
    }

    return attrs;
}

/**
 * Returns a writable stream that forwards pino JSON log lines to the
 * OpenTelemetry LoggerProvider (set up by instrumentation.ts).
 *
 * Runs in the main thread — no worker threads / thread-stream needed.
 */
export function otelLogStream(): Writable {
    const logger = logs.getLogger('pino');

    return new Writable({
        write(chunk: Buffer, _encoding, callback) {
            try {
                const record = JSON.parse(chunk.toString());
                const severity = pinoLevelToSeverity[record.level] ?? SeverityNumber.INFO;
                logger.emit({
                    severityNumber: severity,
                    severityText: SeverityNumber[severity],
                    eventName: record['event.name'],
                    body: record.msg || record['event.name'] || 'API log',
                    attributes: flattenAttributes(record),
                    timestamp: record.time,
                });
            } catch {
                console.error('[otel] Failed to forward a log record');
            }
            callback();
        },
    });
}
