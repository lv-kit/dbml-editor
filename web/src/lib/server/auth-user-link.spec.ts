import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { getPlatformProxy } from 'wrangler';
import { and, eq } from 'drizzle-orm';
import { createDb, type DbClient } from '$lib/server/db';
import {
	authAccount,
	authEmailLock,
	authRateLimit,
	authSession,
	authUser,
	authVerification,
	organization,
	user
} from '$lib/server/db/schema';
import {
	claimBusinessUserFromMagicLink,
	findBusinessUserByAuthId,
	isMagicLinkVerificationPath
} from './auth-user-link';
import { load as projectsLoad } from '../../routes/projects/+page.server';
import { load as membersLoad } from '../../routes/organizations/[slug]/members/+page.server';
import { actions as memberActions } from '../../routes/organizations/[slug]/members/+page.server';
import { actions as signupAccountActions } from '../../routes/signup/account/+page.server';
import { load as loginLoad } from '../../routes/login/+page.server';
import { load as signupLoad } from '../../routes/signup/+page.server';
import { createAuth } from './auth';
import { hashMagicLinkToken } from './auth-email-lock';
import { getProviderAvailability } from '../../auth';
import { updateOrganizationMemberRole } from './services/organization';

describe('Better Auth business user linking with local D1', () => {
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

		for (const migrationFile of [
			'0000_cute_xavin.sql',
			'0001_exotic_the_watchers.sql',
			'0002_real_blue_blade.sql',
			'0003_common_sugar_man.sql'
		]) {
			const migration = await readFile(
				new URL(`../../../migrations/${migrationFile}`, import.meta.url),
				'utf8'
			);
			for (const statement of migration.split('--> statement-breakpoint')) {
				if (statement.trim()) await binding.prepare(statement).run();
			}
		}
	});

	beforeEach(async () => {
		await db.delete(authRateLimit);
	});

	afterAll(async () => {
		await dispose?.();
	});

	async function createFixture(label: string) {
		sequence += 1;
		const email = `${label}-${sequence}@example.test`;
		const authId = `auth-${label}-${sequence}`;
		const [organizationRow] = await db
			.insert(organization)
			.values({ name: `${label} organization`, slug: `${label}-${sequence}` })
			.returning({ id: organization.id });
		const [businessUser] = await db
			.insert(user)
			.values({
				name: `${label} member`,
				email,
				userType: 'corporate',
				role: 'admin',
				organizationId: organizationRow.id
			})
			.returning();
		await db.insert(authUser).values({
			id: authId,
			name: `${label} auth user`,
			email,
			emailVerified: false,
			createdAt: new Date(),
			updatedAt: new Date()
		});
		return { email, authId, organizationId: organizationRow.id, businessUser };
	}

	function createAuthWithEmailCapture(
		capturedUrls: string[],
		capturedSenders: string[] = [],
		emailFrom = 'auth@example.test',
		testBinding: D1Database = binding,
		testDb: DbClient = db
	) {
		const event = {
			platform: {
				env: {
					DB: testBinding,
					EMAIL: {
						async send(message: { from: string; text: string }) {
							const url = message.text.match(/https?:\/\/[^\s]+/)?.[0];
							if (!url) throw new Error('magic link was not included in the mock email');
							capturedUrls.push(url);
							capturedSenders.push(message.from);
							return { messageId: 'mock-message' };
						}
					},
					AUTH_EMAIL_FROM: emailFrom,
					BETTER_AUTH_URL: 'http://localhost:5173',
					BETTER_AUTH_SECRET: 'test-only-secret-with-more-than-thirty-two-characters',
					GOOGLE_CLIENT_ID: 'test-google-client',
					GOOGLE_CLIENT_SECRET: 'test-google-secret',
					MICROSOFT_CLIENT_ID: 'test-microsoft-client',
					MICROSOFT_CLIENT_SECRET: 'test-microsoft-secret'
				}
			},
			locals: { db: testDb }
		};
		return createAuth(event as never);
	}

	it('rejects a stale OAuth session insert after magic-link verification', async () => {
		const isolatedPlatform = await getPlatformProxy<{ DB: D1Database }>({
			configPath: resolve(process.cwd(), 'wrangler.jsonc'),
			persist: false,
			remoteBindings: false
		});
		const isolatedBinding = isolatedPlatform.env.DB;
		let oauthSessionInsertReached!: () => void;
		let resumeOAuthSessionInsert!: () => void;
		const insertReached = new Promise<void>((resolveReached) => {
			oauthSessionInsertReached = resolveReached;
		});
		const resumeInsert = new Promise<void>((resolveInsert) => {
			resumeOAuthSessionInsert = resolveInsert;
		});
		let pausedSessionInsert = false;
		let authSessionInsertCount = 0;
		const preparedAuthSessionStatements: string[] = [];
		const preparedAuthTables = new Set<string>();
		const barrierBinding = new Proxy(isolatedBinding, {
			get(target, property) {
				if (property === 'prepare') {
					return (sql: string) => {
						if (/auth_session/i.test(sql)) preparedAuthSessionStatements.push(sql);
						for (const table of ['auth_user', 'auth_account', 'auth_email_lock', 'auth_session']) {
							if (sql.includes(table)) preparedAuthTables.add(table);
						}
						const statement = target.prepare(sql);
						const wrapStatement = (prepared: D1PreparedStatement): D1PreparedStatement =>
							new Proxy(prepared, {
								get(query, method) {
									if (method === 'bind') {
										return (...values: unknown[]) => wrapStatement(query.bind(...values));
									}
									if (
										method === 'run' ||
										method === 'all' ||
										method === 'first' ||
										method === 'raw'
									) {
										return async (...args: unknown[]) => {
											if (/insert\s+into\s+["`]?auth_session["`]?/i.test(sql)) {
												authSessionInsertCount += 1;
												if (authSessionInsertCount === 2 && !pausedSessionInsert) {
													pausedSessionInsert = true;
													oauthSessionInsertReached();
													await resumeInsert;
												}
											}
											return Reflect.apply(Reflect.get(query, method, query), query, args);
										};
									}
									const value = Reflect.get(query, method, query);
									return typeof value === 'function' ? value.bind(query) : value;
								}
							});
						return wrapStatement(statement);
					};
				}
				const value = Reflect.get(target, property, target);
				return typeof value === 'function' ? value.bind(target) : value;
			}
		}) as D1Database;
		const barrierDb = createDb(barrierBinding);
		const priorFetch = globalThis.fetch;
		const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
		let oauthCallbackWork!: Promise<Response>;
		try {
			for (const migrationFile of [
				'0000_cute_xavin.sql',
				'0001_exotic_the_watchers.sql',
				'0002_real_blue_blade.sql',
				'0003_common_sugar_man.sql'
			]) {
				const migration = await readFile(
					new URL(`../../../migrations/${migrationFile}`, import.meta.url),
					'utf8'
				);
				for (const statement of migration.split('--> statement-breakpoint')) {
					if (statement.trim()) await isolatedBinding.prepare(statement).run();
				}
			}
			const authUserId = 'verified-oauth-race-user';
			await barrierDb.insert(authUser).values({
				id: authUserId,
				name: 'Verified OAuth user',
				email: 'stale-session-race@example.test',
				emailVerified: true,
				sessionEpoch: 0,
				createdAt: new Date(),
				updatedAt: new Date()
			});
			await barrierDb.insert(authAccount).values({
				id: 'verified-oauth-race-account',
				accountId: 'stale-session-attacker',
				providerId: 'google',
				userId: authUserId,
				sessionEpoch: 0,
				createdAt: new Date(),
				updatedAt: new Date()
			});
			const [org] = await barrierDb
				.insert(organization)
				.values({ name: 'Race organization', slug: 'stale-session-race' })
				.returning({ id: organization.id });
			const [businessUser] = await barrierDb
				.insert(user)
				.values({
					name: 'Race member',
					email: 'stale-session-race@example.test',
					userType: 'corporate',
					role: 'admin',
					organizationId: org.id
				})
				.returning();
			const magicLinkUrls: string[] = [];
			const auth = createAuthWithEmailCapture(
				magicLinkUrls,
				[],
				'auth@example.test',
				barrierBinding,
				barrierDb
			);
			const { privateKey, publicKey } = await generateKeyPair('RS256');
			const jwk = await exportJWK(publicKey);
			globalThis.fetch = async (input: RequestInfo | URL) => {
				const url = new URL(input instanceof Request ? input.url : input.toString());
				if (url.hostname === 'oauth2.googleapis.com' && url.pathname === '/token') {
					return new Response(
						JSON.stringify({
							access_token: 'test-access-token',
							token_type: 'Bearer',
							expires_in: 3600,
							scope: 'openid email profile',
							id_token: await new SignJWT({
								email: 'stale-session-race@example.test',
								email_verified: true,
								name: 'Unverified OAuth user'
							})
								.setProtectedHeader({ alg: 'RS256', kid: 'race-key' })
								.setIssuer('https://accounts.google.com')
								.setAudience('test-google-client')
								.setSubject('stale-session-attacker')
								.setIssuedAt()
								.setExpirationTime('5m')
								.sign(privateKey)
						}),
						{ headers: { 'content-type': 'application/json' } }
					);
				}
				if (url.hostname === 'www.googleapis.com' && url.pathname === '/oauth2/v3/certs') {
					return new Response(
						JSON.stringify({
							keys: [{ ...jwk, kid: 'race-key', alg: 'RS256', use: 'sig' }]
						}),
						{ headers: { 'content-type': 'application/json' } }
					);
				}
				throw new Error('Unexpected external request in isolated auth test');
			};

			const startOAuth = () =>
				callAuth(auth, '/sign-in/social', {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({
						provider: 'google',
						callbackURL: '/projects',
						disableRedirect: true
					})
				});
			const completeOAuth = async (code: string) => {
				const oauthStart = await startOAuth();
				const oauthStartBody = (await oauthStart.json()) as { url: string };
				const oauthURL = new URL(oauthStartBody.url);
				const callbackURL = new URL('/api/auth/callback/google', 'http://localhost:5173');
				callbackURL.searchParams.set('code', code);
				callbackURL.searchParams.set('state', oauthURL.searchParams.get('state') ?? '');
				return auth.handler(
					new Request(callbackURL, {
						headers: {
							origin: 'http://localhost:5173',
							cookie: setCookiePairs(oauthStart).join('; ')
						}
					})
				);
			};
			const initialOAuthCallback = await completeOAuth('stale-session-initial-code');
			const priorAttackerCookie = setCookiePairs(initialOAuthCallback).find((value) =>
				value.startsWith('better-auth.session_token=')
			);
			expect(priorAttackerCookie).toBeDefined();
			if (!priorAttackerCookie)
				throw new Error('Initial OAuth callback did not return a session cookie');
			oauthCallbackWork = completeOAuth('stale-session-race-code');
			const barrierReached = await Promise.race([
				insertReached.then(() => true),
				new Promise<boolean>((resolveTimeout) => setTimeout(() => resolveTimeout(false), 10_000))
			]);
			if (!barrierReached) {
				const callback = await oauthCallbackWork;
				const location = new URL(callback.headers.get('location') ?? '/', 'http://localhost:5173');
				const tablesBeforeDiagnostics = [...preparedAuthTables];
				const [authUserRow] = await barrierDb
					.select({ emailVerified: authUser.emailVerified, sessionEpoch: authUser.sessionEpoch })
					.from(authUser)
					.where(eq(authUser.id, authUserId));
				const accounts = await barrierDb
					.select({ id: authAccount.id })
					.from(authAccount)
					.where(eq(authAccount.userId, authUserId));
				const matchingAccounts = await barrierDb
					.select({ id: authAccount.id })
					.from(authAccount)
					.where(
						and(
							eq(authAccount.userId, authUserId),
							eq(authAccount.providerId, 'google'),
							eq(authAccount.sessionEpoch, authUserRow?.sessionEpoch ?? -1)
						)
					);
				const lockRows = await barrierDb.select({ email: authEmailLock.email }).from(authEmailLock);
				throw new Error(
					`OAuth callback finished before the barrier: status=${callback.status}, error=${location.searchParams.get('error')}, userVerified=${authUserRow?.emailVerified}, epoch=${authUserRow?.sessionEpoch}, accounts=${accounts.length}, matchingAccounts=${matchingAccounts.length}, locks=${lockRows.length}, preparedSessionSql=${preparedAuthSessionStatements.length}, tablesBeforeDiagnostics=${tablesBeforeDiagnostics.join(',')}, sessionSql=${preparedAuthSessionStatements.map((sql) => sql.slice(0, 100)).join('|')}`
				);
			}

			const magicLinkStart = await callAuth(auth, '/sign-in/magic-link', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					email: 'stale-session-race@example.test',
					callbackURL: '/login/email-callback'
				})
			});
			expect(magicLinkStart.status).toBe(200);
			expect(magicLinkUrls).toHaveLength(1);
			await barrierDb
				.update(authEmailLock)
				.set({ expiresAt: new Date(0) })
				.where(eq(authEmailLock.email, 'stale-session-race@example.test'));
			const magicLinkVerification = await auth.handler(
				new Request(magicLinkUrls[0], { headers: { origin: 'http://localhost:5173' } })
			);
			resumeOAuthSessionInsert();
			const oauthCallback = await oauthCallbackWork;
			expect([302, 303]).toContain(magicLinkVerification.status);
			expect(oauthCallback.status).toBe(500);

			expect(
				setCookiePairs(oauthCallback).some((value) =>
					value.startsWith('better-auth.session_token=')
				)
			).toBe(false);
			const staleSessionResponse = await callAuth(auth, '/get-session', {
				headers: { cookie: priorAttackerCookie }
			});
			expect(await staleSessionResponse.json()).toBeNull();
			await expect(
				projectsLoad({
					locals: {
						session: null,
						db: barrierDb
					},
					url: new URL('http://localhost:5173/projects')
				} as Parameters<typeof projectsLoad>[0])
			).rejects.toMatchObject({
				status: 303,
				location: '/login'
			});
			const verifiedCookie = setCookiePairs(magicLinkVerification).find((value) =>
				value.startsWith('better-auth.session_token=')
			);
			expect(verifiedCookie).toBeDefined();
			if (!verifiedCookie) throw new Error('Magic link did not return a verified session cookie');
			const verifiedSessionResponse = await callAuth(auth, '/get-session', {
				headers: { cookie: verifiedCookie }
			});
			const verifiedSession = (await verifiedSessionResponse.json()) as {
				user: { id: string; email: string; emailVerified: boolean };
			};
			expect(verifiedSession.user.emailVerified).toBe(true);
			const authorizedBusinessRoute = await projectsLoad({
				locals: {
					session: {
						uid: verifiedSession.user.id,
						email: verifiedSession.user.email,
						name: 'Verified user',
						emailVerified: verifiedSession.user.emailVerified
					},
					db: barrierDb
				},
				url: new URL('http://localhost:5173/projects')
			} as Parameters<typeof projectsLoad>[0]);
			expect(authorizedBusinessRoute).toMatchObject({ user: { id: businessUser.id } });
		} finally {
			resumeOAuthSessionInsert();
			consoleErrorSpy.mockRestore();
			globalThis.fetch = priorFetch;
			await isolatedPlatform.dispose();
		}
	}, 30_000);

	function createAuthWithoutEmailService() {
		const event = {
			platform: {
				env: {
					DB: binding,
					BETTER_AUTH_URL: 'http://localhost:5173',
					BETTER_AUTH_SECRET: 'test-only-secret-with-more-than-thirty-two-characters',
					GOOGLE_CLIENT_ID: 'test-google-client',
					GOOGLE_CLIENT_SECRET: 'test-google-secret',
					MICROSOFT_CLIENT_ID: 'test-microsoft-client',
					MICROSOFT_CLIENT_SECRET: 'test-microsoft-secret'
				}
			},
			locals: { db }
		};
		return event;
	}

	async function callAuth(auth: ReturnType<typeof createAuth>, path: string, init?: RequestInit) {
		const headers = new Headers(init?.headers);
		headers.set('origin', 'http://localhost:5173');
		// These scenarios exercise account linking, not throttling, so each call starts unthrottled.
		await db.delete(authRateLimit);
		return auth.handler(
			new Request(`http://localhost:5173/api/auth${path}`, {
				...init,
				headers
			})
		);
	}

	function setCookiePairs(response: Response): string[] {
		const headers = response.headers.getSetCookie();
		return headers
			.flatMap((header) => header.split(/, (?=[^;]+=)/))
			.map((header) => header.split(';', 1)[0]);
	}

	function joinCookies(...cookieGroups: string[][]): string {
		const cookies = new Map<string, string>();
		for (const cookie of cookieGroups.flat()) {
			const separatorIndex = cookie.indexOf('=');
			cookies.set(cookie.slice(0, separatorIndex), cookie);
		}
		return [...cookies.values()].join('; ');
	}

	async function getConfiguredSenderAddress() {
		const envExample = await readFile(resolve(process.cwd(), '.env.example'), 'utf8');
		const productionConfig = JSON.parse(
			await readFile(resolve(process.cwd(), 'wrangler.production.jsonc.example'), 'utf8')
		) as { send_email?: Array<{ allowed_sender_addresses?: string[] }> };
		const sender = envExample.match(/^AUTH_EMAIL_FROM=(.+)$/m)?.[1]?.trim();
		if (!sender) throw new Error('AUTH_EMAIL_FROM is missing from the environment example');
		const allowedSenders = productionConfig.send_email?.flatMap(
			(binding) => binding.allowed_sender_addresses ?? []
		);
		return { sender, allowedSenders: allowedSenders ?? [] };
	}

	it('links only after verified magic link completion and preserves business role', async () => {
		const fixture = await createFixture('verified');
		const linked = await claimBusinessUserFromMagicLink(db, {
			id: fixture.authId,
			email: fixture.email.toUpperCase(),
			emailVerified: true
		});

		expect(linked?.id).toBe(fixture.businessUser.id);
		expect(linked?.authUserId).toBe(fixture.authId);
		expect(linked?.role).toBe('admin');
		expect(linked?.organizationId).toBe(fixture.organizationId);
	});

	it('rejects unverified email and only matches the exact magic-link callback route', async () => {
		const fixture = await createFixture('unverified');
		expect(
			await claimBusinessUserFromMagicLink(db, {
				id: fixture.authId,
				email: fixture.email,
				emailVerified: false
			})
		).toBeNull();
		expect(isMagicLinkVerificationPath('/magic-link/verify')).toBe(true);
		expect(isMagicLinkVerificationPath('/callback/microsoft')).toBe(false);
		expect(isMagicLinkVerificationPath('/magic-link/verify-extra')).toBe(false);
	});

	it('allows only one competing account to claim and makes same-account replay idempotent', async () => {
		const fixture = await createFixture('race');
		const competingId = `${fixture.authId}-competing`;
		await db.insert(authUser).values({
			id: competingId,
			name: 'Competing auth user',
			email: `${competingId}@example.test`,
			emailVerified: true,
			createdAt: new Date(),
			updatedAt: new Date()
		});

		const results = await Promise.allSettled([
			claimBusinessUserFromMagicLink(db, {
				id: fixture.authId,
				email: fixture.email,
				emailVerified: true
			}),
			claimBusinessUserFromMagicLink(db, {
				id: competingId,
				email: fixture.email,
				emailVerified: true
			})
		]);
		expect(results.every((result) => result.status === 'fulfilled')).toBe(true);
		expect(
			results.filter((result) => result.status === 'fulfilled' && result.value !== null)
		).toHaveLength(1);
		expect(
			results.filter((result) => result.status === 'fulfilled' && result.value === null)
		).toHaveLength(1);

		const [savedBusinessUser] = await db
			.select()
			.from(user)
			.where(eq(user.id, fixture.businessUser.id));
		expect([fixture.authId, competingId]).toContain(savedBusinessUser?.authUserId);
		if (!savedBusinessUser?.authUserId) throw new Error('the winning account was not saved');
		const replay = await claimBusinessUserFromMagicLink(db, {
			id: savedBusinessUser.authUserId,
			email: fixture.email,
			emailVerified: true
		});
		expect(replay?.authUserId).toBe(savedBusinessUser.authUserId);
		const otherAccount =
			savedBusinessUser.authUserId === fixture.authId ? competingId : fixture.authId;
		expect(
			await claimBusinessUserFromMagicLink(db, {
				id: otherAccount,
				email: fixture.email,
				emailVerified: true
			})
		).toBeNull();
	});

	it('keeps OAuth login available without Email Service but marks new registration unavailable', async () => {
		const event = createAuthWithoutEmailService();
		const providers = getProviderAvailability(event as never);
		expect(providers.find((provider) => provider.id === 'google')).toMatchObject({
			ready: true,
			registrationReady: false
		});
		expect(providers.find((provider) => provider.id === 'microsoft')).toMatchObject({
			ready: true,
			registrationReady: false
		});
		expect(providers.find((provider) => provider.id === 'email')).toMatchObject({
			ready: false,
			registrationReady: false
		});

		const auth = createAuth(event as never);
		const oauthStart = await callAuth(auth, '/sign-in/social', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				provider: 'microsoft',
				callbackURL: '/signup',
				disableRedirect: true
			})
		});
		expect(oauthStart.status).toBe(200);

		const signup = await signupLoad({
			locals: {
				session: { uid: 'oauth-only-user', email: 'new-user@example.test', emailVerified: false },
				db
			},
			url: new URL('https://example.test/signup')
		} as Parameters<typeof signupLoad>[0]);
		if (!signup || !('oauthRegistrationReady' in signup)) {
			throw new Error('OAuth-only signup state did not load');
		}
		expect(signup).toMatchObject({ emailProviderReady: false, oauthRegistrationReady: false });
	});

	it('uses a bare sender address listed by the production Email Service binding', async () => {
		const { sender, allowedSenders } = await getConfiguredSenderAddress();
		expect(sender).toMatch(/^[^\s<>@]+@[^\s<>@]+$/);
		expect(allowedSenders).toContain(sender);
	});

	it('does not authorize an unlinked member by email, then authorizes by Better Auth ID', async () => {
		const fixture = await createFixture('authorization');
		const deniedLoad = projectsLoad({
			locals: { session: { uid: `${fixture.authId}-wrong`, email: fixture.email }, db }
		} as Parameters<typeof projectsLoad>[0]);
		await expect(deniedLoad).rejects.toMatchObject({ status: 303, location: '/signup' });

		await db
			.update(user)
			.set({ authUserId: fixture.authId })
			.where(eq(user.id, fixture.businessUser.id));
		const wrongIdentityLoad = projectsLoad({
			locals: { session: { uid: `${fixture.authId}-wrong`, email: fixture.email }, db }
		} as Parameters<typeof projectsLoad>[0]);
		await expect(wrongIdentityLoad).rejects.toMatchObject({ status: 303, location: '/signup' });
		const allowed = await projectsLoad({
			locals: { session: { uid: fixture.authId, email: 'changed@example.test' }, db }
		} as Parameters<typeof projectsLoad>[0]);
		if (!allowed || !('user' in allowed)) throw new Error('linked project user did not load');
		expect(allowed.user.id).toBe(fixture.businessUser.id);
	});

	it('denies member-management actions when only the email matches an owner', async () => {
		const fixture = await createFixture('role-bypass');
		await db
			.update(user)
			.set({ authUserId: fixture.authId })
			.where(eq(user.id, fixture.businessUser.id));
		const [target] = await db
			.insert(user)
			.values({
				name: 'Target member',
				email: `target-${sequence}@example.test`,
				userType: 'corporate',
				role: 'member',
				organizationId: fixture.organizationId
			})
			.returning({ id: user.id });
		const formData = new FormData();
		formData.set('targetUserId', String(target.id));
		formData.set('role', 'admin');

		const result = await memberActions.updateRole({
			request: new Request('https://example.test/organizations/role-bypass/members', {
				method: 'POST',
				body: formData
			}),
			params: { slug: `role-bypass-${sequence}` },
			locals: { session: { uid: `${fixture.authId}-wrong`, email: fixture.email }, db }
		} as Parameters<typeof memberActions.updateRole>[0]);
		expect(result).toMatchObject({ status: 403 });
	});

	it('does not grant privileged roles to members before mailbox verification', async () => {
		const fixture = await createFixture('unverified-role');
		await db
			.update(user)
			.set({ authUserId: fixture.authId })
			.where(eq(user.id, fixture.businessUser.id));
		const targetEmail = `pending-${sequence}@example.test`;
		const [target] = await db
			.insert(user)
			.values({
				name: 'Pending member',
				email: targetEmail,
				userType: 'corporate',
				role: 'member',
				organizationId: fixture.organizationId
			})
			.returning({ id: user.id });

		const updateForm = new FormData();
		updateForm.set('targetUserId', String(target.id));
		updateForm.set('role', 'admin');
		const updateResult = await memberActions.updateRole({
			request: new Request(
				`https://example.test/organizations/unverified-role-${sequence}/members`,
				{
					method: 'POST',
					body: updateForm
				}
			),
			params: { slug: `unverified-role-${sequence}` },
			locals: { session: { uid: fixture.authId, email: fixture.email }, db }
		} as Parameters<typeof memberActions.updateRole>[0]);
		expect(updateResult).toMatchObject({ status: 403 });

		const verifiedAuthId = `verified-target-${sequence}`;
		const now = new Date();
		await db.insert(authUser).values({
			id: verifiedAuthId,
			name: 'Pending member',
			email: targetEmail,
			emailVerified: false,
			createdAt: now,
			updatedAt: now
		});
		await db.update(user).set({ authUserId: verifiedAuthId }).where(eq(user.id, target.id));
		const unverifiedIdentityForm = new FormData();
		unverifiedIdentityForm.set('targetUserId', String(target.id));
		unverifiedIdentityForm.set('role', 'admin');
		const unverifiedIdentityResult = await memberActions.updateRole({
			request: new Request(
				`https://example.test/organizations/unverified-role-${sequence}/members`,
				{
					method: 'POST',
					body: unverifiedIdentityForm
				}
			),
			params: { slug: `unverified-role-${sequence}` },
			locals: { session: { uid: fixture.authId, email: fixture.email }, db }
		} as Parameters<typeof memberActions.updateRole>[0]);
		expect(unverifiedIdentityResult).toMatchObject({ status: 403 });
		await db.update(authUser).set({ emailVerified: true }).where(eq(authUser.id, verifiedAuthId));
		const claimedTarget = await claimBusinessUserFromMagicLink(db, {
			id: verifiedAuthId,
			email: targetEmail,
			emailVerified: true
		});
		expect(claimedTarget?.id).toBe(target.id);
		const verifiedUpdateForm = new FormData();
		verifiedUpdateForm.set('targetUserId', String(target.id));
		verifiedUpdateForm.set('role', 'admin');
		const verifiedUpdateResult = await memberActions.updateRole({
			request: new Request(
				`https://example.test/organizations/unverified-role-${sequence}/members`,
				{
					method: 'POST',
					body: verifiedUpdateForm
				}
			),
			params: { slug: `unverified-role-${sequence}` },
			locals: { session: { uid: fixture.authId, email: fixture.email }, db }
		} as Parameters<typeof memberActions.updateRole>[0]);
		expect(verifiedUpdateResult).toMatchObject({ success: true });

		const addForm = new FormData();
		addForm.set('name', 'Unverified admin');
		addForm.set('email', `unverified-admin-${sequence}@example.test`);
		addForm.set('role', 'admin');
		const addResult = await memberActions.add({
			request: new Request(
				`https://example.test/organizations/unverified-role-${sequence}/members`,
				{
					method: 'POST',
					body: addForm
				}
			),
			params: { slug: `unverified-role-${sequence}` },
			locals: { session: { uid: fixture.authId, email: fixture.email }, db }
		} as Parameters<typeof memberActions.add>[0]);
		expect(addResult).toMatchObject({ status: 403 });
	});

	it('rechecks linked identity and email verification in the privileged role update', async () => {
		const fixture = await createFixture('role-update-race');
		await db
			.update(user)
			.set({ authUserId: fixture.authId })
			.where(eq(user.id, fixture.businessUser.id));
		const targetEmail = `role-update-race-target-${sequence}@example.test`;
		const targetAuthId = `role-update-race-auth-${sequence}`;
		await db.insert(authUser).values({
			id: targetAuthId,
			name: 'Verified target',
			email: targetEmail,
			emailVerified: true,
			createdAt: new Date(),
			updatedAt: new Date()
		});
		const [target] = await db
			.insert(user)
			.values({
				name: 'Verified target',
				email: targetEmail,
				userType: 'corporate',
				role: 'member',
				organizationId: fixture.organizationId,
				authUserId: targetAuthId
			})
			.returning({ id: user.id });

		await db.update(user).set({ authUserId: null }).where(eq(user.id, target.id));
		const unlinkRaceResult = await updateOrganizationMemberRole(db, {
			organizationId: fixture.organizationId,
			userId: target.id,
			role: 'admin',
			expectedAuthUserId: targetAuthId
		});
		expect(unlinkRaceResult).toBe(false);

		await db.update(user).set({ authUserId: targetAuthId }).where(eq(user.id, target.id));
		await db.update(authUser).set({ emailVerified: false }).where(eq(authUser.id, targetAuthId));
		const verificationRaceResult = await updateOrganizationMemberRole(db, {
			organizationId: fixture.organizationId,
			userId: target.id,
			role: 'admin',
			expectedAuthUserId: targetAuthId
		});
		expect(verificationRaceResult).toBe(false);

		const [savedTarget] = await db.select().from(user).where(eq(user.id, target.id));
		expect(savedTarget).toMatchObject({ role: 'member', authUserId: targetAuthId });
	});

	it('does not create a business account from a matching email alone', async () => {
		const fixture = await createFixture('signup-email');
		const formData = new FormData();
		formData.set('name', 'Attacker');
		formData.set('userType', 'personal');

		const result = await signupAccountActions.default({
			request: new Request('https://example.test/signup/account', {
				method: 'POST',
				body: formData
			}),
			locals: { session: { uid: `${fixture.authId}-wrong`, email: fixture.email }, db },
			cookies: { get: () => undefined, delete: () => undefined }
		} as unknown as Parameters<typeof signupAccountActions.default>[0]);
		expect(result).toMatchObject({ status: 403 });
		const [savedBusinessUser] = await db
			.select()
			.from(user)
			.where(eq(user.id, fixture.businessUser.id));
		expect(savedBusinessUser?.authUserId).toBeNull();
	});

	it('lets an OAuth session request a magic link for its matching unlinked member email', async () => {
		const fixture = await createFixture('oauth-member');
		const locals = {
			session: { uid: fixture.authId, email: fixture.email },
			db
		};
		const login = await loginLoad({
			locals,
			url: new URL('https://example.test/login?returnTo=/signup')
		} as Parameters<typeof loginLoad>[0]);
		const signup = await signupLoad({
			locals,
			url: new URL('https://example.test/signup')
		} as Parameters<typeof signupLoad>[0]);

		if (!login || !('providers' in login) || !signup || !('requiresMagicLink' in signup)) {
			throw new Error('magic link recovery page data did not load');
		}
		expect(login.magicLinkOnlyEmail).toBe(fixture.email);
		expect(signup.requiresMagicLink).toBe(true);
	});

	it('returns only the member columns needed by the organization page', async () => {
		const fixture = await createFixture('columns');
		await db
			.update(user)
			.set({ authUserId: fixture.authId })
			.where(eq(user.id, fixture.businessUser.id));
		const result = await membersLoad({
			params: { slug: `${'columns'}-${sequence}` },
			url: new URL('https://example.test/organizations/columns/members'),
			locals: { session: { uid: fixture.authId, email: fixture.email }, db }
		} as Parameters<typeof membersLoad>[0]);
		if (!result || !('members' in result)) throw new Error('organization members did not load');
		expect(result.members[0]).toMatchObject({
			id: fixture.businessUser.id,
			name: fixture.businessUser.name,
			email: fixture.email,
			role: 'admin'
		});
		expect(Object.keys(result.members[0]).sort()).toEqual(['email', 'id', 'name', 'role']);
		expect(result.currentUser).toMatchObject({
			id: fixture.businessUser.id,
			name: fixture.businessUser.name,
			email: fixture.email,
			role: 'admin'
		});
		expect(Object.keys(result.currentUser ?? {}).sort()).toEqual(['email', 'id', 'name', 'role']);
	});

	it('does not resolve deleted business users', async () => {
		const fixture = await createFixture('deleted');
		await db
			.update(user)
			.set({ authUserId: fixture.authId, deletedAt: new Date() })
			.where(eq(user.id, fixture.businessUser.id));
		expect(await findBusinessUserByAuthId(db, fixture.authId)).toBeNull();
	});

	it('verifies magic link after OAuth, blocks unproven signup/relogin, and supports explicit relinking', async () => {
		const fixture = await createFixture('api-magic-link');
		await db.delete(authUser).where(eq(authUser.id, fixture.authId));
		const magicLinkUrls: string[] = [];
		const auth = createAuthWithEmailCapture(magicLinkUrls);
		const { privateKey, publicKey } = await generateKeyPair('RS256');
		const jwk = await exportJWK(publicKey);
		const attackerGoogleSubject = `attacker-google-${sequence}`;
		let googleSubject = attackerGoogleSubject;
		const priorFetch = globalThis.fetch;
		vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = new URL(input instanceof Request ? input.url : input.toString());
			if (url.hostname === 'oauth2.googleapis.com' && url.pathname === '/token') {
				return new Response(
					JSON.stringify({
						access_token: 'test-access-token',
						token_type: 'Bearer',
						expires_in: 3600,
						scope: 'openid email profile',
						id_token: await new SignJWT({
							email: fixture.email,
							email_verified: true,
							name: 'Attacker OAuth User'
						})
							.setProtectedHeader({ alg: 'RS256', kid: 'test-google-key' })
							.setIssuer('https://accounts.google.com')
							.setAudience('test-google-client')
							.setSubject(googleSubject)
							.setIssuedAt()
							.setExpirationTime('5m')
							.sign(privateKey)
					}),
					{ headers: { 'content-type': 'application/json' } }
				);
			}
			if (url.hostname === 'www.googleapis.com' && url.pathname === '/oauth2/v3/certs') {
				return new Response(
					JSON.stringify({ keys: [{ ...jwk, kid: 'test-google-key', alg: 'RS256', use: 'sig' }] }),
					{ headers: { 'content-type': 'application/json' } }
				);
			}
			throw new Error(
				`Unexpected external request: ${url.hostname}${url.pathname} ${String(init?.method ?? 'GET')}`
			);
		});

		try {
			const oauthStart = await callAuth(auth, '/sign-in/social', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					provider: 'google',
					callbackURL: 'http://localhost:5173/signup',
					errorCallbackURL: '/login?error=oauth',
					disableRedirect: true
				})
			});
			expect(oauthStart.status).toBe(200);
			const oauthInitiation = (await oauthStart.json()) as { url: string };
			const oauthUrl = new URL(oauthInitiation.url);
			const callbackUrl = new URL('/api/auth/callback/google', 'http://localhost:5173');
			callbackUrl.searchParams.set('code', `mock-oauth-code-${sequence}`);
			callbackUrl.searchParams.set('state', oauthUrl.searchParams.get('state') ?? '');
			const oauthCallback = await auth.handler(
				new Request(callbackUrl, {
					headers: {
						origin: 'http://localhost:5173',
						cookie: setCookiePairs(oauthStart).join('; ')
					}
				})
			);
			expect([302, 303]).toContain(oauthCallback.status);
			const attackerCookies = setCookiePairs(oauthCallback);
			const attackerCookie = attackerCookies.find((value) =>
				value.startsWith('better-auth.session_token=')
			);
			expect(attackerCookie).toBeDefined();
			if (!attackerCookie) throw new Error('OAuth callback did not return a session cookie');
			const attackerSessionResponse = await callAuth(auth, '/get-session', {
				headers: { cookie: attackerCookie }
			});
			const attackerSession = (await attackerSessionResponse.json()) as {
				user: { id: string; emailVerified: boolean };
			};
			expect(attackerSession.user).toMatchObject({ email: fixture.email, emailVerified: false });
			const [unprovenAuthUser] = await db
				.select()
				.from(authUser)
				.where(eq(authUser.id, attackerSession.user.id));
			expect(unprovenAuthUser?.emailVerified).toBe(false);
			const unverifiedSignup = await signupAccountActions.default({
				request: new Request('https://example.test/signup/account', {
					method: 'POST',
					body: new FormData()
				}),
				locals: {
					session: {
						uid: attackerSession.user.id,
						email: fixture.email,
						name: 'Attacker OAuth User',
						emailVerified: false
					},
					db
				},
				cookies: { get: () => undefined, delete: () => undefined }
			} as unknown as Parameters<typeof signupAccountActions.default>[0]);
			expect(unverifiedSignup).toMatchObject({ status: 403 });

			const sendResponse = await callAuth(auth, '/sign-in/magic-link', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					email: fixture.email,
					callbackURL: 'http://localhost:5173/login/email-callback?returnTo=%2Fprojects',
					errorCallbackURL: '/login?error=magic-link'
				})
			});
			expect(sendResponse.status).toBe(200);
			expect(magicLinkUrls).toHaveLength(1);
			const expiredToken = new URL(magicLinkUrls[0]).searchParams.get('token');
			if (!expiredToken) throw new Error('mock email did not contain a token');
			await db
				.update(authVerification)
				.set({ expiresAt: new Date(Date.now() - 1_000) })
				.where(
					eq(authVerification.identifier, `magic-link:${await hashMagicLinkToken(expiredToken)}`)
				);
			const expiredVerifyResponse = await auth.handler(
				new Request(magicLinkUrls[0], { headers: { origin: 'http://localhost:5173' } })
			);
			expect([302, 303]).toContain(expiredVerifyResponse.status);
			const expiredLocation = new URL(
				expiredVerifyResponse.headers.get('location') ?? '/login',
				'http://localhost:5173'
			);
			expect(expiredLocation.pathname).toBe('/login');
			expect(expiredLocation.searchParams.get('error')).toBe('INVALID_TOKEN');
			const expiredErrorPage = await loginLoad({
				locals: { session: null, db },
				url: expiredLocation
			} as Parameters<typeof loginLoad>[0]);
			if (!expiredErrorPage || !('errorMessage' in expiredErrorPage)) {
				throw new Error('expired-link error message did not load');
			}
			expect(expiredErrorPage.errorMessage).toContain('期限切れ');

			const secondSendResponse = await callAuth(auth, '/sign-in/magic-link', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					email: fixture.email,
					callbackURL: 'http://localhost:5173/login/email-callback?returnTo=%2Fprojects',
					errorCallbackURL: '/login?error=magic-link'
				})
			});
			expect(secondSendResponse.status).toBe(200);
			expect(magicLinkUrls).toHaveLength(2);

			const verifyResponse = await auth.handler(
				new Request(magicLinkUrls[1], { headers: { origin: 'http://localhost:5173' } })
			);
			expect([302, 303]).toContain(verifyResponse.status);
			const replayedLink = await auth.handler(
				new Request(magicLinkUrls[1], { headers: { origin: 'http://localhost:5173' } })
			);
			expect([302, 303]).toContain(replayedLink.status);
			const replayLocation = new URL(
				replayedLink.headers.get('location') ?? '/login',
				'http://localhost:5173'
			);
			expect(replayLocation.pathname).toBe('/login');
			expect(replayLocation.searchParams.get('error')).toBe('INVALID_TOKEN');
			const magicCookies = setCookiePairs(verifyResponse);
			const cookie = magicCookies.find((value) => value.startsWith('better-auth.session_token='));
			expect(cookie).toBeDefined();
			if (!cookie) throw new Error('Better Auth did not return a session cookie');

			const verifiedSessionResponse = await callAuth(auth, '/get-session', {
				headers: { cookie }
			});
			const verifiedSession = (await verifiedSessionResponse.json()) as {
				user: { id: string; email: string; emailVerified: boolean };
			};
			expect(verifiedSession.user).toMatchObject({
				id: attackerSession.user.id,
				email: fixture.email,
				emailVerified: true
			});
			const revokedAttackerSession = await callAuth(auth, '/get-session', {
				headers: { cookie: attackerCookie }
			});
			expect(await revokedAttackerSession.json()).toBeNull();
			expect(
				await db.select().from(authAccount).where(eq(authAccount.userId, attackerSession.user.id))
			).toHaveLength(0);

			const [linkedBusinessUser] = await db
				.select()
				.from(user)
				.where(eq(user.id, fixture.businessUser.id));
			expect(linkedBusinessUser?.authUserId).toBe(attackerSession.user.id);
			const deniedImplicitRelinkStart = await callAuth(auth, '/sign-in/social', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					provider: 'google',
					callbackURL: '/projects',
					errorCallbackURL: '/login?error=oauth',
					disableRedirect: true
				})
			});
			expect(deniedImplicitRelinkStart.status).toBe(200);
			const deniedImplicitRelink = (await deniedImplicitRelinkStart.json()) as { url: string };
			const reloginUrl = new URL(deniedImplicitRelink.url);
			const reloginCallbackUrl = new URL('/api/auth/callback/google', 'http://localhost:5173');
			reloginCallbackUrl.searchParams.set('code', `mock-relogin-${sequence}`);
			reloginCallbackUrl.searchParams.set('state', reloginUrl.searchParams.get('state') ?? '');
			const deniedRelogin = await auth.handler(
				new Request(reloginCallbackUrl, {
					headers: {
						origin: 'http://localhost:5173',
						cookie: setCookiePairs(deniedImplicitRelinkStart).join('; ')
					}
				})
			);
			expect([302, 303]).toContain(deniedRelogin.status);
			const deniedLocation = deniedRelogin.headers.get('location');
			expect(deniedLocation).toBeTruthy();
			const deniedLocationUrl = new URL(deniedLocation ?? '/login', 'http://localhost:5173');
			expect(deniedLocationUrl.pathname).toBe('/login');
			const deniedErrorPage = await loginLoad({
				locals: { session: null, db },
				url: deniedLocationUrl
			} as Parameters<typeof loginLoad>[0]);
			if (!deniedErrorPage || !('errorMessage' in deniedErrorPage)) {
				throw new Error('OAuth error message did not load');
			}
			expect(deniedErrorPage.errorMessage).toBe(
				'OAuthログインに失敗しました。もう一度お試しください。'
			);

			const explicitLinkResponse = await callAuth(auth, '/link-social', {
				method: 'POST',
				headers: { 'content-type': 'application/json', cookie },
				body: JSON.stringify({
					provider: 'google',
					callbackURL: '/login/email-callback',
					disableRedirect: true
				})
			});
			expect(explicitLinkResponse.status).toBe(200);
			const explicitLink = (await explicitLinkResponse.json()) as {
				url: string;
				redirect: boolean;
			};
			expect(new URL(explicitLink.url).hostname).toBe('accounts.google.com');
			expect(explicitLink.redirect).toBe(false);
			const explicitOAuthUrl = new URL(explicitLink.url);
			const explicitCallbackUrl = new URL('/api/auth/callback/google', 'http://localhost:5173');
			explicitCallbackUrl.searchParams.set('code', `mock-explicit-link-${sequence}`);
			explicitCallbackUrl.searchParams.set(
				'state',
				explicitOAuthUrl.searchParams.get('state') ?? ''
			);
			googleSubject = `verified-google-${sequence}`;
			const explicitCallback = await auth.handler(
				new Request(explicitCallbackUrl, {
					headers: {
						origin: 'http://localhost:5173',
						cookie: joinCookies([cookie], setCookiePairs(explicitLinkResponse))
					}
				})
			);
			expect([302, 303]).toContain(explicitCallback.status);
			expect(
				new URL(explicitCallback.headers.get('location') ?? '/login', 'http://localhost:5173')
					.pathname
			).toBe('/login/email-callback');
			const accountsResponse = await callAuth(auth, '/list-accounts', { headers: { cookie } });
			expect(accountsResponse.status).toBe(200);
			expect(await accountsResponse.json()).toMatchObject([
				{ providerId: 'google', accountId: googleSubject, userId: attackerSession.user.id }
			]);

			googleSubject = attackerGoogleSubject;
			const attackerReloginStart = await callAuth(auth, '/sign-in/social', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					provider: 'google',
					callbackURL: '/projects',
					disableRedirect: true
				})
			});
			const attackerReloginStartBody = (await attackerReloginStart.json()) as { url: string };
			const attackerReloginURL = new URL(attackerReloginStartBody.url);
			const attackerReloginCallbackURL = new URL(
				'/api/auth/callback/google',
				'http://localhost:5173'
			);
			attackerReloginCallbackURL.searchParams.set('code', `mock-attacker-after-link-${sequence}`);
			attackerReloginCallbackURL.searchParams.set(
				'state',
				attackerReloginURL.searchParams.get('state') ?? ''
			);
			const attackerAfterLink = await auth.handler(
				new Request(attackerReloginCallbackURL, {
					headers: {
						origin: 'http://localhost:5173',
						cookie: setCookiePairs(attackerReloginStart).join('; ')
					}
				})
			);
			expect([302, 303]).toContain(attackerAfterLink.status);
			expect(
				new URL(attackerAfterLink.headers.get('location') ?? '/login', 'http://localhost:5173')
					.pathname
			).toBe('/login');
			expect(
				setCookiePairs(attackerAfterLink).some((value) =>
					value.startsWith('better-auth.session_token=')
				)
			).toBe(false);

			googleSubject = `verified-google-${sequence}`;
			const verifiedProviderLoginStart = await callAuth(auth, '/sign-in/social', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					provider: 'google',
					callbackURL: '/projects',
					disableRedirect: true
				})
			});
			const verifiedProviderLoginBody = (await verifiedProviderLoginStart.json()) as {
				url: string;
			};
			const verifiedProviderURL = new URL(verifiedProviderLoginBody.url);
			const verifiedProviderCallbackURL = new URL(
				'/api/auth/callback/google',
				'http://localhost:5173'
			);
			verifiedProviderCallbackURL.searchParams.set(
				'code',
				`mock-verified-provider-login-${sequence}`
			);
			verifiedProviderCallbackURL.searchParams.set(
				'state',
				verifiedProviderURL.searchParams.get('state') ?? ''
			);
			const verifiedProviderCallback = await auth.handler(
				new Request(verifiedProviderCallbackURL, {
					headers: {
						origin: 'http://localhost:5173',
						cookie: setCookiePairs(verifiedProviderLoginStart).join('; ')
					}
				})
			);
			expect([302, 303]).toContain(verifiedProviderCallback.status);
			const linkedProviderSessionCookie = setCookiePairs(verifiedProviderCallback).find((value) =>
				value.startsWith('better-auth.session_token=')
			);
			expect(linkedProviderSessionCookie).toBeDefined();
			if (!linkedProviderSessionCookie)
				throw new Error('linked Google login did not return a session');
			const linkedProviderSessionResponse = await callAuth(auth, '/get-session', {
				headers: { cookie: linkedProviderSessionCookie }
			});
			expect(await linkedProviderSessionResponse.json()).toMatchObject({
				user: { id: attackerSession.user.id, emailVerified: true }
			});

			const allowed = await projectsLoad({
				locals: {
					session: {
						uid: verifiedSession.user.id,
						email: fixture.email,
						name: 'verified',
						emailVerified: verifiedSession.user.emailVerified
					},
					db
				}
			} as Parameters<typeof projectsLoad>[0]);
			if (!allowed || !('user' in allowed))
				throw new Error('verified business user was not authorized');
			expect(allowed.user.id).toBe(fixture.businessUser.id);
		} finally {
			vi.stubGlobal('fetch', priorFetch);
		}
	});

	it('revokes a verified session due for refresh when another device verifies a magic link', async () => {
		const fixture = await createFixture('refresh-revocation');
		const magicLinkUrls: string[] = [];
		const auth = createAuthWithEmailCapture(magicLinkUrls);

		async function signInWithMagicLink(): Promise<string> {
			const sendResponse = await callAuth(auth, '/sign-in/magic-link', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ email: fixture.email, callbackURL: '/login/email-callback' })
			});
			expect(sendResponse.status).toBe(200);
			const verifyResponse = await auth.handler(
				new Request(magicLinkUrls.at(-1) ?? '', { headers: { origin: 'http://localhost:5173' } })
			);
			const sessionCookie = setCookiePairs(verifyResponse).find((cookie) =>
				cookie.startsWith('better-auth.session_token=')
			);
			if (!sessionCookie)
				throw new Error('magic-link verification did not return a session cookie');
			return sessionCookie;
		}

		const firstDeviceCookie = await signInWithMagicLink();
		await db
			.update(authSession)
			.set({ expiresAt: new Date(Date.now() + 60 * 60 * 1_000) })
			.where(eq(authSession.userId, fixture.authId));

		const secondDeviceCookie = await signInWithMagicLink();

		const staleResponse = await callAuth(auth, '/get-session', {
			headers: { cookie: firstDeviceCookie }
		});
		expect(staleResponse.status).toBe(200);
		expect(await staleResponse.json()).toBeNull();
		await expect(
			auth.api.getSession({ headers: new Headers({ cookie: firstDeviceCookie }) })
		).resolves.toBeNull();

		const currentSession = (await callAuth(auth, '/get-session', {
			headers: { cookie: secondDeviceCookie }
		}).then((response) => response.json())) as { user: { id: string } } | null;
		expect(currentSession?.user.id).toBe(fixture.authId);
	});

	it('rejects an unproven Microsoft identity after mailbox verification revokes its session', async () => {
		const fixture = await createFixture('microsoft-mailbox-proof');
		await db.delete(authUser).where(eq(authUser.id, fixture.authId));
		const magicLinkUrls: string[] = [];
		const capturedSenders: string[] = [];
		const { sender, allowedSenders } = await getConfiguredSenderAddress();
		const auth = createAuthWithEmailCapture(magicLinkUrls, capturedSenders, sender);
		const { privateKey, publicKey } = await generateKeyPair('RS256');
		const jwk = await exportJWK(publicKey);
		const attackerSubject = `attacker-microsoft-${sequence}`;
		const tenantId = '11111111-2222-4333-8444-555555555555';
		const priorFetch = globalThis.fetch;

		vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = new URL(input instanceof Request ? input.url : input.toString());
			if (
				url.hostname === 'login.microsoftonline.com' &&
				url.pathname === '/common/oauth2/v2.0/token'
			) {
				return new Response(
					JSON.stringify({
						access_token: 'test-microsoft-access-token',
						token_type: 'Bearer',
						expires_in: 3600,
						scope: 'openid profile email User.Read offline_access',
						id_token: await new SignJWT({
							email: fixture.email,
							email_verified: true,
							name: 'Attacker Microsoft User',
							oid: attackerSubject,
							tid: tenantId
						})
							.setProtectedHeader({ alg: 'RS256', kid: 'test-microsoft-key' })
							.setIssuer(`https://login.microsoftonline.com/${tenantId}/v2.0`)
							.setAudience('test-microsoft-client')
							.setSubject(`subject-${attackerSubject}`)
							.setIssuedAt()
							.setExpirationTime('5m')
							.sign(privateKey)
					}),
					{ headers: { 'content-type': 'application/json' } }
				);
			}
			if (
				url.hostname === 'login.microsoftonline.com' &&
				url.pathname === '/common/discovery/v2.0/keys'
			) {
				return new Response(
					JSON.stringify({
						keys: [{ ...jwk, kid: 'test-microsoft-key', alg: 'RS256', use: 'sig' }]
					}),
					{ headers: { 'content-type': 'application/json' } }
				);
			}
			if (url.hostname === 'graph.microsoft.com') return new Response(null, { status: 404 });
			throw new Error(
				`Unexpected external request: ${url.hostname}${url.pathname} ${String(init?.method ?? 'GET')}`
			);
		});

		try {
			const oauthStart = await callAuth(auth, '/sign-in/social', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					provider: 'microsoft',
					callbackURL: '/signup',
					disableRedirect: true
				})
			});
			expect(oauthStart.status).toBe(200);
			const oauthInit = (await oauthStart.json()) as { url: string };
			const oauthUrl = new URL(oauthInit.url);
			const callbackUrl = new URL('/api/auth/callback/microsoft', 'http://localhost:5173');
			callbackUrl.searchParams.set('code', `mock-microsoft-${sequence}`);
			callbackUrl.searchParams.set('state', oauthUrl.searchParams.get('state') ?? '');
			const callback = await auth.handler(
				new Request(callbackUrl, {
					headers: {
						origin: 'http://localhost:5173',
						cookie: setCookiePairs(oauthStart).join('; ')
					}
				})
			);
			expect([302, 303]).toContain(callback.status);
			const attackerCookie = setCookiePairs(callback).find((cookie) =>
				cookie.startsWith('better-auth.session_token=')
			);
			expect(attackerCookie).toBeDefined();
			if (!attackerCookie) throw new Error('Microsoft callback did not return a session cookie');

			const attackerSessionResponse = await callAuth(auth, '/get-session', {
				headers: { cookie: attackerCookie }
			});
			const attackerSession = (await attackerSessionResponse.json()) as {
				user: { id: string; email: string; emailVerified: boolean };
			};
			expect(attackerSession.user).toMatchObject({ email: fixture.email, emailVerified: false });
			const [storedAuthUser] = await db
				.select()
				.from(authUser)
				.where(eq(authUser.id, attackerSession.user.id));
			expect(storedAuthUser?.emailVerified).toBe(false);
			const unverifiedSignup = await signupAccountActions.default({
				request: new Request('https://example.test/signup/account', {
					method: 'POST',
					body: new FormData()
				}),
				locals: {
					session: {
						uid: attackerSession.user.id,
						email: fixture.email,
						name: 'Attacker Microsoft User',
						emailVerified: false
					},
					db
				},
				cookies: { get: () => undefined, delete: () => undefined }
			} as unknown as Parameters<typeof signupAccountActions.default>[0]);
			expect(unverifiedSignup).toMatchObject({ status: 403 });

			// Make the unproven session due for a refresh so revocation must not break the refresh path.
			await db
				.update(authSession)
				.set({ expiresAt: new Date(Date.now() + 60 * 60 * 1_000) })
				.where(eq(authSession.userId, attackerSession.user.id));

			const magicLinkStart = await callAuth(auth, '/sign-in/magic-link', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					email: fixture.email,
					callbackURL: '/login/email-callback',
					errorCallbackURL: '/login?error=magic-link'
				})
			});
			expect(magicLinkStart.status).toBe(200);
			expect(magicLinkUrls).toHaveLength(1);
			expect(capturedSenders).toEqual([sender]);
			expect(allowedSenders).toContain(capturedSenders[0]);

			const verifyResponse = await auth.handler(
				new Request(magicLinkUrls[0], { headers: { origin: 'http://localhost:5173' } })
			);
			expect([302, 303]).toContain(verifyResponse.status);
			const verifiedCookie = setCookiePairs(verifyResponse).find((cookie) =>
				cookie.startsWith('better-auth.session_token=')
			);
			expect(verifiedCookie).toBeDefined();
			if (!verifiedCookie)
				throw new Error('magic-link verification did not return a session cookie');
			const verifiedSessionResponse = await callAuth(auth, '/get-session', {
				headers: { cookie: verifiedCookie }
			});
			const verifiedSession = (await verifiedSessionResponse.json()) as {
				user: { id: string; emailVerified: boolean };
			};
			expect(verifiedSession.user).toMatchObject({
				id: attackerSession.user.id,
				emailVerified: true
			});
			expect(
				await db.select().from(authAccount).where(eq(authAccount.userId, attackerSession.user.id))
			).toHaveLength(0);
			expect(
				await callAuth(auth, '/get-session', { headers: { cookie: attackerCookie } }).then(
					(response) => response.json()
				)
			).toBeNull();
			const [linkedBusinessUser] = await db
				.select()
				.from(user)
				.where(eq(user.id, fixture.businessUser.id));
			expect(linkedBusinessUser?.authUserId).toBe(attackerSession.user.id);

			const attackerReloginStart = await callAuth(auth, '/sign-in/social', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					provider: 'microsoft',
					callbackURL: '/projects',
					disableRedirect: true
				})
			});
			const reloginInit = (await attackerReloginStart.json()) as { url: string };
			const reloginUrl = new URL(reloginInit.url);
			const reloginCallbackUrl = new URL('/api/auth/callback/microsoft', 'http://localhost:5173');
			reloginCallbackUrl.searchParams.set('code', `mock-microsoft-relogin-${sequence}`);
			reloginCallbackUrl.searchParams.set('state', reloginUrl.searchParams.get('state') ?? '');
			const attackerRelogin = await auth.handler(
				new Request(reloginCallbackUrl, {
					headers: {
						origin: 'http://localhost:5173',
						cookie: setCookiePairs(attackerReloginStart).join('; ')
					}
				})
			);
			expect([302, 303]).toContain(attackerRelogin.status);
			expect(
				new URL(attackerRelogin.headers.get('location') ?? '/login', 'http://localhost:5173')
					.pathname
			).toBe('/login');
			expect(
				setCookiePairs(attackerRelogin).some((cookie) =>
					cookie.startsWith('better-auth.session_token=')
				)
			).toBe(false);
		} finally {
			vi.stubGlobal('fetch', priorFetch);
		}
	});
});
