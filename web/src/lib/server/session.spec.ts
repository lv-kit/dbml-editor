import { describe, expect, it, vi } from 'vitest';

vi.mock('./runtime-environment', () => ({
	getRuntimeEnvironment: () => ({
		BETTER_AUTH_SECRET: 'test-secret-that-is-longer-than-thirty-two-characters'
	})
}));

import { createPendingOrganizationCookie, readPendingOrganizationCookie } from './session';

const pendingOrganization = { name: 'Example organization', slug: 'example-organization' };

describe('pending organization cookie', () => {
	it('returns the organization details for the same user', async () => {
		const cookie = await createPendingOrganizationCookie({ uid: 'uid-1', ...pendingOrganization });

		expect(await readPendingOrganizationCookie(cookie, 'uid-1')).toEqual(pendingOrganization);
	});

	it('rejects a cookie for another user', async () => {
		const cookie = await createPendingOrganizationCookie({ uid: 'uid-1', ...pendingOrganization });

		expect(await readPendingOrganizationCookie(cookie, 'uid-2')).toBeNull();
	});

	it('rejects a tampered cookie', async () => {
		const cookie = await createPendingOrganizationCookie({ uid: 'uid-1', ...pendingOrganization });

		expect(await readPendingOrganizationCookie(`${cookie}tampered`, 'uid-1')).toBeNull();
	});
});
