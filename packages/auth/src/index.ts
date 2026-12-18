import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { APIError } from 'better-auth/api';
import { admin, username } from 'better-auth/plugins';

import type { PrismaClient } from '@krak/prisma';

import { isDisposableEmail } from './disposableEmail';

type SendAuthEmailData = {
    user: { email: string; name: string };
    url: string;
    token: string;
};

type CreateAuthOptions = {
    baseURL?: string;
    sendResetPassword?: (data: SendAuthEmailData, request?: Request) => Promise<void>;
    sendVerificationEmail?: (data: SendAuthEmailData, request?: Request) => Promise<void>;
};

export const createAuth = (prisma: PrismaClient, options?: CreateAuthOptions) =>
    betterAuth({
        baseURL: options?.baseURL,
        trustedOrigins: ['*.skatekrak.com'],
        database: prismaAdapter(prisma, {
            provider: 'postgresql',
        }),
        databaseHooks: {
            user: {
                create: {
                    async before(user) {
                        if (isDisposableEmail(user.email)) {
                            throw new APIError('BAD_REQUEST', {
                                message: 'Disposable email addresses are not allowed, please use your real email',
                            });
                        }
                    },
                    async after(user) {
                        await prisma.profile.create({
                            data: {
                                userId: user.id,
                            },
                        });
                    },
                },
            },
        },
        emailAndPassword: {
            enabled: true,
            sendResetPassword: options?.sendResetPassword,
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
            }),
        ],
    });

export type Auth = ReturnType<typeof createAuth>;
