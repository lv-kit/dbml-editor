import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import { eq } from 'drizzle-orm';
import { createDb, type DbClient } from '$lib/server/db';
import { authUser, organization, user } from '$lib/server/db/schema';
import { createOrganizationForOwner } from './organization-creation';
import { isDuplicateUserEmailError } from './duplicate-user-email-error';
import { addOrganizationAdmin, createOrganizationRepository } from './organization';
import { actions } from '../../../routes/organizations/new/+page.server';
import { actions as memberActions } from '../../../routes/organizations/[slug]/members/+page.server';
import { load as organizationsLoad } from '../../../routes/organizations/+page.server';
import { load as organizationDetailLoad } from '../../../routes/organizations/[id]/+page.server';
import { actions as signupAccountActions } from '../../../routes/signup/account/+page.server';

describe('createOrganizationForOwner with local D1', () => {
	let binding: D1Database;
	let dispose: (() => Promise<void>) | undefined;
	let db: DbClient;
	let adminFixtureSequence = 0;

	beforeAll(async () => {
		const platform = await getPlatformProxy<{ DB: D1Database }>({
			configPath: resolve(process.cwd(), 'wrangler.jsonc'),
			persist: false,
			remoteBindings: false
		});
		binding = platform.env.DB;
		dispose = platform.dispose;
		db = createDb(binding);

		for (const migrationFile of [
			'0000_cute_xavin.sql',
			'0001_exotic_the_watchers.sql',
			'0002_real_blue_blade.sql',
			'0003_common_sugar_man.sql'
		]) {
			const migration = await readFile(
				new URL(`../../../../migrations/${migrationFile}`, import.meta.url),
				'utf8'
			);
			for (const statement of migration.split('--> statement-breakpoint')) {
				if (statement.trim()) await binding.prepare(statement).run();
			}
		}
	});

	afterAll(async () => {
		await dispose?.();
	});

	it('creates the organization and assigns its owner atomically', async () => {
		const [createdUser] = await db
			.insert(user)
			.values({ name: 'Owner', email: 'owner@example.com', userType: 'corporate' })
			.returning({ id: user.id });

		const organizationId = await createOrganizationForOwner(db, {
			name: 'New organization',
			slug: 'new-organization',
			userId: createdUser.id
		});

		if (organizationId === null) throw new Error('organization creation failed');
		expect(organizationId).toEqual(expect.any(Number));
		const [savedOrganization] = await db
			.select()
			.from(organization)
			.where(eq(organization.id, organizationId));
		const [savedUser] = await db.select().from(user).where(eq(user.id, createdUser.id));

		expect(savedOrganization?.name).toBe('New organization');
		expect(savedOrganization?.createdAt).toBeInstanceOf(Date);
		expect(savedUser?.organizationId).toBe(organizationId);
		expect(savedUser?.role).toBe('owner');
	});

	it('rejects admin promotion of an unlinked member in D1', async () => {
		adminFixtureSequence += 1;
		const [createdOrganization] = await db
			.insert(organization)
			.values({ name: 'Admin guard organization', slug: `admin-guard-${adminFixtureSequence}` })
			.returning({ id: organization.id });
		await db.insert(user).values({
			name: 'Organization owner',
			email: `admin-guard-owner-${adminFixtureSequence}@example.test`,
			userType: 'corporate',
			role: 'owner',
			organizationId: createdOrganization.id
		});
		const targetEmail = `admin-guard-target-${adminFixtureSequence}@example.test`;
		await db.insert(authUser).values({
			id: `admin-guard-auth-${adminFixtureSequence}`,
			name: 'Unverified OAuth user',
			email: targetEmail,
			emailVerified: false,
			createdAt: new Date(),
			updatedAt: new Date()
		});
		const [target] = await db
			.insert(user)
			.values({
				name: 'Unlinked member',
				email: targetEmail,
				userType: 'corporate',
				role: 'member',
				organizationId: null,
				authUserId: null
			})
			.returning({ id: user.id });
		const [owner] = await db
			.select({ id: user.id })
			.from(user)
			.where(eq(user.email, `admin-guard-owner-${adminFixtureSequence}@example.test`));

		const result = await addOrganizationAdmin(createOrganizationRepository(db), {
			organizationId: createdOrganization.id,
			requestingUserId: owner.id,
			targetUserEmail: targetEmail
		});

		expect(result.success).toBe(false);
		const [savedTarget] = await db.select().from(user).where(eq(user.id, target.id));
		expect(savedTarget).toMatchObject({
			role: 'member',
			organizationId: null,
			authUserId: null
		});
	});

	it('promotes a member after a verified Better Auth ID is linked', async () => {
		adminFixtureSequence += 1;
		const [createdOrganization] = await db
			.insert(organization)
			.values({
				name: 'Verified admin organization',
				slug: `verified-admin-${adminFixtureSequence}`
			})
			.returning({ id: organization.id });
		const ownerEmail = `verified-admin-owner-${adminFixtureSequence}@example.test`;
		const targetEmail = `verified-admin-target-${adminFixtureSequence}@example.test`;
		const authUserId = `verified-admin-auth-${adminFixtureSequence}`;
		await db.insert(user).values({
			name: 'Organization owner',
			email: ownerEmail,
			userType: 'corporate',
			role: 'owner',
			organizationId: createdOrganization.id
		});
		await db.insert(authUser).values({
			id: authUserId,
			name: 'Verified member',
			email: targetEmail,
			emailVerified: true,
			createdAt: new Date(),
			updatedAt: new Date()
		});
		const [target] = await db
			.insert(user)
			.values({
				name: 'Verified member',
				email: targetEmail,
				userType: 'corporate',
				role: 'member',
				organizationId: null,
				authUserId
			})
			.returning({ id: user.id });
		const [owner] = await db.select({ id: user.id }).from(user).where(eq(user.email, ownerEmail));

		const result = await addOrganizationAdmin(createOrganizationRepository(db), {
			organizationId: createdOrganization.id,
			requestingUserId: owner.id,
			targetUserEmail: targetEmail
		});

		expect(result).toEqual({ success: true });
		const [savedTarget] = await db.select().from(user).where(eq(user.id, target.id));
		expect(savedTarget).toMatchObject({
			role: 'admin',
			organizationId: createdOrganization.id,
			authUserId
		});
	});

	it('keeps a verification-state race from assigning admin privileges in D1', async () => {
		adminFixtureSequence += 1;
		const [createdOrganization] = await db
			.insert(organization)
			.values({ name: 'Raced admin organization', slug: `raced-admin-${adminFixtureSequence}` })
			.returning({ id: organization.id });
		const ownerEmail = `raced-admin-owner-${adminFixtureSequence}@example.test`;
		const targetEmail = `raced-admin-target-${adminFixtureSequence}@example.test`;
		const authUserId = `raced-admin-auth-${adminFixtureSequence}`;
		await db.insert(user).values({
			name: 'Organization owner',
			email: ownerEmail,
			userType: 'corporate',
			role: 'owner',
			organizationId: createdOrganization.id
		});
		await db.insert(authUser).values({
			id: authUserId,
			name: 'Verified member',
			email: targetEmail,
			emailVerified: true,
			createdAt: new Date(),
			updatedAt: new Date()
		});
		const [target] = await db
			.insert(user)
			.values({
				name: 'Verified member',
				email: targetEmail,
				userType: 'corporate',
				role: 'member',
				organizationId: null,
				authUserId
			})
			.returning({ id: user.id });
		const [owner] = await db.select({ id: user.id }).from(user).where(eq(user.email, ownerEmail));
		const repository = createOrganizationRepository(db);
		const originalFindUserByEmail = repository.findUserByEmail.bind(repository);
		repository.findUserByEmail = async (email) => {
			const targetUser = await originalFindUserByEmail(email);
			if (!targetUser) return targetUser;
			await db.update(authUser).set({ emailVerified: false }).where(eq(authUser.id, authUserId));
			return targetUser;
		};

		const result = await addOrganizationAdmin(repository, {
			organizationId: createdOrganization.id,
			requestingUserId: owner.id,
			targetUserEmail: targetEmail
		});

		expect(result.success).toBe(false);
		const [savedTarget] = await db.select().from(user).where(eq(user.id, target.id));
		expect(savedTarget).toMatchObject({
			role: 'member',
			organizationId: null,
			authUserId
		});
	});

	it('preserves the requesting user when another organization owns the requested slug', async () => {
		const [existingOrganization] = await db
			.insert(organization)
			.values({ name: 'Existing organization', slug: 'existing-organization-slug' })
			.returning({ id: organization.id });
		const [otherOwner] = await db
			.insert(user)
			.values({
				name: 'Other owner',
				email: 'other-owner@example.com',
				userType: 'corporate',
				role: 'owner',
				organizationId: existingOrganization.id
			})
			.returning({ id: user.id });
		const [requestingOrganization] = await db
			.insert(organization)
			.values({ name: 'Requesting organization', slug: 'requesting-organization' })
			.returning({ id: organization.id });
		const [requestingUser] = await db
			.insert(user)
			.values({
				name: 'Requesting user',
				email: 'requesting-user@example.com',
				userType: 'corporate',
				role: 'member',
				organizationId: requestingOrganization.id
			})
			.returning({ id: user.id });

		await expect(
			createOrganizationForOwner(db, {
				name: 'Conflicting organization',
				slug: 'existing-organization-slug',
				userId: requestingUser.id
			})
		).rejects.toThrow();

		const organizations = await db
			.select()
			.from(organization)
			.where(eq(organization.slug, 'existing-organization-slug'));
		const [savedRequester] = await db.select().from(user).where(eq(user.id, requestingUser.id));
		const [savedOtherOwner] = await db.select().from(user).where(eq(user.id, otherOwner.id));

		expect(organizations).toHaveLength(1);
		expect(savedRequester?.organizationId).toBe(requestingOrganization.id);
		expect(savedRequester?.role).toBe('member');
		expect(savedOtherOwner?.organizationId).toBe(existingOrganization.id);
		expect(savedOtherOwner?.role).toBe('owner');
	});

	it.each([
		{ label: 'nonexistent user', userId: 9999, email: null },
		{ label: 'deleted user', userId: null, email: 'deleted@example.com' }
	])('does not create an organization for a $label', async ({ userId, email }) => {
		let ownerId = userId;
		if (ownerId === null) {
			if (email === null) throw new Error('deleted user test requires an email');
			const [deletedUser] = await db
				.insert(user)
				.values({
					name: 'Deleted',
					email,
					userType: 'corporate',
					deletedAt: new Date()
				})
				.returning({ id: user.id });
			ownerId = deletedUser.id;
		}

		const organizationId = await createOrganizationForOwner(db, {
			name: 'Invalid owner organization',
			slug: `invalid-owner-${ownerId}`,
			userId: ownerId
		});

		expect(organizationId).toBeNull();
	});

	it('rejects organization creation without an authenticated session', async () => {
		const result = await actions.default({
			request: new Request('https://example.test/organizations/new', { method: 'POST' }),
			locals: { session: null, db }
		} as Parameters<typeof actions.default>[0]);

		expect(result).toMatchObject({ status: 401 });
	});

	it('normalizes Unicode email writes before D1 authorization and duplicate checks', async () => {
		const [existingOrganization] = await db
			.insert(organization)
			.values({ name: 'Unicode organization', slug: 'unicode-organization' })
			.returning({ id: organization.id });
		const [owner] = await db
			.insert(user)
			.values({
				name: 'Unicode owner',
				email: 'älice@example.test',
				userType: 'corporate',
				role: 'owner',
				organizationId: existingOrganization.id
			})
			.returning({ id: user.id });
		const ownerAuthId = 'unicode-owner-auth';
		await db.insert(authUser).values({
			id: ownerAuthId,
			name: 'Unicode owner',
			email: 'älice@example.test',
			emailVerified: true,
			createdAt: new Date(),
			updatedAt: new Date()
		});
		await db.update(user).set({ authUserId: ownerAuthId }).where(eq(user.id, owner.id));
		const uppercaseSession = {
			uid: ownerAuthId,
			email: 'ÄLICE@EXAMPLE.TEST'
		};

		const organizations = await organizationsLoad({
			locals: { session: uppercaseSession, db },
			url: new URL('https://example.test/organizations')
		} as Parameters<typeof organizationsLoad>[0]);
		if (!organizations || !('organizations' in organizations)) {
			throw new Error('organization list did not return data');
		}
		expect(organizations.organizations).toHaveLength(1);

		const organizationDetails = await organizationDetailLoad({
			params: { id: String(existingOrganization.id) },
			locals: { session: uppercaseSession, db }
		} as Parameters<typeof organizationDetailLoad>[0]);
		if (!organizationDetails || !('currentUser' in organizationDetails)) {
			throw new Error('organization detail did not return data');
		}
		expect(organizationDetails.currentUser?.id).toBe(owner.id);

		const accountForm = new FormData();
		accountForm.set('name', 'Unicode account');
		accountForm.set('userType', 'personal');
		await db.insert(authUser).values({
			id: 'unicode-signup',
			name: 'Unicode account',
			email: 'Éva@EXAMPLE.TEST',
			emailVerified: true,
			createdAt: new Date(),
			updatedAt: new Date()
		});
		// The action only reads request, locals, and cookies from this event stub.
		const accountResult = signupAccountActions.default({
			request: new Request('https://example.test/signup/account', {
				method: 'POST',
				body: accountForm
			}),
			locals: {
				session: { uid: 'unicode-signup', email: 'Éva@EXAMPLE.TEST', emailVerified: true },
				db
			},
			cookies: {
				get: () => undefined,
				delete: () => undefined
			}
		} as unknown as Parameters<typeof signupAccountActions.default>[0]);
		await expect(accountResult).rejects.toMatchObject({ status: 303 });
		const [createdAccount] = await db.select().from(user).where(eq(user.email, 'éva@example.test'));
		expect(createdAccount?.email).toBe('éva@example.test');
		expect(createdAccount?.authUserId).toBe('unicode-signup');

		const organizationForm = new FormData();
		organizationForm.set('name', 'Created Unicode organization');
		organizationForm.set('slug', 'created-unicode-organization');
		const organizationResult = actions.default({
			request: new Request('https://example.test/organizations/new', {
				method: 'POST',
				body: organizationForm
			}),
			locals: { session: uppercaseSession, db }
		} as Parameters<typeof actions.default>[0]);
		await expect(organizationResult).rejects.toMatchObject({ status: 303 });

		const [createdOrganization] = await db
			.select()
			.from(organization)
			.where(eq(organization.slug, 'created-unicode-organization'));
		if (!createdOrganization) throw new Error('created organization was not persisted');

		const addMember = async (email: string) => {
			const formData = new FormData();
			formData.set('name', 'Unicode member');
			formData.set('email', email);
			formData.set('role', 'member');
			return memberActions.add({
				request: new Request(
					'https://example.test/organizations/created-unicode-organization/members',
					{ method: 'POST', body: formData }
				),
				params: { slug: 'created-unicode-organization' },
				locals: { session: uppercaseSession, db }
			} as Parameters<typeof memberActions.add>[0]);
		};

		expect(await addMember('ÖTHER@EXAMPLE.TEST')).toMatchObject({ success: true });
		const [createdMember] = await db
			.select()
			.from(user)
			.where(eq(user.email, 'öther@example.test'));
		expect(createdMember?.organizationId).toBe(createdOrganization.id);
		expect(await addMember('öther@example.test')).toMatchObject({ status: 409 });

		const foundMember =
			await createOrganizationRepository(db).findUserByEmail('ÖTHER@EXAMPLE.TEST');
		expect(foundMember?.id).toBe(createdMember?.id);
	});

	it('rolls back the organization when assigning the owner fails', async () => {
		const failurePlatform = await getPlatformProxy<{ DB: D1Database }>({
			configPath: resolve(process.cwd(), 'wrangler.jsonc'),
			persist: false,
			remoteBindings: false
		});
		try {
			const failureDb = createDb(failurePlatform.env.DB);
			const migration = await readFile(
				new URL('../../../../migrations/0000_cute_xavin.sql', import.meta.url),
				'utf8'
			);
			const migrationWithFailureConstraint = migration.replace(
				"`role` text DEFAULT 'member' NOT NULL",
				"`role` text DEFAULT 'member' NOT NULL CHECK (`role` <> 'owner')"
			);
			for (const statement of migrationWithFailureConstraint.split('--> statement-breakpoint')) {
				if (statement.trim()) await failurePlatform.env.DB.prepare(statement).run();
			}
			const authMigration = await readFile(
				new URL('../../../../migrations/0001_exotic_the_watchers.sql', import.meta.url),
				'utf8'
			);
			for (const statement of authMigration.split('--> statement-breakpoint')) {
				if (statement.trim()) await failurePlatform.env.DB.prepare(statement).run();
			}

			const [createdUser] = await failureDb
				.insert(user)
				.values({
					name: 'Failing owner',
					email: 'failing-owner@example.com',
					userType: 'corporate'
				})
				.returning({ id: user.id });

			await expect(
				createOrganizationForOwner(failureDb, {
					name: 'Rolled back organization',
					slug: 'rolled-back-organization',
					userId: createdUser.id
				})
			).rejects.toThrow();

			const organizations = await failureDb
				.select()
				.from(organization)
				.where(eq(organization.slug, 'rolled-back-organization'));
			const [savedUser] = await failureDb.select().from(user).where(eq(user.id, createdUser.id));
			expect(organizations).toHaveLength(0);
			expect(savedUser?.organizationId).toBeNull();
			expect(savedUser?.role).toBe('member');
		} finally {
			await failurePlatform.dispose();
		}
	}, 15000);

	it('enforces unique emails and organization slugs', async () => {
		await db.insert(organization).values({ name: 'Unique', slug: 'unique-slug' });
		await expect(
			db.insert(organization).values({ name: 'Duplicate', slug: 'unique-slug' })
		).rejects.toThrow();

		await db
			.insert(user)
			.values({ name: 'Unique', email: 'unique@example.com', userType: 'personal' });
		await expect(
			db
				.insert(user)
				.values({ name: 'Duplicate', email: 'unique@example.com', userType: 'personal' })
		).rejects.toThrow();
	});

	it('returns a duplicate email conflict when D1 rejects a soft-deleted email', async () => {
		const [createdOrganization] = await db
			.insert(organization)
			.values({ name: 'Member action organization', slug: 'member-action-organization' })
			.returning({ id: organization.id });
		const [owner] = await db
			.insert(user)
			.values({
				name: 'Member action owner',
				email: 'member-action-owner@example.com',
				userType: 'corporate',
				role: 'owner',
				organizationId: createdOrganization.id
			})
			.returning({ id: user.id });
		const ownerAuthId = 'member-action-owner-auth';
		await db.insert(authUser).values({
			id: ownerAuthId,
			name: 'Member action owner',
			email: 'member-action-owner@example.com',
			emailVerified: true,
			createdAt: new Date(),
			updatedAt: new Date()
		});
		await db.update(user).set({ authUserId: ownerAuthId }).where(eq(user.id, owner.id));
		await db.insert(user).values({
			name: 'Deleted member',
			email: 'deleted-member@example.com',
			userType: 'corporate',
			deletedAt: new Date()
		});

		const formData = new FormData();
		formData.set('name', 'New member');
		formData.set('email', 'deleted-member@example.com');
		formData.set('role', 'member');
		const result = await memberActions.add({
			request: new Request(
				'https://example.test/organizations/member-action-organization/members',
				{
					method: 'POST',
					body: formData
				}
			),
			params: { slug: 'member-action-organization' },
			locals: {
				session: { uid: ownerAuthId, email: 'member-action-owner@example.com' },
				db
			}
		} as Parameters<typeof memberActions.add>[0]);

		expect(result).toMatchObject({ status: 409 });
	});

	it('finds duplicate email constraint failures inside Drizzle causes', () => {
		const databaseError = new Error('D1 query failed: INSERT INTO user');
		Object.defineProperty(databaseError, 'cause', {
			value: new Error('UNIQUE constraint failed: user.email')
		});

		expect(isDuplicateUserEmailError(databaseError)).toBe(true);
		expect(isDuplicateUserEmailError(new Error('database unavailable'))).toBe(false);
	});
});
