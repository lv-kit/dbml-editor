import type { Handle } from '@sveltejs/kit/hooks';
import { getTextDirection } from '#lib/paraglide/runtime.js';
import { paraglideMiddleware } from '#lib/paraglide/server.js';
import { sequence } from '@sveltejs/kit/hooks';
import { building } from '$app/env';
import { svelteKitHandler } from 'better-auth/svelte-kit';
import { createAuth } from '#lib/server/auth.js';
import { createDb } from '#lib/server/db/index.js';
import { getDatabaseBinding } from '#lib/server/runtime-environment.js';

const handleDatabase: Handle = ({ event, resolve }) => {
	const binding = getDatabaseBinding();
	if (!binding) throw new Error('D1 binding is not available');

	event.locals.db = createDb(binding);
	return resolve(event);
};

const handleParaglide: Handle = ({ event, resolve }) =>
	paraglideMiddleware(event.request, ({ request, locale }) => {
		// SvelteKit 3 は request を readonly と型付けするが、実行時は従来どおり差し替えられる。
		(event as { request: Request }).request = request;

		return resolve(event, {
			transformPageChunk: ({ html }) =>
				html
					.replace('%paraglide.lang%', locale)
					.replace('%paraglide.dir%', getTextDirection(locale))
		});
	});

const handleAuth: Handle = async ({ event, resolve }) => {
	if (building) return resolve(event);

	let auth: ReturnType<typeof createAuth>;
	try {
		auth = createAuth(event);
	} catch (error) {
		// Without BETTER_AUTH_SECRET / BETTER_AUTH_URL the app stays reachable as signed out,
		// so the login page can explain that no sign-in method is configured.
		console.error('Better Auth is not configured', error);
		event.locals.session = null;
		return resolve(event);
	}

	let session: Awaited<ReturnType<typeof auth.api.getSession>> = null;
	try {
		session = await auth.api.getSession({ headers: event.request.headers });
	} catch (error) {
		console.error('Failed to resolve the Better Auth session', error);
	}
	event.locals.session = session
		? {
				uid: session.user.id,
				email: session.user.email,
				name: session.user.name,
				emailVerified: session.user.emailVerified,
				sessionEpoch: session.session.sessionEpoch
			}
		: null;

	return svelteKitHandler({ auth, event, resolve, building });
};

export const handle: Handle = sequence(handleDatabase, handleAuth, handleParaglide);
