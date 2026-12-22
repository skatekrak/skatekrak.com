import { betterAuth, type BetterAuthOptions } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { APIError } from 'better-auth/api';
import { admin, username } from 'better-auth/plugins';
import { adminAc, userAc } from 'better-auth/plugins/admin/access';

import type { PrismaClient } from '@krak/prisma';

import { isDisposableEmail } from './disposableEmail';

type SendAuthEmailData = {
    user: { email: string; name: string };
    url: string;
    token: string;
};

type CreateAuthOptions = {
    baseURL?: string;
    logger?: BetterAuthOptions['logger'];
    sendResetPassword?: (data: SendAuthEmailData, request?: Request) => Promise<void>;
    sendVerificationEmail?: (data: SendAuthEmailData, request?: Request) => Promise<void>;
    onPasswordReset?: (data: { user: { id: string } }) => Promise<void>;
    onUserChange?: (action: 'created' | 'updated' | 'deleted', userId: string, actorId?: string) => void;
    onSessionChange?: (
        action: 'created' | 'deleted',
        session: { id: string; userId: string; impersonatedBy?: unknown },
        route?: string,
    ) => void;
};

export const createAuth = (prisma: PrismaClient, options?: CreateAuthOptions) =>
    betterAuth({
        baseURL: options?.baseURL,
        logger: options?.logger,
        trustedOrigins: ['*.skatekrak.com'],
        database: prismaAdapter(prisma, {
            provider: 'postgresql',
        }),
        databaseHooks: {
            session: {
                create: {
                    async after({ id, userId, impersonatedBy }, ctx) {
                        options?.onSessionChange?.('created', { id, userId, impersonatedBy }, ctx?.path);
                    },
                },
                delete: {
                    async after({ id, userId, impersonatedBy }, ctx) {
                        options?.onSessionChange?.('deleted', { id, userId, impersonatedBy }, ctx?.path);
                    },
                },
            },
            user: {
                create: {
                    async before(user) {
                        if (isDisposableEmail(user.email)) {
                            throw new APIError('BAD_REQUEST', {
                                message: 'Disposable email addresses are not allowed, please use your real email',
                            });
                        }
                    },
                    async after(user, ctx) {
                        await prisma.profile.create({
                            data: {
                                userId: user.id,
                            },
                        });
                        options?.onUserChange?.('created', user.id, ctx?.context.session?.user.id);
                    },
                },
                update: {
                    async after(user, ctx) {
                        options?.onUserChange?.('updated', user.id, ctx?.context.session?.user.id);
                    },
                },
                delete: {
                    async after(user, ctx) {
                        options?.onUserChange?.('deleted', user.id, ctx?.context.session?.user.id);
                    },
                },
            },
        },
        emailAndPassword: {
            enabled: true,
            sendResetPassword: options?.sendResetPassword,
            onPasswordReset: options?.onPasswordReset,
            password: {
                hash: (password) => Bun.password.hash(password, 'bcrypt'),
                verify: ({ password, hash: storedHash }) => Bun.password.verify(password, storedHash, 'bcrypt'),
            },
        },
        emailVerification: {
            sendVerificationEmail: options?.sendVerificationEmail,
            sendOnSignUp: true,
            autoSignInAfterVerification: true,
            expiresIn: 60 * 60 * 24,
        },
        user: {
            modelName: 'User',
        },
        session: {
            modelName: 'Session',
        },
        account: {
            modelName: 'Account',
        },
        verification: {
            modelName: 'Verification',
        },
        plugins: [
            username({
                minUsernameLength: 1,
            }),
            admin({
                defaultRole: 'USER',
                adminRoles: ['ADMIN'],
                // Our roles are uppercase; the plugin's default access map only knows lowercase 'admin'/'user'
                roles: { ADMIN: adminAc, MODERATOR: userAc, USER: userAc },
            }),
        ],
    });

export type Auth = ReturnType<typeof createAuth>;
