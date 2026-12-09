import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import { eq } from 'drizzle-orm';
import { createDb, type DbClient } from '#lib/server/db/index.js';
import { applyLocalD1Migrations } from '#lib/server/db/local-d1-migrations.js';
import { authUser, organization, organizationInvitation, user } from '#lib/server/db/schema.js';
import { actions, load } from './+page.server';

// ロール別の許可・拒否は services/organization-invitation.spec.ts が網羅しているため、
// ここではそこにない未認証・組織なし・除名済みの実行者・入力検証の分岐だけを確認する。

type TestSession = { uid: string; email: string } | null;
type LoadEvent = Parameters<typeof load>[0];
type ActionEvent = Parameters<typeof actions.create>[0];

vi.mock('#lib/server/runtime-environment.js', () => ({
	getRuntimeEnvironment: () => ({}),
	getDatabaseBinding: () => undefined
}));

describe('organization invitation management route boundaries with local D1', () => {
	let dispose: (() => Promise<void>) | undefined;
	let db: DbClient;
	let sequence = 0;

	beforeAll(async () => {
		const platform = await getPlatformProxy<{ DB: D1Database }>({
			configPath: resolve(process.cwd(), 'wrangler.jsonc'),
			persist: false,
			remoteBindings: false
		});
		dispose = platform.dispose;
		db = createDb(platform.env.DB);
		await applyLocalD1Migrations(platform.env.DB);
	});

	afterAll(async () => {
		await dispose?.();
	});

	async function createOrganizationWithOwner() {
		sequence += 1;
		const slug = `invitation-route-${sequence}`;
		const [createdOrganization] = await db
			.insert(organization)
			.values({ name: `${slug} organization`, slug })
			.returning({ id: organization.id });
		const authUserId = `${slug}-owner-auth`;
		const email = `${slug}-owner@example.test`;
		await db.insert(authUser).values({
			id: authUserId,
			name: authUserId,
			email,
			emailVerified: true,
			createdAt: new Date(),
			updatedAt: new Date()
		});
		await db.insert(user).values({
			name: 'Owner',
			email,
			userType: 'corporate',
			role: 'owner',
			organizationId: createdOrganization.id,
			authUserId
		});
		return {
			id: createdOrganization.id,
			slug,
			ownerAuthUserId: authUserId,
			ownerSession: { uid: authUserId, email }
		};
	}

	function pageUrl(slug: string) {
		return `https://example.test/organizations/${slug}/invitations`;
	}

	function loadEvent(session: TestSession, slug: string): LoadEvent {
		// load はこのイベントスタブの params、locals、url だけを読む。
		return {
			params: { slug },
			locals: { session, db },
			url: new URL(pageUrl(slug))
		} as unknown as LoadEvent;
	}

	function actionEvent(session: TestSession, slug: string, form: Record<string, string>) {
		const formData = new FormData();
		for (const [key, value] of Object.entries(form)) formData.set(key, value);
		// アクションはこのイベントスタブの request、params、locals だけを読む。
		return {
			request: new Request(pageUrl(slug), { method: 'POST', body: formData }),
			params: { slug },
			locals: { session, db }
		} as unknown as ActionEvent;
	}

	async function countInvitations(organizationId: number) {
		const rows = await db
			.select({ id: organizationInvitation.id })
			.from(organizationInvitation)
			.where(eq(organizationInvitation.organizationId, organizationId));
		return rows.length;
	}

	describe('load', () => {
		it('redirects an unauthenticated request to login with the return path', async () => {
			const org = await createOrganizationWithOwner();

			await expect(load(loadEvent(null, org.slug))).rejects.toMatchObject({
				status: 303,
				location: `/login?returnTo=${encodeURIComponent(`/organizations/${org.slug}/invitations`)}`
			});
		});

		it('responds 404 for an organization that does not exist', async () => {
			const org = await createOrganizationWithOwner();

			await expect(load(loadEvent(org.ownerSession, 'missing-organization'))).rejects.toMatchObject(
				{ status: 404 }
			);
		});
	});

	describe('create', () => {
		it('rejects an organization that does not exist', async () => {
			const org = await createOrganizationWithOwner();

			const result = await actions.create(
				actionEvent(org.ownerSession, 'missing-organization', {
					email: 'invitee@example.test',
					role: 'member'
				})
			);

			expect(result).toMatchObject({ status: 404 });
		});

		it.each([
			[{ email: 'not-an-email', role: 'member' }, '有効なメールアドレスを入力してください'],
			[{ role: 'member' }, '有効なメールアドレスを入力してください'],
			[{ email: 'invitee@example.test', role: 'superuser' }, '無効な権限です'],
			[{ email: 'invitee@example.test' }, '無効な権限です']
		])('rejects the invalid input %o without creating an invitation', async (form, message) => {
			const org = await createOrganizationWithOwner();

			const result = await actions.create(actionEvent(org.ownerSession, org.slug, form));

			expect(result).toMatchObject({ status: 400, data: { error: message } });
			expect(await countInvitations(org.id)).toBe(0);
		});
	});

	describe('revoke', () => {
		it('rejects an unauthenticated request and an organization that does not exist', async () => {
			const org = await createOrganizationWithOwner();

			expect(
				await actions.revoke(actionEvent(null, org.slug, { invitationId: '1' }))
			).toMatchObject({ status: 401 });
			expect(
				await actions.revoke(
					actionEvent(org.ownerSession, 'missing-organization', { invitationId: '1' })
				)
			).toMatchObject({ status: 404 });
		});

		it.each<Record<string, string>>([{}, { invitationId: '0' }, { invitationId: 'abc' }])(
			'rejects the invalid invitation id %o',
			async (form) => {
				const org = await createOrganizationWithOwner();

				const result = await actions.revoke(actionEvent(org.ownerSession, org.slug, form));

				expect(result).toMatchObject({ status: 400, data: { error: '無効な招待IDです' } });
			}
		);
	});

	describe('removed executor', () => {
		it('rejects a removed owner whose session is still valid', async () => {
			const org = await createOrganizationWithOwner();
			await db
				.update(user)
				.set({ deletedAt: new Date() })
				.where(eq(user.authUserId, org.ownerAuthUserId));

			await expect(load(loadEvent(org.ownerSession, org.slug))).rejects.toMatchObject({
				status: 403
			});
			expect(
				await actions.create(
					actionEvent(org.ownerSession, org.slug, {
						email: 'invitee@example.test',
						role: 'member'
					})
				)
			).toMatchObject({ status: 403 });
			expect(
				await actions.revoke(actionEvent(org.ownerSession, org.slug, { invitationId: '1' }))
			).toMatchObject({ status: 403 });
			expect(await countInvitations(org.id)).toBe(0);
		});
	});
});
