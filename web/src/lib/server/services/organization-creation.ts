import { and, eq, isNull, sql } from 'drizzle-orm';
import { organization, user } from '#lib/server/db/schema.js';
import type { DbClient } from '#lib/server/db/index.js';
import { isDuplicateOrganizationSlugError } from './unique-constraint-errors';

/**
 * Create an organization owned by an unaffiliated user. Returns null without changes when the
 * user is missing, deleted, already belongs to an organization (single affiliation), or another
 * active organization already uses the slug.
 */
export async function createOrganizationForOwner(
	db: DbClient,
	params: { name: string; slug: string; userId: number }
): Promise<number | null> {
	try {
		const [createdOrganizations, updatedUsers] = await db.batch([
			db
				.insert(organization)
				.select(
					db
						.select({
							id: sql<number | null>`null`.as('id'),
							name: sql<string>`${params.name}`.as('name'),
							slug: sql<string>`${params.slug}`.as('slug'),
							createdAt: sql<number>`(unixepoch() * 1000)`.as('createdAt'),
							deletedAt: sql<Date | null>`null`.as('deletedAt')
						})
						.from(user)
						.where(
							and(eq(user.id, params.userId), isNull(user.organizationId), isNull(user.deletedAt))
						)
				)
				.returning({ id: organization.id }),
			db
				.update(user)
				.set({
					organizationId: sql`(select ${organization.id} from ${organization} where ${organization.slug} = ${params.slug} and ${organization.deletedAt} is null)`,
					role: 'owner'
				})
				.where(and(eq(user.id, params.userId), isNull(user.organizationId), isNull(user.deletedAt)))
				.returning({ id: user.id })
		]);

		if (createdOrganizations.length === 0 || updatedUsers.length === 0) return null;
		return createdOrganizations[0].id;
	} catch (error) {
		// The D1 batch is atomic, so a slug conflict leaves the requesting user unchanged.
		if (isDuplicateOrganizationSlugError(error)) return null;
		throw error;
	}
}

/**
 * Create a new organization and its first business user as the owner in one D1 batch,
 * so a failed signup never leaves an organization without an owner.
 */
export async function createOrganizationWithOwnerAccount(
	db: DbClient,
	params: {
		organization: { name: string; slug: string };
		owner: { name: string; email: string; authUserId: string };
	}
): Promise<void> {
	await db.batch([
		db.insert(organization).values(params.organization),
		db.insert(user).values({
			...params.owner,
			userType: 'corporate',
			role: 'owner',
			organizationId: sql`(select ${organization.id} from ${organization} where ${organization.slug} = ${params.organization.slug} and ${organization.deletedAt} is null)`
		})
	]);
}
