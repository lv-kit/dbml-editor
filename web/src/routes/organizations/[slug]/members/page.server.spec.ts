import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import { eq } from 'drizzle-orm';
import { createDb, type DbClient } from '#lib/server/db/index.js';
import { applyLocalD1Migrations } from '#lib/server/db/local-d1-migrations.js';
import { authUser, organization, user } from '#lib/server/db/schema.js';
import { actions, load } from './+page.server';

type TestSession = { uid: string; email: string } | null;
type MemberRole = 'owner' | 'admin' | 'member';
type LoadEvent = Parameters<typeof load>[0];
type ActionEvent = Parameters<typeof actions.add>[0];

describe('organization member management routes with local D1', () => {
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

	function nextLabel(label: string) {
		sequence += 1;
		return `${label}-${sequence}`;
	}

	async function createUser(role: MemberRole, organizationId: number | null) {
		const label = nextLabel(`members-${role}`);
		const authUserId = `${label}-auth`;
		const email = `${label}@example.test`;
		await db.insert(authUser).values({
			id: authUserId,
			name: label,
			email,
			emailVerified: true,
			createdAt: new Date(),
			updatedAt: new Date()
		});
		const [created] = await db
			.insert(user)
			.values({
				name: label,
				email,
				userType: organizationId ? 'corporate' : 'personal',
				role,
				organizationId,
				authUserId
			})
			.returning({ id: user.id });
		return { id: created.id, email, session: { uid: authUserId, email } };
	}

	async function createOrganization() {
		const slug = nextLabel('members-org');
		const [created] = await db
			.insert(organization)
			.values({ name: `${slug} organization`, slug })
			.returning({ id: organization.id, slug: organization.slug });
		const owner = await createUser('owner', created.id);
		const admin = await createUser('admin', created.id);
		const member = await createUser('member', created.id);
		return { id: created.id, slug: created.slug, owner, admin, member };
	}

	function loadEvent(session: TestSession, slug: string): LoadEvent {
		// load はこのイベントスタブの params、locals、url だけを読む。
		return {
			params: { slug },
			locals: { session, db },
			url: new URL(`https://example.test/organizations/${slug}/members`)
		} as unknown as LoadEvent;
	}

	function actionEvent(session: TestSession, slug: string, form: Record<string, string>) {
		const formData = new FormData();
		for (const [key, value] of Object.entries(form)) formData.set(key, value);
		// アクションはこのイベントスタブの request、params、locals だけを読む。
		return {
			request: new Request(`https://example.test/organizations/${slug}/members`, {
				method: 'POST',
				body: formData
			}),
			params: { slug },
			locals: { session, db }
		} as unknown as ActionEvent;
	}

	async function readUser(userId: number) {
		const [row] = await db
			.select({ role: user.role, deletedAt: user.deletedAt })
			.from(user)
			.where(eq(user.id, userId));
		return row;
	}

	async function countUsersByEmail(email: string) {
		const rows = await db.select({ id: user.id }).from(user).where(eq(user.email, email));
		return rows.length;
	}

	describe('load', () => {
		it.each(['owner', 'admin', 'member'] as const)(
			'lists the members to the %s of the organization',
			async (role) => {
				const org = await createOrganization();

				const result = await load(loadEvent(org[role].session, org.slug));

				expect(result).toMatchObject({ org: { id: org.id }, currentUser: { id: org[role].id } });
				expect(result).toMatchObject({
					members: expect.arrayContaining([
						expect.objectContaining({ id: org.owner.id }),
						expect.objectContaining({ id: org.admin.id }),
						expect.objectContaining({ id: org.member.id })
					])
				});
				expect(result).toHaveProperty('members.length', 3);
			}
		);

		it('rejects the owner of another organization and an unaffiliated user', async () => {
			const org = await createOrganization();
			const otherOrg = await createOrganization();
			const unaffiliated = await createUser('member', null);

			await expect(load(loadEvent(otherOrg.owner.session, org.slug))).rejects.toMatchObject({
				status: 403
			});
			await expect(load(loadEvent(unaffiliated.session, org.slug))).rejects.toMatchObject({
				status: 403
			});
		});

		it('redirects an unauthenticated request to login with the return path', async () => {
			const org = await createOrganization();

			await expect(load(loadEvent(null, org.slug))).rejects.toMatchObject({
				status: 303,
				location: `/login?returnTo=${encodeURIComponent(`/organizations/${org.slug}/members`)}`
			});
		});

		it('returns no members for an organization that does not exist', async () => {
			const org = await createOrganization();

			const result = await load(loadEvent(org.owner.session, 'missing-organization'));

			expect(result).toEqual({
				error: '組織が見つかりません',
				org: null,
				members: [],
				currentUser: null
			});
		});
	});

	describe('add', () => {
		function addForm(email: string, role = 'member') {
			return { name: 'New member', email, role };
		}

		it.each(['owner', 'admin'] as const)('lets the %s add a member', async (role) => {
			const org = await createOrganization();
			const email = `${nextLabel('added')}@example.test`;

			const result = await actions.add(actionEvent(org[role].session, org.slug, addForm(email)));

			expect(result).toEqual({ success: true });
			const [added] = await db
				.select({ role: user.role, organizationId: user.organizationId })
				.from(user)
				.where(eq(user.email, email));
			expect(added).toEqual({ role: 'member', organizationId: org.id });
		});

		it('rejects a member, the owner of another organization, and an unaffiliated user', async () => {
			const org = await createOrganization();
			const otherOrg = await createOrganization();
			const unaffiliated = await createUser('member', null);
			const email = `${nextLabel('rejected')}@example.test`;

			for (const session of [org.member.session, otherOrg.owner.session, unaffiliated.session]) {
				expect(await actions.add(actionEvent(session, org.slug, addForm(email)))).toMatchObject({
					status: 403,
					data: { error: 'メンバーを管理する権限がありません' }
				});
			}
			expect(await countUsersByEmail(email)).toBe(0);
		});

		it.each(['admin', 'owner'])(
			'rejects adding a user directly as %s before mailbox verification',
			async (role) => {
				const org = await createOrganization();
				const email = `${nextLabel('privileged')}@example.test`;

				const result = await actions.add(
					actionEvent(org.owner.session, org.slug, addForm(email, role))
				);

				expect(result).toMatchObject({ status: 403 });
				expect(await countUsersByEmail(email)).toBe(0);
			}
		);

		it('rejects an unauthenticated request and an organization that does not exist', async () => {
			const org = await createOrganization();
			const email = `${nextLabel('missing')}@example.test`;

			expect(await actions.add(actionEvent(null, org.slug, addForm(email)))).toMatchObject({
				status: 401
			});
			expect(
				await actions.add(actionEvent(org.owner.session, 'missing-organization', addForm(email)))
			).toMatchObject({ status: 404 });
			expect(await countUsersByEmail(email)).toBe(0);
		});

		it('rejects a missing name and an invalid email', async () => {
			const org = await createOrganization();

			expect(
				await actions.add(
					actionEvent(org.owner.session, org.slug, {
						name: ' ',
						email: 'valid@example.test',
						role: 'member'
					})
				)
			).toMatchObject({ status: 400, data: { error: '名前を入力してください' } });
			expect(
				await actions.add(
					actionEvent(org.owner.session, org.slug, {
						name: 'Name',
						email: 'not-an-email',
						role: 'member'
					})
				)
			).toMatchObject({ status: 400, data: { error: '有効なメールアドレスを入力してください' } });
		});
	});

	describe('updateRole', () => {
		it('lets the owner promote a verified member to admin', async () => {
			const org = await createOrganization();

			const result = await actions.updateRole(
				actionEvent(org.owner.session, org.slug, {
					targetUserId: String(org.member.id),
					role: 'admin'
				})
			);

			expect(result).toEqual({ success: true });
			expect((await readUser(org.member.id)).role).toBe('admin');
		});

		it('rejects an admin changing another admin and promoting a member to owner', async () => {
			const org = await createOrganization();
			const secondAdmin = await createUser('admin', org.id);

			expect(
				await actions.updateRole(
					actionEvent(org.admin.session, org.slug, {
						targetUserId: String(secondAdmin.id),
						role: 'member'
					})
				)
			).toMatchObject({ status: 403 });
			expect(
				await actions.updateRole(
					actionEvent(org.admin.session, org.slug, {
						targetUserId: String(org.member.id),
						role: 'owner'
					})
				)
			).toMatchObject({ status: 403 });
			expect((await readUser(secondAdmin.id)).role).toBe('admin');
			expect((await readUser(org.member.id)).role).toBe('member');
		});

		it('rejects the owner of another organization and an unaffiliated user', async () => {
			const org = await createOrganization();
			const otherOrg = await createOrganization();
			const unaffiliated = await createUser('member', null);

			for (const session of [otherOrg.owner.session, unaffiliated.session]) {
				expect(
					await actions.updateRole(
						actionEvent(session, org.slug, { targetUserId: String(org.member.id), role: 'admin' })
					)
				).toMatchObject({ status: 403, data: { error: '権限がありません' } });
			}
			expect((await readUser(org.member.id)).role).toBe('member');
		});

		it('does not change a member of another organization', async () => {
			const org = await createOrganization();
			const otherOrg = await createOrganization();

			const result = await actions.updateRole(
				actionEvent(org.owner.session, org.slug, {
					targetUserId: String(otherOrg.member.id),
					role: 'admin'
				})
			);

			expect(result).toMatchObject({ status: 404 });
			expect((await readUser(otherOrg.member.id)).role).toBe('member');
		});

		it('rejects an unauthenticated request and an organization that does not exist', async () => {
			const org = await createOrganization();
			const form = { targetUserId: String(org.member.id), role: 'admin' };

			expect(await actions.updateRole(actionEvent(null, org.slug, form))).toMatchObject({
				status: 401
			});
			expect(
				await actions.updateRole(actionEvent(org.owner.session, 'missing-organization', form))
			).toMatchObject({ status: 404 });
		});

		it.each([
			[{ role: 'admin' }, 'パラメータが不足しています'],
			[{ targetUserId: '0', role: 'admin' }, '無効なユーザーIDです'],
			[{ targetUserId: 'abc', role: 'admin' }, '無効なユーザーIDです'],
			[{ targetUserId: '1', role: 'superuser' }, '無効な権限です']
		])('rejects the invalid input %o', async (form, message) => {
			const org = await createOrganization();

			const result = await actions.updateRole(actionEvent(org.owner.session, org.slug, form));

			expect(result).toMatchObject({ status: 400, data: { error: message } });
		});
	});

	describe('remove', () => {
		function removeForm(targetUserId: number) {
			return { targetUserId: String(targetUserId) };
		}

		it('lets the owner remove an admin and a member', async () => {
			const org = await createOrganization();

			expect(
				await actions.remove(actionEvent(org.owner.session, org.slug, removeForm(org.admin.id)))
			).toEqual({ success: true });
			expect(
				await actions.remove(actionEvent(org.owner.session, org.slug, removeForm(org.member.id)))
			).toEqual({ success: true });
			expect((await readUser(org.admin.id)).deletedAt).toBeInstanceOf(Date);
			expect((await readUser(org.member.id)).deletedAt).toBeInstanceOf(Date);
		});

		it('lets an admin remove a member', async () => {
			const org = await createOrganization();

			const result = await actions.remove(
				actionEvent(org.admin.session, org.slug, removeForm(org.member.id))
			);

			expect(result).toEqual({ success: true });
			expect((await readUser(org.member.id)).deletedAt).toBeInstanceOf(Date);
		});

		it('rejects an admin removing the owner or another admin', async () => {
			const org = await createOrganization();
			const secondAdmin = await createUser('admin', org.id);

			for (const target of [org.owner, secondAdmin]) {
				expect(
					await actions.remove(actionEvent(org.admin.session, org.slug, removeForm(target.id)))
				).toMatchObject({ status: 403, data: { error: 'メンバーを削除する権限がありません' } });
				expect((await readUser(target.id)).deletedAt).toBeNull();
			}
		});

		it('rejects the owner removing another owner', async () => {
			const org = await createOrganization();
			const secondOwner = await createUser('owner', org.id);

			const result = await actions.remove(
				actionEvent(org.owner.session, org.slug, removeForm(secondOwner.id))
			);

			expect(result).toMatchObject({ status: 403 });
			expect((await readUser(secondOwner.id)).deletedAt).toBeNull();
		});

		it('rejects a member removing another member', async () => {
			const org = await createOrganization();
			const secondMember = await createUser('member', org.id);

			const result = await actions.remove(
				actionEvent(org.member.session, org.slug, removeForm(secondMember.id))
			);

			expect(result).toMatchObject({ status: 403 });
			expect((await readUser(secondMember.id)).deletedAt).toBeNull();
		});

		it('rejects the owner of another organization and an unaffiliated user', async () => {
			const org = await createOrganization();
			const otherOrg = await createOrganization();
			const unaffiliated = await createUser('member', null);

			for (const session of [otherOrg.owner.session, unaffiliated.session]) {
				expect(
					await actions.remove(actionEvent(session, org.slug, removeForm(org.member.id)))
				).toMatchObject({ status: 403, data: { error: '権限がありません' } });
			}
			expect((await readUser(org.member.id)).deletedAt).toBeNull();
		});

		it('does not remove a member of another organization', async () => {
			const org = await createOrganization();
			const otherOrg = await createOrganization();

			const result = await actions.remove(
				actionEvent(org.owner.session, org.slug, removeForm(otherOrg.member.id))
			);

			expect(result).toMatchObject({ status: 404 });
			expect((await readUser(otherOrg.member.id)).deletedAt).toBeNull();
		});

		it('rejects an unauthenticated request and an organization that does not exist', async () => {
			const org = await createOrganization();

			expect(
				await actions.remove(actionEvent(null, org.slug, removeForm(org.member.id)))
			).toMatchObject({ status: 401 });
			expect(
				await actions.remove(
					actionEvent(org.owner.session, 'missing-organization', removeForm(org.member.id))
				)
			).toMatchObject({ status: 404 });
			expect((await readUser(org.member.id)).deletedAt).toBeNull();
		});

		it.each([
			[{}, 'パラメータが不足しています'],
			[{ targetUserId: '-1' }, '無効なユーザーIDです'],
			[{ targetUserId: '1.5' }, '無効なユーザーIDです']
		])('rejects the invalid input %o', async (form, message) => {
			const org = await createOrganization();

			const result = await actions.remove(actionEvent(org.owner.session, org.slug, form));

			expect(result).toMatchObject({ status: 400, data: { error: message } });
		});
	});

	describe('removed executor', () => {
		async function removeUser(userId: number) {
			await db.update(user).set({ deletedAt: new Date() }).where(eq(user.id, userId));
		}

		it('rejects a removed admin whose session is still valid', async () => {
			const org = await createOrganization();
			await removeUser(org.admin.id);
			const email = `${nextLabel('after-removal')}@example.test`;

			await expect(load(loadEvent(org.admin.session, org.slug))).rejects.toMatchObject({
				status: 403
			});
			expect(
				await actions.add(
					actionEvent(org.admin.session, org.slug, { name: 'New', email, role: 'member' })
				)
			).toMatchObject({ status: 403 });
			expect(
				await actions.updateRole(
					actionEvent(org.admin.session, org.slug, {
						targetUserId: String(org.member.id),
						role: 'admin'
					})
				)
			).toMatchObject({ status: 403 });
			expect(
				await actions.remove(
					actionEvent(org.admin.session, org.slug, { targetUserId: String(org.member.id) })
				)
			).toMatchObject({ status: 403 });
			expect(await countUsersByEmail(email)).toBe(0);
			expect(await readUser(org.member.id)).toEqual({ role: 'member', deletedAt: null });
		});
	});
});
