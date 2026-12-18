import { expect, test } from 'bun:test';

import { isDisposableEmail } from './disposableEmail';

test('flags throwaway domains, including subdomains and odd casing', () => {
    expect(isDisposableEmail('kid@mailinator.com')).toBe(true);
    expect(isDisposableEmail('Kid@GuerrillaMailBlock.com ')).toBe(true);
    expect(isDisposableEmail('kid@inbox.mailinator.com')).toBe(true);
});

test('lets real domains through', () => {
    expect(isDisposableEmail('kid@gmail.com')).toBe(false);
    expect(isDisposableEmail('kid@notmailinator.com')).toBe(false);
});
