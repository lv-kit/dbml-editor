import { and, eq, isNull } from 'drizzle-orm';
import { user, normalizedUserEmail } from '#lib/server/db/schema.js';
import type { DbClient } from '#lib/server/db/index.js';

export interface VerifiedMagicLinkUser {
	id: string;
	email: string;
	emailVerified: boolean;
}

export function isMagicLinkVerificationPath(path: string | undefined): boolean {
	return path === '/magic-link/verify';
}

export async function findBusinessUserByAuthId(db: DbClient, authUserId: string) {
	const [businessUser] = await db
		.select()
		.from(user)
		.where(and(eq(user.authUserId, authUserId), isNull(user.deletedAt)))
		.limit(1);

	return businessUser ?? null;
}

export async function claimBusinessUserFromMagicLink(
	db: DbClient,
	authUser: VerifiedMagicLinkUser
) {
	if (!authUser.emailVerified || !authUser.email.trim()) return null;

	const existingLink = await findBusinessUserByAuthId(db, authUser.id);
	if (existingLink) return existingLink;

	const normalizedEmail = authUser.email.trim().toLowerCase();
	const matchingBusinessUsers = await db
		.select({ id: user.id, authUserId: user.authUserId })
		.from(user)
		.where(and(eq(normalizedUserEmail, normalizedEmail), isNull(user.deletedAt)))
		.limit(2);

	if (matchingBusinessUsers.length !== 1 || matchingBusinessUsers[0].authUserId !== null) {
		return null;
	}

	const [linkedBusinessUser] = await db
		.update(user)
		.set({ authUserId: authUser.id })
		.where(
			and(eq(user.id, matchingBusinessUsers[0].id), isNull(user.authUserId), isNull(user.deletedAt))
		)
		.returning();

	return linkedBusinessUser ?? null;
}
