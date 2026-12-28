import { getContractRouter, isContractProcedure } from '@orpc/contract';
import { z } from 'zod';

import { contract } from '@krak/contracts';

import { mapActions } from '@/lib/tracing';
import { traceRate } from '@/server/traceRate';

import type { NextApiRequest, NextApiResponse } from 'next';

export const config = { api: { bodyParser: { sizeLimit: '16kb' } } };

const actions = new Set([...Object.values(mapActions), 'map.search']);
const spanIdSchema = z.string().regex(/^(?!0{16})[a-f0-9]{16}$/);
const batch = z
    .array(
        z.strictObject({
            traceId: z.string().regex(/^(?!0{32})[a-f0-9]{32}$/),
            spanId: spanIdSchema,
            parentSpanId: spanIdSchema.optional(),
            name: z
                .string()
                .max(80)
                .refine(
                    (name) =>
                        actions.has(name) ||
                        name === 'meilisearch.multiSearch' ||
                        name === 'auth.request' ||
                        isContractProcedure(getContractRouter(contract, name.split('.'))),
                ),
            start: z.number().refine((start) => Math.abs(Date.now() - start) < 300_000),
            duration: z.number().min(0).max(120_000),
            error: z.boolean(),
            status: z.int().min(100).max(599).optional(),
        }),
    )
    .min(1)
    .max(32);

// Bound anonymous ingestion per web process even when the caller spoofs browser headers.
let minute = 0;
let remaining = 0;

export default async function traces(req: NextApiRequest, res: NextApiResponse) {
    if (req.method === 'GET') return res.json(traceRate());
    const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
    if (!endpoint || !traceRate()) return res.status(404).end();
    if (req.method !== 'POST') return res.status(405).end();
    const { origin, host } = req.headers;
    if (
        !host ||
        (origin !== `https://${host}` && origin !== `http://${host}`) ||
        (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')
    ) {
        return res.status(403).end();
    }
    const result = batch.safeParse(req.body);
    if (!result.success) return res.status(400).end();
    const current = Math.floor(Date.now() / 60_000);
    if (current !== minute) {
        minute = current;
        remaining = 600;
    }
    if (remaining < result.data.length) return res.status(429).end();
    remaining -= result.data.length;

    // Construct OTLP from the small allowlist above. Never forward arbitrary resources, attributes or headers.
    const spans = result.data.map(({ traceId, spanId, parentSpanId, name, start, duration, error, status }) => ({
        traceId,
        spanId,
        parentSpanId,
        name,
        kind: actions.has(name) ? 1 : 3,
        startTimeUnixNano: String(Math.round(start * 1e6)),
        endTimeUnixNano: String(Math.round((start + duration) * 1e6)),
        status: { code: error ? 2 : 0 },
        attributes:
            name === 'meilisearch.multiSearch'
                ? [{ key: 'db.system.name', value: { stringValue: 'meilisearch' } }]
                : status
                  ? [{ key: 'http.response.status_code', value: { intValue: String(status) } }]
                  : [],
    }));
    const resource = {
        attributes: [
            { key: 'service.name', value: { stringValue: 'krak-browser' } },
            {
                key: 'deployment.environment.name',
                value: { stringValue: process.env.OTEL_ENVIRONMENT ?? process.env.NODE_ENV },
            },
        ],
    };
    try {
        const response = await fetch(`${endpoint.replace(/\/+$/, '')}/v1/traces`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
                resourceSpans: [{ resource, scopeSpans: [{ scope: { name: 'krak-web' }, spans }] }],
            }),
            redirect: 'error',
            signal: AbortSignal.timeout(3000),
        });
        await response.body?.cancel();
        return res.status(response.ok ? 204 : 502).end();
    } catch {
        return res.status(502).end();
    }
}
