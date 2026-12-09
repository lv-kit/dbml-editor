import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import { eq } from 'drizzle-orm';
import { applyLocalD1Migrations } from '#lib/server/db/local-d1-migrations.js';
import { createDb, type DbClient } from '#lib/server/db/index.js';
import { authUser, organization, user } from '#lib/server/db/schema.js';
import {
	addOrganizationAdmin,
	createOrganizationRepository,
	updateOrganizationMemberRole
} from './organization';
import { createOrganizationForOwner } from './organization-creation';
import { actions as memberActions } from '../../../routes/organizations/[slug]/members/+page.server';
import { actions as newOrganizationActions } from '../../../routes/organizations/new/+page.server';

describe('organization role and affiliation authorization with local D1', () => {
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

	async function createOrganization(label: string) {
		const [createdOrganization] = await db
			.insert(organization)
			.values({ name: `${label} organization`, slug: label })
			.returning({ id: organization.id, slug: organization.slug });
		return createdOrganization;
	}

	async function createVerifiedUser(params: {
		label: string;
		role: 'owner' | 'admin' | 'member';
		organizationId: number | null;
	}) {
		const authUserId = `${params.label}-auth`;
		const email = `${params.label}@example.test`;
		await db.insert(authUser).values({
			id: authUserId,
			name: params.label,
			email,
			emailVerified: true,
			createdAt: new Date(),
			updatedAt: new Date()
		});
		const [createdUser] = await db
			.insert(user)
			.values({
				name: params.label,
				email,
				userType: 'corporate',
				role: params.role,
				organizationId: params.organizationId,
				authUserId
			})
			.returning({ id: user.id });
		return {
			id: createdUser.id,
			email,
			session: { uid: authUserId, email, emailVerified: true }
		};
	}

	async function readRole(userId: number) {
		const [savedUser] = await db
			.select({ role: user.role, organizationId: user.organizationId })
			.from(user)
			.where(eq(user.id, userId));
		return savedUser;
	}

	function updateRoleRequest(params: {
		slug: string;
		session: { uid: string; email: string; emailVerified: boolean };
		targetUserId: number;
		role: string;
	}) {
		const formData = new FormData();
		formData.set('targetUserId', String(params.targetUserId));
		formData.set('role', params.role);
		return memberActions.updateRole({
			request: new Request(`https://example.test/organizations/${params.slug}/members`, {
				method: 'POST',
				body: formData
			}),
			params: { slug: params.slug },
			locals: { session: params.session, db }
		} as Parameters<typeof memberActions.updateRole>[0]);
	}

	function createOrganizationRequest(session: {
		uid: string;
		email: string;
		emailVerified: boolean;
	}) {
		const label = nextLabel('created');
		const formData = new FormData();
		formData.set('name', `${label} organization`);
		formData.set('slug', label);
		return newOrganizationActions.default({
			request: new Request('https://example.test/organizations/new', {
				method: 'POST',
				body: formData
			}),
			locals: { session, db }
		} as Parameters<typeof newOrganizationActions.default>[0]);
	}

	describe('owner self-demotion', () => {
		it('rejects demoting the last owner of an organization', async () => {
			const createdOrganization = await createOrganization(nextLabel('last-owner'));
			const owner = await createVerifiedUser({
				label: nextLabel('sole-owner'),
				role: 'owner',
				organizationId: createdOrganization.id
			});

			const result = await updateRoleRequest({
				slug: createdOrganization.slug,
				session: owner.session,
				targetUserId: owner.id,
				role: 'member'
			});

			expect(result).toMatchObject({ status: 403 });
			expect((await readRole(owner.id)).role).toBe('owner');
		});

		it('lets an owner step down when another owner remains', async () => {
			const createdOrganization = await createOrganization(nextLabel('co-owned'));
			const steppingDownOwner = await createVerifiedUser({
				label: nextLabel('stepping-down-owner'),
				role: 'owner',
				organizationId: createdOrganization.id
			});
			await createVerifiedUser({
				label: nextLabel('remaining-owner'),
				role: 'owner',
				organizationId: createdOrganization.id
			});

			const result = await updateRoleRequest({
				slug: createdOrganization.slug,
				session: steppingDownOwner.session,
				targetUserId: steppingDownOwner.id,
				role: 'admin'
			});

			expect(result).toMatchObject({ success: true });
			expect((await readRole(steppingDownOwner.id)).role).toBe('admin');
		});

		it('keeps the last owner when the remaining owner was demoted after the request was checked', async () => {
			const createdOrganization = await createOrganization(nextLabel('owner-race'));
			const owner = await createVerifiedUser({
				label: nextLabel('race-owner'),
				role: 'owner',
				organizationId: createdOrganization.id
			});

			const updated = await updateOrganizationMemberRole(db, {
				organizationId: createdOrganization.id,
				userId: owner.id,
				role: 'member',
				expectedAuthUserId: null,
				expectedCurrentRole: 'owner'
			});

			expect(updated).toBe(false);
			expect((await readRole(owner.id)).role).toBe('owner');
		});

		it('does not change a role that changed after the request was authorized', async () => {
			const createdOrganization = await createOrganization(nextLabel('role-race'));
			await createVerifiedUser({
				label: nextLabel('role-race-owner'),
				role: 'owner',
				organizationId: createdOrganization.id
			});
			const target = await createVerifiedUser({
				label: nextLabel('role-race-target'),
				role: 'member',
				organizationId: createdOrganization.id
			});
			await db.update(user).set({ role: 'owner' }).where(eq(user.id, target.id));

			const updated = await updateOrganizationMemberRole(db, {
				organizationId: createdOrganization.id,
				userId: target.id,
				role: 'admin',
				expectedAuthUserId: target.session.uid,
				expectedCurrentRole: 'member'
			});

			expect(updated).toBe(false);
			expect((await readRole(target.id)).role).toBe('owner');
		});

		it('lets an admin change a member role and rejects a member changing roles', async () => {
			const createdOrganization = await createOrganization(nextLabel('admin-changes'));
			const admin = await createVerifiedUser({
				label: nextLabel('role-admin'),
				role: 'admin',
				organizationId: createdOrganization.id
			});
			const member = await createVerifiedUser({
				label: nextLabel('role-member'),
				role: 'member',
				organizationId: createdOrganization.id
			});
			const otherMember = await createVerifiedUser({
				label: nextLabel('role-other-member'),
				role: 'member',
				organizationId: createdOrganization.id
			});

			expect(
				await updateRoleRequest({
					slug: createdOrganization.slug,
					session: admin.session,
					targetUserId: member.id,
					role: 'admin'
				})
			).toMatchObject({ success: true });
			expect(
				await updateRoleRequest({
					slug: createdOrganization.slug,
					session: otherMember.session,
					targetUserId: otherMember.id,
					role: 'admin'
				})
			).toMatchObject({ status: 403 });
			expect((await readRole(otherMember.id)).role).toBe('member');
		});
	});

	describe('owner changing another owner', () => {
		it('rejects an owner demoting another owner', async () => {
			const createdOrganization = await createOrganization(nextLabel('owner-pair'));
			const requestingOwner = await createVerifiedUser({
				label: nextLabel('requesting-owner'),
				role: 'owner',
				organizationId: createdOrganization.id
			});
			const otherOwner = await createVerifiedUser({
				label: nextLabel('other-owner'),
				role: 'owner',
				organizationId: createdOrganization.id
			});

			const result = await updateRoleRequest({
				slug: createdOrganization.slug,
				session: requestingOwner.session,
				targetUserId: otherOwner.id,
				role: 'member'
			});

			expect(result).toMatchObject({ status: 403 });
			expect((await readRole(otherOwner.id)).role).toBe('owner');
		});

		it('rejects an owner demoting another owner through addAdmin', async () => {
			const createdOrganization = await createOrganization(nextLabel('owner-pair-add-admin'));
			const requestingOwner = await createVerifiedUser({
				label: nextLabel('add-admin-requesting-owner'),
				role: 'owner',
				organizationId: createdOrganization.id
			});
			const otherOwner = await createVerifiedUser({
				label: nextLabel('add-admin-other-owner'),
				role: 'owner',
				organizationId: createdOrganization.id
			});

			const result = await addOrganizationAdmin(createOrganizationRepository(db), {
				organizationId: createdOrganization.id,
				requestingUserId: requestingOwner.id,
				targetUserEmail: otherOwner.email
			});

			expect(result.success).toBe(false);
			expect((await readRole(otherOwner.id)).role).toBe('owner');
		});
	});

	describe('addAdmin for an unaffiliated user', () => {
		it('does not move an unaffiliated user into the organization', async () => {
			const createdOrganization = await createOrganization(nextLabel('no-silent-join'));
			const owner = await createVerifiedUser({
				label: nextLabel('joining-owner'),
				role: 'owner',
				organizationId: createdOrganization.id
			});
			const unaffiliatedUser = await createVerifiedUser({
				label: nextLabel('outsider'),
				role: 'member',
				organizationId: null
			});

			const result = await addOrganizationAdmin(createOrganizationRepository(db), {
				organizationId: createdOrganization.id,
				requestingUserId: owner.id,
				targetUserEmail: unaffiliatedUser.email
			});

			expect(result.success).toBe(false);
			expect(await readRole(unaffiliatedUser.id)).toEqual({ role: 'member', organizationId: null });
		});

		it('does not move a user who left the organization after the target was read', async () => {
			const createdOrganization = await createOrganization(nextLabel('left-in-between'));
			const target = await createVerifiedUser({
				label: nextLabel('leaving-member'),
				role: 'member',
				organizationId: null
			});

			const updated = await createOrganizationRepository(db).updateUserRole(
				target.id,
				'admin',
				createdOrganization.id,
				target.session.uid,
				'member'
			);

			expect(updated).toHaveLength(0);
			expect(await readRole(target.id)).toEqual({ role: 'member', organizationId: null });
		});
	});

	describe('addAdmin target role', () => {
		it('rejects an admin demoting the owner through addAdmin', async () => {
			const createdOrganization = await createOrganization(nextLabel('add-admin-owner'));
			const owner = await createVerifiedUser({
				label: nextLabel('protected-owner'),
				role: 'owner',
				organizationId: createdOrganization.id
			});
			const admin = await createVerifiedUser({
				label: nextLabel('demoting-admin'),
				role: 'admin',
				organizationId: createdOrganization.id
			});

			const result = await addOrganizationAdmin(createOrganizationRepository(db), {
				organizationId: createdOrganization.id,
				requestingUserId: admin.id,
				targetUserEmail: owner.email
			});

			expect(result.success).toBe(false);
			expect((await readRole(owner.id)).role).toBe('owner');
		});

		it('lets an admin promote a member of the same organization', async () => {
			const createdOrganization = await createOrganization(nextLabel('add-admin-member'));
			const admin = await createVerifiedUser({
				label: nextLabel('promoting-admin'),
				role: 'admin',
				organizationId: createdOrganization.id
			});
			const member = await createVerifiedUser({
				label: nextLabel('promoted-member'),
				role: 'member',
				organizationId: createdOrganization.id
			});

			const result = await addOrganizationAdmin(createOrganizationRepository(db), {
				organizationId: createdOrganization.id,
				requestingUserId: admin.id,
				targetUserEmail: member.email
			});

			expect(result).toEqual({ success: true });
			expect((await readRole(member.id)).role).toBe('admin');
		});

		it('does not demote an owner whose role changed after the target was read', async () => {
			const createdOrganization = await createOrganization(nextLabel('add-admin-race'));
			const target = await createVerifiedUser({
				label: nextLabel('promoted-in-between'),
				role: 'member',
				organizationId: createdOrganization.id
			});
			const repository = createOrganizationRepository(db);

			await db.update(user).set({ role: 'owner' }).where(eq(user.id, target.id));
			const updated = await repository.updateUserRole(
				target.id,
				'admin',
				createdOrganization.id,
				target.session.uid,
				'member'
			);

			expect(updated).toHaveLength(0);
			expect((await readRole(target.id)).role).toBe('owner');
		});
	});

	describe('organization creation for an affiliated user', () => {
		it('rejects creating an organization while the user belongs to one', async () => {
			const existingOrganization = await createOrganization(nextLabel('existing-affiliation'));
			const owner = await createVerifiedUser({
				label: nextLabel('affiliated-owner'),
				role: 'owner',
				organizationId: existingOrganization.id
			});

			const result = await createOrganizationRequest(owner.session);

			expect(result).toMatchObject({ status: 409 });
			expect(await readRole(owner.id)).toEqual({
				role: 'owner',
				organizationId: existingOrganization.id
			});
		});

		it('keeps the existing affiliation when the user joined an organization after the check', async () => {
			const existingOrganization = await createOrganization(nextLabel('late-affiliation'));
			const member = await createVerifiedUser({
				label: nextLabel('late-member'),
				role: 'member',
				organizationId: existingOrganization.id
			});
			const slug = nextLabel('not-created');

			const organizationId = await createOrganizationForOwner(db, {
				name: 'Not created',
				slug,
				userId: member.id
			});

			expect(organizationId).toBeNull();
			expect(await db.select().from(organization).where(eq(organization.slug, slug))).toHaveLength(
				0
			);
			expect(await readRole(member.id)).toEqual({
				role: 'member',
				organizationId: existingOrganization.id
			});
		});

		it('lets an unaffiliated user create an organization as its owner', async () => {
			const unaffiliatedUser = await createVerifiedUser({
				label: nextLabel('unaffiliated'),
				role: 'member',
				organizationId: null
			});

			await expect(createOrganizationRequest(unaffiliatedUser.session)).rejects.toMatchObject({
				status: 303,
				location: '/organizations'
			});
			const saved = await readRole(unaffiliatedUser.id);
			expect(saved.role).toBe('owner');
			expect(saved.organizationId).toEqual(expect.any(Number));
		});
	});
});
