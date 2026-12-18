import { createPinoLogger } from '@bogeychan/elysia-logger';
import { cors } from '@elysiajs/cors';
import { cron } from '@elysiajs/cron';
import { onError } from '@orpc/server';
import { RPCHandler } from '@orpc/server/fetch';
import { PrismaPg } from '@prisma/adapter-pg';
import { endOfWeek, startOfWeek, sub } from 'date-fns';
import { Elysia } from 'elysia';
import pino from 'pino';

import { createAuth } from '@krak/auth';
import { PrismaClient } from '@krak/prisma';

import { env } from './env';
import { sendEmail } from './helpers/mail';
import { otelLogStream } from './lib/otelLogStream';
import { router } from './orpc/router';

import type { AuthSession } from './orpc/base';

const streams: pino.StreamEntry[] = [{ stream: process.stdout }];

if (env.OTEL_EXPORTER_OTLP_ENDPOINT) {
    streams.push({ stream: otelLogStream() });
}

const log = createPinoLogger({ stream: pino.multistream(streams) });

const adapter = new PrismaPg({ connectionString: env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });
const auth = createAuth(prisma, {
    baseURL: env.BETTER_AUTH_BASE_URL,
    sendResetPassword: async ({ user, url }) => {
        sendEmail({
            from: `"${env.MAIL_FROM_NAME}" <${env.MAIL_FROM_EMAIL}>`,
            to: user.email,
            subject: 'Krak password reset',
            html:
                `You are receiving this because you (or someone else) have requested the reset of the password for your account.<br/><br/>` +
                'Please click on the following link, or paste this into your browser to complete the process:<br/><br/>' +
                `<a href="${url}">${url}</a><br/><br/>` +
                'Be aware that the link is only active for <strong>1 hour</strong><br/><br/>' +
                'If you did not request this, please ignore this email and your password will remain unchanged.',
        });
    },
    sendVerificationEmail: async ({ user, url }) => {
        sendEmail({
            from: `"${env.MAIL_FROM_NAME}" <${env.MAIL_FROM_EMAIL}>`,
            to: user.email,
            subject: 'Confirm your Krak account',
            html:
                'Welcome to Krak! Please confirm your email address by clicking on the following link, or paste this into your browser:<br/><br/>' +
                `<a href="${url}">${url}</a><br/><br/>` +
                'Be aware that the link is only active for <strong>24 hours</strong><br/><br/>' +
                'If you did not create an account, please ignore this email.',
        }).catch((error) => console.error(error));
    },
});

const handler = new RPCHandler(router, {
    interceptors: [
        onError((error) => {
            console.error(error);
        }),
    ],
});

const app = new Elysia()
    .use(log.into())
    .use(
        cron({
            name: 'weekly stats',
            pattern: '0 8 * * 1',
            async run() {
                const lastWeekDay = sub(new Date(), { weeks: 1 });
                const from = startOfWeek(lastWeekDay, { weekStartsOn: 1 });
                const to = endOfWeek(lastWeekDay, { weekStartsOn: 1 });

                try {
                    const [spots, media] = await Promise.all([
                        prisma.spot.count({
                            where: { createdAt: { gte: from, lt: to } },
                        }),
                        prisma.media.count({
                            where: { createdAt: { gte: from, lt: to } },
                        }),
                    ]);

                    await fetch(env.DISCORD_HOOK_URL, {
                        method: 'POST',
                        body: JSON.stringify({
                            content: `**Last week stats 📈**\nspot: ${spots}\nmedia: ${media}`,
                        }),
                    });
                } catch (err) {
                    console.error('Error fetching weekly stats', err);
                }
            },
        }),
    )
    .use(cors({ origin: /(\w+\.)?skatekrak\.com$/, credentials: true }))
    .mount(auth.handler)
    .all(
        '/rpc/*',
        async ({ request }: { request: Request }) => {
            const session = (await auth.api.getSession({
                headers: request.headers,
            })) as AuthSession;

            const { response } = await handler.handle(request, {
                prefix: '/rpc',
                context: {
                    headers: request.headers,
                    prisma,
                    session,
                    auth,
                },
            });

            return response ?? new Response('Not Found', { status: 404 });
        },
        { parse: 'none' },
    )
    .get('/', () => ({ message: 'krak-api' }));

app.listen(env.PORT);
console.log(`Server running on :${env.PORT}`);
