import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/server/firebase-auth', () => ({
	verifyFirebaseIdToken: vi.fn()
}));
vi.mock('$lib/server/session', () => ({
	createSessionCookie: vi.fn(),
	COOKIE_NAME: 'session',
	SESSION_DURATION_SECONDS: 3600
}));

import { verifyFirebaseIdToken } from '$lib/server/firebase-auth';
import { createSessionCookie } from '$lib/server/session';
import { POST } from '../../routes/api/session/+server';

function createEvent(json: () => Promise<unknown>) {
	return {
		request: { json },
		cookies: { set: vi.fn() }
	} as unknown as Parameters<typeof POST>[0];
}

describe('POST /api/session', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('creates a session for a valid token', async () => {
		vi.mocked(verifyFirebaseIdToken).mockResolvedValue({
			uid: 'user-1',
			email: 'user@example.com',
			name: 'User',
			provider: 'google.com'
		});
		vi.mocked(createSessionCookie).mockResolvedValue('session-cookie');
		const event = createEvent(async () => ({ idToken: 'valid-token' }));

		const response = await POST(event);

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ ok: true });
		expect(verifyFirebaseIdToken).toHaveBeenCalledWith('valid-token');
		expect(event.cookies.set).toHaveBeenCalledWith(
			'session',
			'session-cookie',
			expect.objectContaining({ path: '/', httpOnly: true })
		);
	});

	it('keeps the invalid request body response for invalid JSON', async () => {
		const event = createEvent(async () => {
			throw new SyntaxError('Invalid JSON');
		});

		await expect(POST(event)).rejects.toMatchObject({
			status: 400,
			body: { message: 'Invalid request body' }
		});
		expect(verifyFirebaseIdToken).not.toHaveBeenCalled();
	});

	it.each([
		['null', null, 'Invalid request body'],
		['string', 'token', 'idToken is required'],
		['array', [], 'idToken is required']
	])('rejects a %s body with the existing response', async (_label, body, message) => {
		const event = createEvent(async () => body);

		await expect(POST(event)).rejects.toMatchObject({
			status: 400,
			body: { message }
		});
		expect(verifyFirebaseIdToken).not.toHaveBeenCalled();
	});

	it('returns the existing unauthorized response for an invalid token', async () => {
		vi.mocked(verifyFirebaseIdToken).mockRejectedValue(new Error('Invalid token'));
		const event = createEvent(async () => ({ idToken: 'invalid-token' }));

		await expect(POST(event)).rejects.toMatchObject({
			status: 401,
			body: { message: 'Invalid or expired token' }
		});
	});
});
