import { redirect } from '@sveltejs/kit';
import { getProviderAvailability } from '../../auth';
import { getSafeReturnTo } from '#lib/return-to.js';
import { user, normalizedUserEmail } from '#lib/server/db/schema.js';
import { and, eq, isNull } from 'drizzle-orm';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
	const session = event.locals.session;
	const errors: Record<string, string> = {
		oauth: 'OAuthログインに失敗しました。もう一度お試しください。',
		'magic-link': 'ログインリンクが期限切れ、または使用済みです。新しいリンクを送信してください。',
		INVALID_TOKEN: 'ログインリンクが期限切れ、または使用済みです。新しいリンクを送信してください。',
		invalid_token: 'ログインリンクが期限切れ、または使用済みです。新しいリンクを送信してください。',
		link: 'ログイン方法を連携できませんでした。メールリンクでログイン後、再度お試しください。'
	};
	const errorCode = event.url.searchParams.get('error');
	const errorMessage = errorCode
		? (errors[errorCode] ?? 'ログインに失敗しました。もう一度お試しください。')
		: undefined;

	let magicLinkOnlyEmail: string | undefined;
	if (session?.uid && session.email) {
		const [linkedBusinessUser] = await event.locals.db
			.select({ id: user.id })
			.from(user)
			.where(and(eq(user.authUserId, session.uid), isNull(user.deletedAt)));
		if (!linkedBusinessUser) {
			const normalizedEmail = session.email.trim().toLowerCase();
			const [registeredEmail] = await event.locals.db
				.select({ id: user.id })
				.from(user)
				.where(
					and(
						eq(normalizedUserEmail, normalizedEmail),
						isNull(user.authUserId),
						isNull(user.deletedAt)
					)
				);
			if (registeredEmail) magicLinkOnlyEmail = session.email;
		}

		if (!magicLinkOnlyEmail && !errorMessage) {
			const safeReturnTo = getSafeReturnTo(
				event.url.searchParams.get('returnTo'),
				event.url.origin,
				'/projects'
			);
			throw redirect(303, safeReturnTo);
		}
	}

	const providers = getProviderAvailability();
	const returnTo = getSafeReturnTo(
		event.url.searchParams.get('returnTo'),
		event.url.origin,
		'/signup'
	);
	return {
		providers,
		returnTo,
		magicLinkOnlyEmail,
		errorMessage
	};
};
