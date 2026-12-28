import { createPinoLogger } from '@bogeychan/elysia-logger';
import { cors } from '@elysiajs/cors';
import { cron } from '@elysiajs/cron';
import { trace } from '@opentelemetry/api';
import { onError } from '@orpc/server';
import { RPCHandler } from '@orpc/server/fetch';
import { PrismaPg } from '@prisma/adapter-pg';
import { endOfWeek, startOfWeek, sub } from 'date-fns';
import { Elysia } from 'elysia';
import { AsyncLocalStorage } from 'node:async_hooks';
import pino from 'pino';

import { createAuth } from '@krak/auth';
import { PrismaClient } from '@krak/prisma';

import { env } from './env';
import { sendEmail } from './helpers/mail';
import { errorFields, requestLogging, sessionFields } from './lib/logging';
import { otelLogStream } from './lib/otelLogStream';
import { traceRequest } from './lib/tracing';
import { router } from './orpc/router';

import type { AuthSession } from './orpc/base';

const streams: pino.StreamEntry[] = [{ stream: process.stdout }];

if (env.OTEL_EXPORTER_OTLP_ENDPOINT) {
    streams.push({ stream: otelLogStream() });
}

const logger = createPinoLogger({ stream: pino.multistream(streams) });
const authRequest = new AsyncLocalStorage<pino.Logger>();
const authLog = () => authRequest.getStore() ?? logger;
const authErrorCodes = new Map<string, string>();

const adapter = new PrismaPg({ connectionString: env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });
const auth = createAuth(prisma, {
    baseURL: env.BETTER_AUTH_BASE_URL,
    logger: {
        log(level, message, ...details) {
            // Only forward known messages. Better Auth's free text and arguments can contain email addresses or tokens.
            const code = authErrorCodes.get(message);
            const error = [message, ...details].find((value) => value instanceof Error);
            let body = code ? `Better Auth: ${message}` : `Better Auth ${level}`;
            if (
                typeof message === 'string' &&
                message.startsWith('Rate limiting skipped: could not determine client IP')
            ) {
                body = 'Better Auth skipped rate limiting: client IP unavailable';
            }
            authLog()[level](
                { 'event.name': 'auth.diagnostic', 'error.code': code, 'error.type': error?.constructor.name },
                body,
            );
        },
    },
    onSessionChange(action, session, route) {
        authLog().info(
            { 'event.name': `auth.session.${action}`, 'auth.route': route, ...sessionFields(session) },
            `Auth session ${action}`,
        );
    },
    onUserChange(action, userId, actorId) {
        authLog().info(
            { 'event.name': `auth.user.${action}`, 'user.id': actorId, 'target.user.id': userId },
            `Auth user ${action}`,
        );
    },
    async onPasswordReset({ user }) {
        authLog().info({ 'event.name': 'auth.password.reset', 'user.id': user.id }, 'Password reset completed');
    },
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
        }).catch((error) => authLog().error(errorFields(error), 'Password reset email failed'));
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
        }).catch((error) => authLog().error(errorFields(error), 'Verification email failed'));
    },
});
for (const { message, code } of Object.values(auth.$ERROR_CODES)) authErrorCodes.set(message, code);

const handler = new RPCHandler(router, {
    clientInterceptors: [
        ({ context, path, next }) => {
            const method = path.join('.');
            trace.getActiveSpan()?.updateName(method).setAttributes({ 'rpc.system': 'orpc', 'rpc.method': method });
            context.log.setBindings({ 'rpc.method': method });
            return next();
        },
    ],
    interceptors: [
        onError((error, { context }) => {
            const fields = errorFields(error);
            trace.getActiveSpan()?.setAttributes(fields);
            context.log.setBindings(fields);
        }),
    ],
});

const authRoutes = new Set(Object.values(auth.api).map(({ path }) => `/api/auth${path}`));

const app = new Elysia()
    .wrap((next) => (env.OTEL_EXPORTER_OTLP_ENDPOINT ? traceRequest(next) : next))
    .use(requestLogging(logger, authRoutes))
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

                    const response = await fetch(env.DISCORD_HOOK_URL, {
                        method: 'POST',
                        body: JSON.stringify({
                            content: `**Last week stats 📈**\nspot: ${spots}\nmedia: ${media}`,
                        }),
                    });
                    if (!response.ok) {
                        logger.error({ 'upstream.status': response.status }, 'Weekly stats delivery failed');
                    }
                } catch (err) {
                    logger.error(errorFields(err), 'Weekly stats failed');
                }
            },
        }),
    )
    .use(cors({ origin: /(\w+\.)?skatekrak\.com$/, credentials: true }))
    .all('/*', ({ request, log }) => authRequest.run(log, auth.handler, request), { parse: 'none' })
    .all(
        '/rpc/*',
        async ({ request, log }) => {
            const session = (await auth.api.getSession({
                headers: request.headers,
            })) as AuthSession;
            if (session) log.setBindings(sessionFields(session.session));

            const { response } = await handler.handle(request, {
                prefix: '/rpc',
                context: {
                    headers: request.headers,
                    log,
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

const { rateLimit } = await auth.$context;
app.listen(env.PORT);
logger.info(
    { 'event.name': 'api.started', 'server.port': env.PORT, 'auth.rate_limit.enabled': rateLimit.enabled },
    'API listening',
);
// Bun can inline process.env.NODE_ENV at build time, while the container sets it at runtime.
if (Bun.env.NODE_ENV === 'production' && !rateLimit.enabled) {
    logger.warn(
        { 'event.name': 'auth.diagnostic', 'build.node_env': process.env.NODE_ENV },
        'Better Auth rate limiting is disabled in production',
    );
}

async function shutdown() {
    app.store.cron['weekly stats'].stop();
    await app.stop();
    await prisma.$disconnect();
    logger.info({ 'event.name': 'api.stopped' }, 'API stopped');
}

process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
