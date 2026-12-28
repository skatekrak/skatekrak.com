import { createClient } from '@krak/auth/client';

import { apiUrl, fetchApi } from './tracing';

const authClient = createClient(apiUrl, {
    customFetchImpl: (input, init) => fetchApi(new Request(input, init), {}, 'auth.request'),
});

export const { signIn, signUp, signOut, useSession, requestPasswordReset, resetPassword, sendVerificationEmail } =
    authClient;
