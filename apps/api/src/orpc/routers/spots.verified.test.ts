import { createRouterClient } from '@orpc/server';
import { expect, test } from 'bun:test';
import pino from 'pino';

import type { Auth } from '@krak/auth';
import type { PrismaClient } from '@krak/prisma';
import { Types } from '@krak/types';

import { type AuthSession, authed, os, verified } from '../base';

// Same middleware chain as the real create procedures, with a stub handler (spots.ts needs the full env)
const create = os.spots.create
    .use(authed)
    .use(verified)
    .handler(() => {
        throw new Error('reached handler');
    });

function client(emailVerified: boolean) {
    return createRouterClient(
        { create },
        {
            context: {
                headers: new Headers(),
                log: pino({ enabled: false }),
                prisma: {} as PrismaClient,
                session: { user: { id: 'user', emailVerified } } as AuthSession,
                auth: {} as Auth,
            },
        },
    );
}

const input = { name: 'Spot', latitude: 0, longitude: 0, type: Types.Street, indoor: false };

test('unverified users cannot create resources', async () => {
    await expect(client(false).create(input)).rejects.toMatchObject({ code: 'FORBIDDEN' });
});

test('verified users pass the email gate', async () => {
    await expect(client(true).create(input)).rejects.toThrow('reached handler');
});
