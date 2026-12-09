import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import { eq } from 'drizzle-orm';
import { applyLocalD1Migrations } from '#lib/server/db/local-d1-migrations.js';
import { createDb, type DbClient } from '#lib/server/db/index.js';
import { authUser, organization, user } from '#lib/server/db/schema.js';
import { actions as memberActions } from '../../../routes/organizations/[slug]/members/+page.server';

const roleChangeDuringUpdate = vi.hoisted(() => ({
	run: async (): Promise<void> => undefined
}));

// Simulates another request changing the target's role between authorization and the update.
vi.mock('#lib/server/services/organization.js', async (importOriginal) => {
	const original = await importOriginal<typeof import('./organization')>();
	return {
		...original,
		updateOrganizationMemberRole: async (
			...args: Parameters<typeof original.updateOrganizationMemberRole>
		) => {
			await roleChangeDuringUpdate.run();
			return original.updateOrganizationMemberRole(...args);
		}
	};
});

describe('updateRole when the target role changes concurrently', () => {
	let dispose: (() => Promise<void>) | undefined;
	let db: DbClient;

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

	async function createVerifiedUser(label: string, role: string, organizationId: number) {
		await db.insert(authUser).values({
			id: `${label}-auth`,
			name: label,
			email: `${label}@example.test`,
			emailVerified: true,
			createdAt: new Date(),
			updatedAt: new Date()
		});
		const [createdUser] = await db
			.insert(user)
			.values({
				name: label,
				email: `${label}@example.test`,
				userType: 'corporate',
				role,
				organizationId,
				authUserId: `${label}-auth`
			})
			.returning({ id: user.id });
		return createdUser.id;
	}

	it('returns 409 and keeps the new role when the target changed after authorization', async () => {
		const [createdOrganization] = await db
			.insert(organization)
			.values({ name: 'Race organization', slug: 'role-race-action' })
			.returning({ id: organization.id });
		await createVerifiedUser('race-action-owner', 'owner', createdOrganization.id);
		await createVerifiedUser('race-action-admin', 'admin', createdOrganization.id);
		const targetId = await createVerifiedUser(
			'race-action-target',
			'member',
			createdOrganization.id
		);
		roleChangeDuringUpdate.run = async () => {
			await db.update(user).set({ role: 'owner' }).where(eq(user.id, targetId));
		};

		const formData = new FormData();
		formData.set('targetUserId', String(targetId));
		formData.set('role', 'admin');
		const result = await memberActions.updateRole({
			request: new Request('https://example.test/organizations/role-race-action/members', {
				method: 'POST',
				body: formData
			}),
			params: { slug: 'role-race-action' },
			locals: {
				session: {
					uid: 'race-action-admin-auth',
					email: 'race-action-admin@example.test',
					emailVerified: true
				},
				db
			}
		} as Parameters<typeof memberActions.updateRole>[0]);

		expect(result).toMatchObject({ status: 409 });
		const [savedTarget] = await db
			.select({ role: user.role })
			.from(user)
			.where(eq(user.id, targetId));
		expect(savedTarget.role).toBe('owner');
	});
});
