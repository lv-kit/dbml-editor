import { and, eq, isNull, sql } from 'drizzle-orm';
import { organization, user } from '$lib/server/db/schema';
import type { DbClient } from '$lib/server/db';

export async function createOrganizationForOwner(
	db: DbClient,
	params: { name: string; slug: string; userId: number }
): Promise<number | null> {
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
					.where(and(eq(user.id, params.userId), isNull(user.deletedAt)))
			)
			.returning({ id: organization.id }),
		db
			.update(user)
			.set({
				organizationId: sql`(select ${organization.id} from ${organization} where ${organization.slug} = ${params.slug})`,
				role: 'owner'
			})
			.where(and(eq(user.id, params.userId), isNull(user.deletedAt)))
			.returning({ id: user.id })
	]);

	if (createdOrganizations.length === 0 || updatedUsers.length === 0) return null;
	return createdOrganizations[0].id;
}
