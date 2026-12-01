import { redirect } from '@sveltejs/kit';
import { getProviderAvailability } from '../../auth';
import { user, normalizedUserEmail } from '$lib/server/db/schema';
import { eq, and, isNull } from 'drizzle-orm';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
	const session = event.locals.session;
	const url = event.url;

	// If not authenticated, redirect to login
	if (!session?.uid) {
		throw redirect(303, '/login?returnTo=/signup');
	}

	// Check if user already exists in database
	const [existingUser] = await event.locals.db
		.select()
		.from(user)
		.where(and(eq(user.authUserId, session.uid), isNull(user.deletedAt)));

	if (existingUser) {
		// User already has an account, redirect to projects
		throw redirect(303, '/projects');
	}
	const normalizedEmail = session.email.trim().toLowerCase();
	const providers = getProviderAvailability(event);
	const [registeredEmail] = await event.locals.db
		.select({ id: user.id })
		.from(user)
		.where(and(eq(normalizedUserEmail, normalizedEmail), isNull(user.deletedAt)));

	// Return user info from session to pre-fill form
	return {
		userEmail: session.email,
		userName: session.name || '',
		emailVerified: session.emailVerified,
		emailProviderReady: providers.some((provider) => provider.id === 'email' && provider.ready),
		oauthRegistrationReady: providers.some(
			(provider) => provider.id !== 'email' && provider.registrationReady
		),
		error:
			url.searchParams.get('error') === 'email-verification'
				? 'メール確認が必要です。確認リンクを送信してください。'
				: undefined,
		requiresMagicLink: Boolean(registeredEmail)
	};
};
