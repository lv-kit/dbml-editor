import { redirect } from '@sveltejs/kit';
import { user } from '$lib/server/db/schema';
import { eq, and, isNull } from 'drizzle-orm';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
	const session = event.locals.session;

	// If not authenticated, redirect to login
	if (!session?.uid) {
		throw redirect(303, '/login');
	}

	// Check if user exists in database
	const [currentUser] = await event.locals.db
		.select()
		.from(user)
		.where(and(eq(user.authUserId, session.uid), isNull(user.deletedAt)));

	if (!currentUser) {
		// User authenticated but not registered, go to signup
		throw redirect(303, '/signup');
	}

	// User exists, redirect to projects
	throw redirect(303, '/projects');
};
