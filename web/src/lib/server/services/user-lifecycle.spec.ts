import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import { and, eq, isNull } from 'drizzle-orm';
import { createDb, type DbClient } from '#lib/server/db/index.js';
import { applyLocalD1Migrations } from '#lib/server/db/local-d1-migrations.js';
import { authUser, organization, project, user } from '#lib/server/db/schema.js';
import {
	createPendingOrganizationCookie,
	PENDING_ORGANIZATION_COOKIE_NAME
} from '#lib/server/session.js';
import { createOrganizationRepository, deleteOrganization } from './organization';
import { isDuplicateUserAuthIdError, isDuplicateUserEmailError } from './unique-constraint-errors';
import { actions as memberActions } from '../../../routes/organizations/[slug]/members/+page.server';
import { actions as signupAccountActions } from '../../../routes/signup/account/+page.server';
import { load as signupLoad } from '../../../routes/signup/+page.server';
import { actions as signupOrganizationActions } from '../../../routes/signup/organization/+page.server';

const testOnlySigningKey = 'test-only-signing-key-for-local-d1'.padEnd(48, '-');
const mocks = vi.hoisted(() => ({ workerEnvironment: {} as Record<string, unknown> }));

vi.mock('#lib/server/runtime-environment.js', () => ({
	getRuntimeEnvironment: () => mocks.workerEnvironment,
	getDatabaseBinding: () => mocks.workerEnvironment.DB
}));

beforeEach(() => {
	for (const key of Object.keys(mocks.workerEnvironment)) delete mocks.workerEnvironment[key];
	mocks.workerEnvironment.BETTER_AUTH_SECRET = testOnlySigningKey;
});

describe('business user lifecycle with local D1', () => {
	let binding: D1Database;
	let dispose: (() => Promise<void>) | undefined;
	let db: DbClient;
	let sequence = 0;

	beforeAll(async () => {
		const platform = await getPlatformProxy<{ DB: D1Database }>({
			configPath: resolve(process.cwd(), 'wrangler.jsonc'),
			persist: false,
			remoteBindings: false
		});
		binding = platform.env.DB;
		dispose = platform.dispose;
		db = createDb(binding);
		await applyLocalD1Migrations(binding);
	});

	afterAll(async () => {
		await dispose?.();
	});

	function nextLabel(label: string) {
		sequence += 1;
		return `${label}-${sequence}`;
	}

	async function createAuthUser(id: string, email: string) {
		await db.insert(authUser).values({
			id,
			name: id,
			email,
			emailVerified: true,
			createdAt: new Date(),
			updatedAt: new Date()
		});
	}

	async function createOrganizationWithOwner(label: string) {
		const [createdOrganization] = await db
			.insert(organization)
			.values({ name: `${label} organization`, slug: label })
			.returning({ id: organization.id, slug: organization.slug });
		const ownerAuthId = `${label}-owner-auth`;
		const ownerEmail = `${label}-owner@example.test`;
		await createAuthUser(ownerAuthId, ownerEmail);
		const [owner] = await db
			.insert(user)
			.values({
				name: `${label} owner`,
				email: ownerEmail,
				userType: 'corporate',
				role: 'owner',
				organizationId: createdOrganization.id,
				authUserId: ownerAuthId
			})
			.returning({ id: user.id });
		return {
			organizationId: createdOrganization.id,
			slug: createdOrganization.slug,
			ownerId: owner.id,
			ownerSession: { uid: ownerAuthId, email: ownerEmail }
		};
	}

	const deletedCookies: string[] = [];

	function signupAccountEvent(params: {
		uid: string;
		email: string;
		userType: 'personal' | 'corporate';
		pendingOrganizationCookie?: string;
		database?: DbClient;
	}) {
		const formData = new FormData();
		formData.set('name', 'Registered user');
		formData.set('userType', params.userType);
		// The action only reads request, locals, cookies, and platform from this event stub.
		return {
			request: new Request('https://example.test/signup/account', {
				method: 'POST',
				body: formData
			}),
			locals: {
				session: { uid: params.uid, email: params.email, emailVerified: true },
				db: params.database ?? db
			},
			cookies: {
				get: () => params.pendingOrganizationCookie,
				delete: (cookieName: string) => deletedCookies.push(cookieName)
			}
		} as unknown as Parameters<typeof signupAccountActions.default>[0];
	}

	describe('email uniqueness', () => {
		it('rejects an active duplicate email that differs only in case', async () => {
			const label = nextLabel('case-duplicate');
			await db
				.insert(user)
				.values({ name: 'First', email: `${label}@example.test`, userType: 'personal' });

			await expect(
				db.insert(user).values({
					name: 'Second',
					email: `${label.toUpperCase()}@EXAMPLE.TEST`,
					userType: 'personal'
				})
			).rejects.toSatisfy(isDuplicateUserEmailError);
		});

		it('allows an email that only a soft-deleted user holds', async () => {
			const label = nextLabel('soft-deleted-email');
			await db.insert(user).values({
				name: 'Deleted',
				email: `${label}@example.test`,
				userType: 'personal',
				deletedAt: new Date()
			});

			const inserted = await db
				.insert(user)
				.values({ name: 'Active', email: `${label}@example.test`, userType: 'personal' })
				.returning({ id: user.id });

			expect(inserted).toHaveLength(1);
		});

		it('lets an owner re-add a removed member with the same email', async () => {
			const fixture = await createOrganizationWithOwner(nextLabel('re-add'));
			const memberEmail = `${fixture.slug}-member@example.test`;
			const addMember = () => {
				const formData = new FormData();
				formData.set('name', 'Returning member');
				formData.set('email', memberEmail);
				formData.set('role', 'member');
				return memberActions.add({
					request: new Request(`https://example.test/organizations/${fixture.slug}/members`, {
						method: 'POST',
						body: formData
					}),
					params: { slug: fixture.slug },
					locals: { session: fixture.ownerSession, db }
				} as Parameters<typeof memberActions.add>[0]);
			};

			expect(await addMember()).toMatchObject({ success: true });
			await db
				.update(user)
				.set({ deletedAt: new Date() })
				.where(and(eq(user.email, memberEmail), isNull(user.deletedAt)));

			expect(await addMember()).toMatchObject({ success: true });
			const activeMembers = await db
				.select()
				.from(user)
				.where(and(eq(user.email, memberEmail), isNull(user.deletedAt)));
			expect(activeMembers).toHaveLength(1);
		});
	});

	/**
	 * Wrap the binding so `beforeInsert` runs once right before the first INSERT into `user`,
	 * whether that INSERT runs alone or inside a D1 batch.
	 */
	function bindingWithConcurrentUserInsert(beforeInsert: () => Promise<unknown>): D1Database {
		let ran = false;
		const runOnce = async () => {
			if (ran) return;
			ran = true;
			await beforeInsert();
		};
		const originalStatements = new WeakMap<D1PreparedStatement, D1PreparedStatement>();
		const wrapStatement = (statement: D1PreparedStatement): D1PreparedStatement => {
			const wrapped = new Proxy(statement, {
				get(query, method) {
					if (method === 'bind') {
						return (...values: unknown[]) => wrapStatement(query.bind(...values));
					}
					if (method === 'run' || method === 'all' || method === 'first' || method === 'raw') {
						return async (...args: unknown[]) => {
							await runOnce();
							return Reflect.apply(Reflect.get(query, method, query), query, args);
						};
					}
					const value = Reflect.get(query, method, query);
					return typeof value === 'function' ? value.bind(query) : value;
				}
			});
			originalStatements.set(wrapped, statement);
			return wrapped;
		};
		return new Proxy(binding, {
			get(target, property) {
				if (property === 'batch') {
					return async (statements: D1PreparedStatement[]) => {
						const originals = statements.map((statement) => originalStatements.get(statement));
						if (originals.some((original) => original !== undefined)) await runOnce();
						return target.batch(
							statements.map((statement, index) => originals[index] ?? statement)
						);
					};
				}
				if (property === 'prepare') {
					return (statementSql: string) => {
						const statement = target.prepare(statementSql);
						return /^insert into "user"/i.test(statementSql) ? wrapStatement(statement) : statement;
					};
				}
				const value = Reflect.get(target, property, target);
				return typeof value === 'function' ? value.bind(target) : value;
			}
		}) as D1Database;
	}

	describe('Better Auth ID uniqueness', () => {
		it('lets a removed user register again with the same Better Auth ID', async () => {
			const label = nextLabel('re-register');
			const authUserId = `${label}-auth`;
			const email = `${label}@example.test`;
			await createAuthUser(authUserId, email);
			await db.insert(user).values({
				name: 'Removed user',
				email,
				userType: 'personal',
				authUserId,
				deletedAt: new Date()
			});

			await expect(
				signupAccountActions.default(
					signupAccountEvent({ uid: authUserId, email, userType: 'personal' })
				)
			).rejects.toMatchObject({ status: 303, location: '/projects' });

			const activeUsers = await db
				.select()
				.from(user)
				.where(and(eq(user.authUserId, authUserId), isNull(user.deletedAt)));
			expect(activeUsers).toHaveLength(1);
		});

		it('redirects to projects when a concurrent registration for the same Better Auth ID wins', async () => {
			const label = nextLabel('concurrent-auth-id');
			const authUserId = `${label}-auth`;
			const email = `${label}@example.test`;
			await createAuthUser(authUserId, email);
			const racingDb = createDb(
				bindingWithConcurrentUserInsert(() =>
					db.insert(user).values({ name: 'Winner', email, userType: 'personal', authUserId })
				)
			);

			await expect(
				signupAccountActions.default(
					signupAccountEvent({ uid: authUserId, email, userType: 'personal', database: racingDb })
				)
			).rejects.toMatchObject({ status: 303, location: '/projects' });
		});

		it('returns the registered-email error when the email is taken concurrently', async () => {
			const label = nextLabel('concurrent-email');
			const authUserId = `${label}-auth`;
			const email = `${label}@example.test`;
			await createAuthUser(authUserId, email);
			const racingDb = createDb(
				bindingWithConcurrentUserInsert(() =>
					db.insert(user).values({ name: 'Invited', email, userType: 'corporate' })
				)
			);

			const result = await signupAccountActions.default(
				signupAccountEvent({ uid: authUserId, email, userType: 'personal', database: racingDb })
			);

			expect(result).toMatchObject({ status: 403 });
		});

		it('rejects two active business users with the same Better Auth ID', async () => {
			const label = nextLabel('active-auth-id');
			const authUserId = `${label}-auth`;
			await createAuthUser(authUserId, `${label}@example.test`);
			await db.insert(user).values({
				name: 'First',
				email: `${label}-1@example.test`,
				userType: 'personal',
				authUserId
			});

			await expect(
				db.insert(user).values({
					name: 'Second',
					email: `${label}-2@example.test`,
					userType: 'personal',
					authUserId
				})
			).rejects.toSatisfy(isDuplicateUserAuthIdError);
		});
	});

	describe('email lookup', () => {
		it('finds a stored email with different case and surrounding spaces', async () => {
			const label = nextLabel('stored-upper');
			const [storedUser] = await db
				.insert(user)
				.values({
					name: 'Upper',
					email: ` ${label.toUpperCase()}@EXAMPLE.TEST `,
					userType: 'personal'
				})
				.returning({ id: user.id });

			const found = await createOrganizationRepository(db).findUserByEmail(`${label}@example.test`);

			expect(found?.id).toBe(storedUser.id);
		});

		it('reports a registered upper-case email on the signup page', async () => {
			const label = nextLabel('signup-upper');
			await db.insert(user).values({
				name: 'Upper',
				email: `${label.toUpperCase()}@EXAMPLE.TEST`,
				userType: 'corporate'
			});

			const result = await signupLoad({
				locals: {
					session: { uid: `${label}-auth`, email: `${label}@example.test`, emailVerified: true },
					db
				},
				url: new URL('https://example.test/signup')
			} as unknown as Parameters<typeof signupLoad>[0]);

			expect(result).toMatchObject({ requiresMagicLink: true });
		});

		// The SQL uses the qualified form Drizzle renders for these lookups.
		it.each([
			{
				label: 'email',
				query:
					'SELECT "id" FROM "user" WHERE lower(trim("user"."email")) = ? AND "user"."deleted_at" is null',
				index: 'user_email_active_unique'
			},
			{
				label: 'Better Auth ID',
				query:
					'SELECT "id" FROM "user" WHERE "user"."auth_user_id" = ? AND "user"."deleted_at" is null',
				index: 'user_auth_user_id_active_unique'
			},
			{
				label: 'organization membership',
				query: 'SELECT "id" FROM "user" WHERE "user"."organization_id" = ?',
				index: 'user_organization_id_index'
			},
			{
				label: 'project owner',
				query: 'SELECT "id" FROM "project" WHERE "project"."user_id" = ?',
				index: 'project_user_id_index'
			}
		])('uses an index for the $label lookup', async ({ query, index }) => {
			const plan = await binding
				.prepare(`EXPLAIN QUERY PLAN ${query}`)
				.bind('1')
				.all<{ detail: string }>();

			expect(plan.results.map((row) => row.detail).join('\n')).toContain(index);
		});
	});

	describe('organization deletion', () => {
		it("soft-deletes the organization and its members' projects and leaves the members unaffiliated", async () => {
			const fixture = await createOrganizationWithOwner(nextLabel('delete-organization'));
			const other = await createOrganizationWithOwner(nextLabel('kept-organization'));
			await db.insert(project).values([
				{ name: 'Owned project', userId: fixture.ownerId },
				{ name: 'Other project', userId: other.ownerId }
			]);

			const result = await deleteOrganization(createOrganizationRepository(db), {
				organizationId: fixture.organizationId,
				requestingUserId: fixture.ownerId
			});

			expect(result).toEqual({ success: true });
			const [deletedOrganization] = await db
				.select()
				.from(organization)
				.where(eq(organization.id, fixture.organizationId));
			expect(deletedOrganization?.deletedAt).toBeInstanceOf(Date);
			const [formerOwner] = await db.select().from(user).where(eq(user.id, fixture.ownerId));
			const [otherOwner] = await db.select().from(user).where(eq(user.id, other.ownerId));
			expect(formerOwner).toMatchObject({ organizationId: null, role: 'member', deletedAt: null });
			expect(otherOwner).toMatchObject({ organizationId: other.organizationId, role: 'owner' });
			const [ownedProject] = await db
				.select()
				.from(project)
				.where(eq(project.userId, fixture.ownerId));
			const [otherProject] = await db
				.select()
				.from(project)
				.where(eq(project.userId, other.ownerId));
			expect(ownedProject?.deletedAt).toBeInstanceOf(Date);
			expect(otherProject?.deletedAt).toBeNull();
		});

		it('keeps projects when the organization update fails', async () => {
			const fixture = await createOrganizationWithOwner(nextLabel('failed-delete'));
			await db.insert(project).values({ name: 'Survivor', userId: fixture.ownerId });
			const triggerName = `reject_organization_delete_${fixture.organizationId}`;
			await binding
				.prepare(
					`CREATE TRIGGER ${triggerName} BEFORE UPDATE ON organization WHEN NEW.id = ${fixture.organizationId} BEGIN SELECT RAISE(ABORT, 'organization update rejected'); END`
				)
				.run();
			try {
				await expect(
					deleteOrganization(createOrganizationRepository(db), {
						organizationId: fixture.organizationId,
						requestingUserId: fixture.ownerId
					})
				).rejects.toThrow();
			} finally {
				await binding.prepare(`DROP TRIGGER ${triggerName}`).run();
			}

			const [stillOwner] = await db.select().from(user).where(eq(user.id, fixture.ownerId));
			expect(stillOwner).toMatchObject({ organizationId: fixture.organizationId, role: 'owner' });
			const [survivor] = await db.select().from(project).where(eq(project.userId, fixture.ownerId));
			expect(survivor?.deletedAt).toBeNull();
		});
	});

	describe('corporate account registration', () => {
		async function createVerifiedSignup(label: string) {
			const authUserId = `${label}-auth`;
			const email = `${label}@example.test`;
			await createAuthUser(authUserId, email);
			return { authUserId, email };
		}

		function submitOrganizationStep(params: { uid: string; email: string; slug: string }) {
			const formData = new FormData();
			formData.set('name', 'Signup organization');
			formData.set('slug', params.slug);
			const setCookies = new Map<string, string>();
			const result = signupOrganizationActions.default({
				request: new Request('https://example.test/signup/organization', {
					method: 'POST',
					body: formData
				}),
				locals: {
					session: { uid: params.uid, email: params.email, emailVerified: true },
					db
				},
				cookies: { set: (cookieName: string, value: string) => setCookies.set(cookieName, value) }
			} as unknown as Parameters<typeof signupOrganizationActions.default>[0]);
			return { result, setCookies };
		}

		it('does not create an organization before the account step', async () => {
			const slug = nextLabel('organization-step');
			const signup = await createVerifiedSignup(slug);

			const { result, setCookies } = submitOrganizationStep({
				uid: signup.authUserId,
				email: signup.email,
				slug
			});

			await expect(result).rejects.toMatchObject({
				status: 303,
				location: '/signup/account?userType=corporate'
			});
			expect(setCookies.get(PENDING_ORGANIZATION_COOKIE_NAME)).toEqual(expect.any(String));
			const created = await db.select().from(organization).where(eq(organization.slug, slug));
			expect(created).toHaveLength(0);
		});

		it('rejects a slug that another organization already uses at the organization step', async () => {
			const existing = await createOrganizationWithOwner(nextLabel('taken-slug'));
			const signup = await createVerifiedSignup(nextLabel('taken-slug-signup'));

			const { result } = submitOrganizationStep({
				uid: signup.authUserId,
				email: signup.email,
				slug: existing.slug
			});

			expect(await result).toMatchObject({ status: 409 });
		});

		it('creates the organization and its owner together at the account step', async () => {
			const slug = nextLabel('account-step');
			const signup = await createVerifiedSignup(slug);
			const pendingOrganizationCookie = await createPendingOrganizationCookie({
				uid: signup.authUserId,
				name: 'Account step organization',
				slug
			});

			await expect(
				signupAccountActions.default(
					signupAccountEvent({
						uid: signup.authUserId,
						email: signup.email,
						userType: 'corporate',
						pendingOrganizationCookie
					})
				)
			).rejects.toMatchObject({ status: 303, location: '/projects' });

			const [createdOrganization] = await db
				.select()
				.from(organization)
				.where(eq(organization.slug, slug));
			const [registered] = await db
				.select()
				.from(user)
				.where(eq(user.authUserId, signup.authUserId));
			expect(createdOrganization?.name).toBe('Account step organization');
			expect(registered).toMatchObject({
				organizationId: createdOrganization?.id,
				role: 'owner',
				userType: 'corporate'
			});
			expect(deletedCookies).toContain(PENDING_ORGANIZATION_COOKIE_NAME);
		});

		it('rejects the account step when the slug was taken after the organization step', async () => {
			const slug = nextLabel('raced-slug');
			const signup = await createVerifiedSignup(slug);
			const pendingOrganizationCookie = await createPendingOrganizationCookie({
				uid: signup.authUserId,
				name: 'Raced organization',
				slug
			});
			await db.insert(organization).values({ name: 'First come', slug });

			const result = await signupAccountActions.default(
				signupAccountEvent({
					uid: signup.authUserId,
					email: signup.email,
					userType: 'corporate',
					pendingOrganizationCookie
				})
			);

			expect(result).toMatchObject({ status: 409 });
			const organizations = await db.select().from(organization).where(eq(organization.slug, slug));
			expect(organizations).toHaveLength(1);
			const created = await db.select().from(user).where(eq(user.authUserId, signup.authUserId));
			expect(created).toHaveLength(0);
		});

		it('does not keep the organization when creating the owner fails', async () => {
			const slug = nextLabel('owner-insert-failure');
			const signup = await createVerifiedSignup(slug);
			const pendingOrganizationCookie = await createPendingOrganizationCookie({
				uid: signup.authUserId,
				name: 'Rolled back organization',
				slug
			});
			const triggerName = `reject_owner_insert_${sequence}`;
			await binding
				.prepare(
					`CREATE TRIGGER ${triggerName} BEFORE INSERT ON user WHEN NEW.auth_user_id = '${signup.authUserId}' BEGIN SELECT RAISE(ABORT, 'owner insert rejected'); END`
				)
				.run();
			try {
				const result = await signupAccountActions.default(
					signupAccountEvent({
						uid: signup.authUserId,
						email: signup.email,
						userType: 'corporate',
						pendingOrganizationCookie
					})
				);
				expect(result).toMatchObject({ status: 500 });
			} finally {
				await binding.prepare(`DROP TRIGGER ${triggerName}`).run();
			}

			const organizations = await db.select().from(organization).where(eq(organization.slug, slug));
			expect(organizations).toHaveLength(0);
		});

		it('returns the registered-email error and keeps no organization when the owner email is taken concurrently', async () => {
			const slug = nextLabel('concurrent-owner-email');
			const signup = await createVerifiedSignup(slug);
			const pendingOrganizationCookie = await createPendingOrganizationCookie({
				uid: signup.authUserId,
				name: 'Concurrent email organization',
				slug
			});
			const racingDb = createDb(
				bindingWithConcurrentUserInsert(() =>
					db.insert(user).values({ name: 'Invited', email: signup.email, userType: 'corporate' })
				)
			);

			const result = await signupAccountActions.default(
				signupAccountEvent({
					uid: signup.authUserId,
					email: signup.email,
					userType: 'corporate',
					pendingOrganizationCookie,
					database: racingDb
				})
			);

			expect(result).toMatchObject({ status: 403 });
			const organizations = await db.select().from(organization).where(eq(organization.slug, slug));
			expect(organizations).toHaveLength(0);
		});

		it('rejects the corporate account step without a pending organization cookie', async () => {
			const signup = await createVerifiedSignup(nextLabel('missing-cookie'));

			const result = await signupAccountActions.default(
				signupAccountEvent({ uid: signup.authUserId, email: signup.email, userType: 'corporate' })
			);

			expect(result).toMatchObject({ status: 403 });
		});

		it('rejects a pending organization cookie issued to another user', async () => {
			const slug = nextLabel('foreign-cookie');
			const signup = await createVerifiedSignup(slug);
			const pendingOrganizationCookie = await createPendingOrganizationCookie({
				uid: 'another-auth-user',
				name: 'Foreign organization',
				slug
			});

			const result = await signupAccountActions.default(
				signupAccountEvent({
					uid: signup.authUserId,
					email: signup.email,
					userType: 'corporate',
					pendingOrganizationCookie
				})
			);

			expect(result).toMatchObject({ status: 403 });
			const organizations = await db.select().from(organization).where(eq(organization.slug, slug));
			expect(organizations).toHaveLength(0);
		});
	});
});
