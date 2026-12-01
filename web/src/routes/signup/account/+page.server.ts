import { fail, redirect } from '@sveltejs/kit';
import { user, normalizedUserEmail } from '$lib/server/db/schema';
import { eq, and, isNull } from 'drizzle-orm';
import {
	PENDING_ORGANIZATION_COOKIE_NAME,
	readPendingOrganizationCookie,
	type PendingOrganization
} from '$lib/server/session';
import { createOrganizationWithOwnerAccount } from '$lib/server/services/organization-creation';
import {
	isDuplicateOrganizationSlugError,
	isDuplicateUserAuthIdError,
	isDuplicateUserEmailError
} from '$lib/server/services/unique-constraint-errors';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ url, locals }) => {
	const session = locals.session;

	// If not authenticated, redirect to login
	if (!session?.uid || !session.email) {
		const returnTo = encodeURIComponent(url.pathname + url.search);
		throw redirect(303, `/login?returnTo=${returnTo}`);
	}
	if (!session.emailVerified) {
		throw redirect(303, '/signup?error=email-verification');
	}

	const userType = url.searchParams.get('userType') ?? 'personal';

	return {
		userType,
		sessionEmail: session.email,
		sessionName: session.name || ''
	};
};

export const actions: Actions = {
	default: async ({ request, locals, cookies, platform }) => {
		const session = locals.session;

		// Verify user is authenticated
		if (!session?.uid || !session.email) {
			return fail(401, {
				name: '',
				email: '',
				error: '認証が必要です。再度ログインしてください。'
			});
		}
		if (!session.emailVerified) {
			return fail(403, {
				name: '',
				email: session.email,
				error: '業務アカウントを作成するには、登録メール宛てのログインリンクで確認してください。'
			});
		}

		const data = await request.formData();
		const name = data.get('name');
		const userType = data.get('userType');

		// Use normalized email from session, not from form
		const email = session.email.trim().toLowerCase();

		if (!name || typeof name !== 'string' || name.trim() === '') {
			return fail(400, {
				name: name ?? '',
				email: email,
				error: '名前を入力してください'
			});
		}

		if (userType !== 'personal' && userType !== 'corporate') {
			return fail(400, {
				name: name,
				email: email,
				error: '無効な利用形態です'
			});
		}

		let pendingOrganization: PendingOrganization | null = null;
		if (userType === 'corporate') {
			const pendingOrganizationCookie = cookies.get(PENDING_ORGANIZATION_COOKIE_NAME);
			pendingOrganization = pendingOrganizationCookie
				? await readPendingOrganizationCookie(
						pendingOrganizationCookie,
						session.uid,
						platform?.env as Record<string, unknown> | undefined
					)
				: null;
			if (!pendingOrganization) {
				return fail(403, {
					name,
					email,
					error: '組織登録の手続きが無効です。最初からやり直してください'
				});
			}
		}

		try {
			// Only a linked Better Auth ID identifies an existing business user.
			const [existingUser] = await locals.db
				.select()
				.from(user)
				.where(and(eq(user.authUserId, session.uid), isNull(user.deletedAt)));

			if (existingUser) {
				// User already registered, redirect to projects
				throw redirect(303, '/projects');
			}

			const [registeredEmail] = await locals.db
				.select({ id: user.id })
				.from(user)
				.where(and(eq(normalizedUserEmail, email), isNull(user.deletedAt)));
			if (registeredEmail) {
				return fail(403, {
					name,
					email,
					error: '登録済みのメールアドレスです。登録メール宛てのログインリンクで認証してください。'
				});
			}

			if (pendingOrganization) {
				await createOrganizationWithOwnerAccount(locals.db, {
					organization: pendingOrganization,
					owner: { name: name.trim(), email, authUserId: session.uid }
				});
			} else {
				await locals.db.insert(user).values({
					name: name.trim(),
					email: email,
					userType,
					role: 'member',
					organizationId: null,
					authUserId: session.uid
				});
			}
			cookies.delete(PENDING_ORGANIZATION_COOKIE_NAME, { path: '/' });
		} catch (error) {
			// If it's a redirect, re-throw it
			if (error && typeof error === 'object' && 'status' in error && error.status === 303) {
				throw error;
			}
			// A concurrent registration for the same Better Auth user already succeeded.
			if (isDuplicateUserAuthIdError(error)) {
				throw redirect(303, '/projects');
			}
			if (isDuplicateUserEmailError(error)) {
				return fail(403, {
					name,
					email,
					error: '登録済みのメールアドレスです。登録メール宛てのログインリンクで認証してください。'
				});
			}
			if (isDuplicateOrganizationSlugError(error)) {
				return fail(409, {
					name,
					email,
					error: 'このスラッグは既に使用されています。法人情報の入力からやり直してください'
				});
			}

			return fail(500, {
				name: name,
				email: email,
				error: 'アカウントの作成に失敗しました'
			});
		}

		throw redirect(303, '/projects');
	}
};
