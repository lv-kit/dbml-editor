import { redirect } from '@sveltejs/kit';
import { organization, user } from '$lib/server/db/schema';
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
	const session = locals.session;
	if (!session?.uid) {
		const returnTo = encodeURIComponent(url.pathname + url.search);
		throw redirect(303, `/login?returnTo=${returnTo}`);
	}

	const [currentUser] = await locals.db
		.select({ id: user.id, organizationId: user.organizationId })
		.from(user)
		.where(and(eq(user.authUserId, session.uid), isNull(user.deletedAt)));

	if (!currentUser) {
		throw redirect(303, '/signup');
	}

	const organizations = currentUser.organizationId
		? await locals.db
				.select()
				.from(organization)
				.where(and(eq(organization.id, currentUser.organizationId), isNull(organization.deletedAt)))
				.orderBy(asc(organization.createdAt))
		: [];
	return { organizations };
};
