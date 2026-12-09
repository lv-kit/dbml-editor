import { and, eq, gt, lte } from 'drizzle-orm';
import { authEmailLock, authVerification } from '#lib/server/db/schema.js';
import type { DbClient } from '#lib/server/db/index.js';

const AUTH_EMAIL_LOCK_DURATION_MS = 30_000;

function toBase64Url(value: Uint8Array): string {
	let binary = '';
	for (const byte of value) binary += String.fromCharCode(byte);
	return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function hashMagicLinkToken(token: string): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
	return toBase64Url(new Uint8Array(digest));
}

export async function findMagicLinkEmail(db: DbClient, token: string): Promise<string | null> {
	const tokenHash = await hashMagicLinkToken(token);
	const [verification] = await db
		.select({ value: authVerification.value })
		.from(authVerification)
		.where(
			and(
				eq(authVerification.identifier, `magic-link:${tokenHash}`),
				gt(authVerification.expiresAt, new Date())
			)
		)
		.limit(1);
	if (!verification) return null;

	try {
		const value: unknown = JSON.parse(verification.value);
		if (
			typeof value === 'object' &&
			value !== null &&
			'type' in value &&
			value.type === 'magic-link' &&
			'email' in value &&
			typeof value.email === 'string' &&
			value.email.trim()
		) {
			return value.email.trim().toLowerCase();
		}
	} catch {
		return null;
	}
	return null;
}

export async function acquireAuthEmailLock(
	db: DbClient,
	email: string,
	owner: string,
	now = new Date()
): Promise<boolean> {
	const normalizedEmail = email.trim().toLowerCase();
	if (!normalizedEmail) return false;
	const [lock] = await db
		.insert(authEmailLock)
		.values({
			email: normalizedEmail,
			owner,
			expiresAt: new Date(now.getTime() + AUTH_EMAIL_LOCK_DURATION_MS)
		})
		.onConflictDoUpdate({
			target: authEmailLock.email,
			set: {
				owner,
				expiresAt: new Date(now.getTime() + AUTH_EMAIL_LOCK_DURATION_MS)
			},
			setWhere: lte(authEmailLock.expiresAt, now)
		})
		.returning({ owner: authEmailLock.owner });
	return lock?.owner === owner;
}

export async function releaseAuthEmailLock(
	db: DbClient,
	email: string,
	owner: string
): Promise<void> {
	await db
		.delete(authEmailLock)
		.where(
			and(eq(authEmailLock.email, email.trim().toLowerCase()), eq(authEmailLock.owner, owner))
		);
}
