import { betterAuth } from 'better-auth/minimal';
import {
	APIError,
	addOAuthServerContext,
	createAuthMiddleware,
	getAuthoritativeSessionFromCtx,
	getOAuthState
} from 'better-auth/api';
import { magicLink } from 'better-auth/plugins';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { and, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import type { RequestEvent } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import {
	authAccount,
	authRateLimit,
	authSession,
	authUser,
	authVerification
} from '$lib/server/db/schema';
import { resolveAuthEnvironment, type AuthEnvironment } from './auth-environment';
import { acquireAuthEmailLock, findMagicLinkEmail, releaseAuthEmailLock } from './auth-email-lock';
import {
	claimBusinessUserFromMagicLink,
	isMagicLinkVerificationPath
} from '$lib/server/auth-user-link';

interface EmailBinding {
	send(message: {
		from: string;
		to: string;
		subject: string;
		text: string;
		html: string;
	}): Promise<{ messageId: string }>;
}

function isEmailBinding(value: unknown): value is EmailBinding {
	return (
		typeof value === 'object' &&
		value !== null &&
		'send' in value &&
		typeof value.send === 'function'
	);
}

function readString(source: AuthEnvironment, key: string): string | undefined {
	const value = source[key];
	return typeof value === 'string' ? value : undefined;
}

function escapeHtml(value: string): string {
	return value.replace(/[&<>"']/g, (character) => {
		const escaped: Record<string, string> = {
			'&': '&amp;',
			'<': '&lt;',
			'>': '&gt;',
			'"': '&quot;',
			"'": '&#39;'
		};
		return escaped[character];
	});
}

export function createAuth(event: RequestEvent) {
	const emailLockBySessionToken = new Map<string, { email: string; owner: string }>();
	const emailLockByAccountKey = new Map<string, { email: string; owner: string }>();
	const emailLockByAccountOwner = new Map<string, { email: string; owner: string }>();
	const emailLockByMagicLinkRequest = new WeakMap<Request, { email: string; owner: string }>();
	const expectedEpochByAuthRequest = new WeakMap<object, number>();
	const accountLockKey = (account: { userId: string; providerId: string; accountId: string }) =>
		`${account.userId}:${account.providerId}:${account.accountId}`;
	const accountOwnerLockKey = (userId: string, providerId: string) => `${userId}:${providerId}`;
	const source = resolveAuthEnvironment(
		event.platform?.env as AuthEnvironment | undefined,
		env as AuthEnvironment
	);
	const secret = readString(source, 'BETTER_AUTH_SECRET');
	const baseURL = readString(source, 'BETTER_AUTH_URL');
	if (!secret || secret.length < 32) {
		throw new Error('BETTER_AUTH_SECRET must be at least 32 characters');
	}
	if (!baseURL) throw new Error('BETTER_AUTH_URL is not set');

	const emailBinding = source.EMAIL;
	const emailFrom = readString(source, 'AUTH_EMAIL_FROM');
	const googleClientId = readString(source, 'GOOGLE_CLIENT_ID');
	const googleClientSecret = readString(source, 'GOOGLE_CLIENT_SECRET');
	const microsoftClientId = readString(source, 'MICROSOFT_CLIENT_ID');
	const microsoftClientSecret = readString(source, 'MICROSOFT_CLIENT_SECRET');

	const database = drizzle(event.platform!.env.DB, {
		schema: {
			user: authUser,
			session: authSession,
			account: authAccount,
			verification: authVerification,
			rateLimit: authRateLimit
		}
	});

	return betterAuth({
		appName: 'DBML Editor',
		baseURL,
		secret,
		onAPIError: { errorURL: `${baseURL}/login` },
		trustedOrigins: [baseURL],
		database: drizzleAdapter(database, {
			provider: 'sqlite',
			schema: {
				user: authUser,
				session: authSession,
				account: authAccount,
				verification: authVerification,
				rateLimit: authRateLimit
			}
		}),
		rateLimit: {
			enabled: true,
			storage: 'database'
		},
		account: {
			encryptOAuthTokens: true,
			additionalFields: {
				sessionEpoch: { type: 'number', required: false, input: false }
			},
			accountLinking: {
				enabled: true,
				disableImplicitLinking: true,
				requireLocalEmailVerified: true,
				allowDifferentEmails: false,
				trustedProviders: [
					...(googleClientId && googleClientSecret ? ['google'] : []),
					...(microsoftClientId && microsoftClientSecret ? ['microsoft'] : [])
				]
			}
		},
		user: {
			additionalFields: {
				sessionEpoch: { type: 'number', required: false, input: false }
			},
			async validateUserInfo({ user: candidate, source }) {
				if (source.method !== 'oauth' || source.action !== 'sign-in') return;
				if (typeof candidate.id !== 'string') {
					return {
						error: 'email_not_verified',
						errorDescription: 'Email ownership is not verified'
					};
				}
				const [existingUser] = await event.locals.db
					.select({ emailVerified: authUser.emailVerified })
					.from(authUser)
					.where(eq(authUser.id, candidate.id))
					.limit(1);
				if (!existingUser?.emailVerified) {
					return {
						error: 'email_not_verified',
						errorDescription: 'Email ownership is not verified'
					};
				}
			}
		},
		session: {
			additionalFields: {
				sessionEpoch: { type: 'number', required: true, input: false }
			}
		},
		databaseHooks: {
			user: {
				create: {
					before: async (_newUser, context) => {
						if (!context?.path.startsWith('/callback/')) return;
						expectedEpochByAuthRequest.set(context, 0);
						return { data: { sessionEpoch: 0 } };
					}
				}
			},
			account: {
				create: {
					before: async (account, context) => {
						if (!context) return;
						const path = context.path;
						if (!path.startsWith('/callback/') && path !== '/link-social') return;

						let expectedSessionEpoch: number | undefined;
						if (path === '/link-social') {
							const sessionEpoch =
								context.context.session?.session.sessionEpoch ?? event.locals.session?.sessionEpoch;
							if (typeof sessionEpoch === 'number') expectedSessionEpoch = sessionEpoch;
						} else {
							const oauthState = await getOAuthState();
							if (oauthState?.link) {
								const sessionEpoch = oauthState.serverContext?.['authSessionEpoch'];
								if (typeof sessionEpoch === 'number') expectedSessionEpoch = sessionEpoch;
							} else {
								expectedSessionEpoch = expectedEpochByAuthRequest.get(context);
							}
						}
						if (expectedSessionEpoch === undefined) return false;

						const [existingUser] = await event.locals.db
							.select({ email: authUser.email, sessionEpoch: authUser.sessionEpoch })
							.from(authUser)
							.where(eq(authUser.id, account.userId))
							.limit(1);
						if (!existingUser?.email || existingUser.sessionEpoch !== expectedSessionEpoch) {
							return false;
						}

						const owner = crypto.randomUUID();
						const email = existingUser.email.trim().toLowerCase();
						if (!(await acquireAuthEmailLock(event.locals.db, email, owner))) return false;
						emailLockByAccountKey.set(accountLockKey(account), { email, owner });
						return { data: { sessionEpoch: expectedSessionEpoch } };
					},
					after: async (account) => {
						const key = accountLockKey(account);
						const lease = emailLockByAccountKey.get(key);
						if (!lease) return;
						emailLockByAccountKey.delete(key);
						await releaseAuthEmailLock(event.locals.db, lease.email, lease.owner);
					}
				},
				update: {
					before: async (_account, context) => {
						if (!context) return;
						const path = context.path;
						let userId: string | undefined;
						let providerId: string | undefined;
						let expectedSessionEpoch: number | undefined;
						if (path === '/link-social') {
							const session = context.context.session;
							if (typeof session?.user.id === 'string') userId = session.user.id;
							if (typeof session?.session.sessionEpoch === 'number') {
								expectedSessionEpoch = session.session.sessionEpoch;
							}
							if (typeof context.body?.provider === 'string') {
								providerId = context.body.provider;
							}
						} else if (path.startsWith('/callback/')) {
							const oauthState = await getOAuthState();
							if (!oauthState?.link) return;
							if (typeof oauthState.link.userId === 'string') userId = oauthState.link.userId;
							const sessionEpoch = oauthState.serverContext?.['authSessionEpoch'];
							if (typeof sessionEpoch === 'number') expectedSessionEpoch = sessionEpoch;
							if (typeof context.params?.id === 'string') providerId = context.params.id;
						} else {
							return;
						}
						if (!userId || !providerId || expectedSessionEpoch === undefined) return false;

						const [existingUser] = await event.locals.db
							.select({
								email: authUser.email,
								emailVerified: authUser.emailVerified,
								sessionEpoch: authUser.sessionEpoch
							})
							.from(authUser)
							.where(eq(authUser.id, userId))
							.limit(1);
						if (
							!existingUser?.email ||
							!existingUser.emailVerified ||
							existingUser.sessionEpoch !== expectedSessionEpoch
						) {
							return false;
						}

						const owner = crypto.randomUUID();
						const email = existingUser.email.trim().toLowerCase();
						if (!(await acquireAuthEmailLock(event.locals.db, email, owner))) return false;
						emailLockByAccountOwner.set(accountOwnerLockKey(userId, providerId), {
							email,
							owner
						});
						return { data: { sessionEpoch: expectedSessionEpoch } };
					},
					after: async (account) => {
						const key = accountOwnerLockKey(account.userId, account.providerId);
						const lease = emailLockByAccountOwner.get(key);
						if (!lease) return;
						emailLockByAccountOwner.delete(key);
						await releaseAuthEmailLock(event.locals.db, lease.email, lease.owner);
					}
				}
			},
			session: {
				create: {
					before: async (session, context) => {
						const [existingUser] = await event.locals.db
							.select({
								email: authUser.email,
								emailVerified: authUser.emailVerified,
								sessionEpoch: authUser.sessionEpoch
							})
							.from(authUser)
							.where(eq(authUser.id, session.userId))
							.limit(1);
						if (!existingUser?.email) {
							return false;
						}

						const sessionEpoch = existingUser.sessionEpoch;
						if (context?.path === '/magic-link/verify' && !existingUser.emailVerified) {
							return false;
						}

						if (context?.path.startsWith('/callback/')) {
							const providerId = context.params?.id;
							if (!providerId) return false;

							const [linkedAccount] = await event.locals.db
								.select({ id: authAccount.id })
								.from(authAccount)
								.where(
									and(
										eq(authAccount.userId, session.userId),
										eq(authAccount.providerId, providerId),
										eq(authAccount.sessionEpoch, existingUser.sessionEpoch)
									)
								)
								.limit(1);
							if (!linkedAccount) return false;

							const owner = crypto.randomUUID();
							const email = existingUser.email.trim().toLowerCase();
							if (!(await acquireAuthEmailLock(event.locals.db, email, owner))) return false;
							emailLockBySessionToken.set(session.token, { email, owner });
						}
						return { data: { sessionEpoch } };
					},
					after: async (session) => {
						const lease = emailLockBySessionToken.get(session.token);
						if (!lease) return;
						emailLockBySessionToken.delete(session.token);
						await releaseAuthEmailLock(event.locals.db, lease.email, lease.owner);
					}
				}
			}
		},
		socialProviders: {
			...(googleClientId && googleClientSecret
				? {
						google: {
							clientId: googleClientId,
							clientSecret: googleClientSecret,
							mapProfileToUser: () => ({ emailVerified: false })
						}
					}
				: {}),
			...(microsoftClientId && microsoftClientSecret
				? {
						microsoft: {
							clientId: microsoftClientId,
							clientSecret: microsoftClientSecret,
							tenantId: 'common',
							mapProfileToUser: () => ({ emailVerified: false })
						}
					}
				: {})
		},
		plugins: [
			magicLink({
				storeToken: 'hashed',
				async sendMagicLink({ email, url }) {
					if (!isEmailBinding(emailBinding) || !emailFrom) {
						throw new Error('Cloudflare Email Service is not configured');
					}
					const safeUrl = escapeHtml(url);
					await emailBinding.send({
						from: emailFrom,
						to: email,
						subject: 'DBML Editor ログインリンク',
						text: `ログインするには次のリンクを開いてください:\n${url}`,
						html: `<p>ログインするには、次のリンクを開いてください。</p><p><a href="${safeUrl}">ログイン</a></p>`
					});
				}
			}),
			{
				id: 'business-user-link',
				version: '1.0.0',
				hooks: {
					before: [
						{
							matcher: () => true,
							handler: createAuthMiddleware(async (context) => {
								const session = await getAuthoritativeSessionFromCtx(context);
								if (!session) return;

								const [existingUser] = await event.locals.db
									.select({ sessionEpoch: authUser.sessionEpoch })
									.from(authUser)
									.where(eq(authUser.id, session.user.id))
									.limit(1);
								if (existingUser?.sessionEpoch === session.session.sessionEpoch) return;

								context.context.session = null;
								Reflect.set(context.context, 'authSessionEpochInvalid', true);
								if (context.path === '/get-session') return;
								throw APIError.from('UNAUTHORIZED', {
									code: 'SESSION_REVOKED',
									message: 'Session is no longer valid'
								});
							})
						},
						{
							matcher: (context) => context.path === '/link-social',
							handler: createAuthMiddleware(async (context) => {
								const sessionEpoch =
									context.context.session?.session.sessionEpoch ??
									event.locals.session?.sessionEpoch;
								if (typeof sessionEpoch === 'number') {
									await addOAuthServerContext({ authSessionEpoch: sessionEpoch });
								}
							})
						},
						{
							matcher: (context) => isMagicLinkVerificationPath(context.path),
							handler: createAuthMiddleware(async (context) => {
								const token = context.query?.token;
								if (typeof token !== 'string') return;
								const email = await findMagicLinkEmail(event.locals.db, token);
								if (!email) return;
								const owner = crypto.randomUUID();
								const acquired = await acquireAuthEmailLock(event.locals.db, email, owner);
								if (!acquired) {
									throw APIError.from('TOO_MANY_REQUESTS', {
										code: 'authentication_in_progress',
										message: 'Authentication is already being processed'
									});
								}
								try {
									const [existingUser] = await event.locals.db
										.select({ id: authUser.id, sessionEpoch: authUser.sessionEpoch })
										.from(authUser)
										.where(sql`lower(trim(${authUser.email})) = ${email}`)
										.limit(1);
									if (existingUser) {
										const nextSessionEpoch = existingUser.sessionEpoch + 1;
										await event.locals.db.batch([
											event.locals.db
												.update(authUser)
												.set({ sessionEpoch: nextSessionEpoch, updatedAt: new Date() })
												.where(
													and(
														eq(authUser.id, existingUser.id),
														eq(authUser.sessionEpoch, existingUser.sessionEpoch)
													)
												),
											event.locals.db
												.update(authAccount)
												.set({ sessionEpoch: nextSessionEpoch, updatedAt: new Date() })
												.where(
													and(
														eq(authAccount.userId, existingUser.id),
														eq(authAccount.sessionEpoch, existingUser.sessionEpoch)
													)
												)
												.returning({ id: authAccount.id }),
											event.locals.db
												.delete(authSession)
												.where(
													and(
														eq(authSession.userId, existingUser.id),
														eq(authSession.sessionEpoch, existingUser.sessionEpoch)
													)
												)
										]);
									}
									if (context.request) {
										emailLockByMagicLinkRequest.set(context.request, { email, owner });
									}
								} catch (error) {
									await releaseAuthEmailLock(event.locals.db, email, owner);
									throw error;
								}
							})
						}
					],
					after: [
						{
							matcher: (context) =>
								context.path === '/get-session' &&
								Reflect.get(context.context, 'authSessionEpochInvalid') === true,
							handler: createAuthMiddleware(async (context) => {
								const sessionCookie = context.context.authCookies.sessionToken;
								context.setCookie(sessionCookie.name, '', {
									...sessionCookie.attributes,
									maxAge: 0
								});
								const sessionDataCookie = context.context.authCookies.sessionData;
								context.setCookie(sessionDataCookie.name, '', {
									...sessionDataCookie.attributes,
									maxAge: 0
								});
								return context.json(null);
							})
						},
						{
							matcher: (context) => isMagicLinkVerificationPath(context.path),
							handler: createAuthMiddleware(async (context) => {
								const request = context.request;
								const lease = request ? emailLockByMagicLinkRequest.get(request) : undefined;
								try {
									const verifiedUser = context.context.newSession?.user;
									if (verifiedUser?.emailVerified) {
										await claimBusinessUserFromMagicLink(event.locals.db, {
											id: verifiedUser.id,
											email: verifiedUser.email,
											emailVerified: verifiedUser.emailVerified
										});
									}
								} finally {
									if (lease && request) {
										emailLockByMagicLinkRequest.delete(request);
										await releaseAuthEmailLock(event.locals.db, lease.email, lease.owner);
									}
								}
							})
						}
					]
				}
			}
		],
		advanced: {
			useSecureCookies: baseURL.startsWith('https://'),
			ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] }
		}
	});
}
