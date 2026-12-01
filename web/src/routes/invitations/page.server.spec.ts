import { describe, expect, it, vi } from 'vitest';
import { actions, load } from './+page.server';

// 受信者ごとの承諾・辞退の許可・拒否は services/organization-invitation.spec.ts が網羅しているため、
// ここでは DB に届く前に止まる未認証と入力検証の分岐だけを確認する。

type TestSession = { uid: string; email: string } | null;
type LoadEvent = Parameters<typeof load>[0];
type ActionEvent = Parameters<typeof actions.accept>[0];

const SIGNED_IN_SESSION = { uid: 'invitee-auth', email: 'invitee@example.test' };

function databaseThatMustNotBeUsed() {
	return new Proxy(
		{},
		{
			get: vi.fn(() => {
				throw new Error('the database must not be used for this request');
			})
		}
	);
}

function loadEvent(session: TestSession): LoadEvent {
	// load はこのイベントスタブの locals と url だけを読む。
	return {
		locals: { session, db: databaseThatMustNotBeUsed() },
		url: new URL('https://example.test/invitations?from=mail')
	} as unknown as LoadEvent;
}

function actionEvent(session: TestSession, form: Record<string, string>): ActionEvent {
	const formData = new FormData();
	for (const [key, value] of Object.entries(form)) formData.set(key, value);
	// アクションはこのイベントスタブの request と locals だけを読む。
	return {
		request: new Request('https://example.test/invitations', { method: 'POST', body: formData }),
		locals: { session, db: databaseThatMustNotBeUsed() }
	} as unknown as ActionEvent;
}

describe('invitation inbox route boundaries', () => {
	it('redirects an unauthenticated request to login with the return path', async () => {
		await expect(load(loadEvent(null))).rejects.toMatchObject({
			status: 303,
			location: `/login?returnTo=${encodeURIComponent('/invitations?from=mail')}`
		});
	});

	it.each(['accept', 'decline'] as const)('rejects an unauthenticated %s', async (action) => {
		const result = await actions[action](actionEvent(null, { invitationId: '1' }));

		expect(result).toMatchObject({ status: 401, data: { error: '認証が必要です' } });
	});

	it.each([
		['accept', {}],
		['accept', { invitationId: '0' }],
		['accept', { invitationId: '1.5' }],
		['decline', { invitationId: '-3' }],
		['decline', { invitationId: 'abc' }]
	] as const)('rejects %s with the invalid invitation id %o', async (action, form) => {
		const result = await actions[action](actionEvent(SIGNED_IN_SESSION, form));

		expect(result).toMatchObject({ status: 400, data: { error: '無効な招待IDです' } });
	});
});
