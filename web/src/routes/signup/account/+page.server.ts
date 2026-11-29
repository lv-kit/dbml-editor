import { fail, redirect } from '@sveltejs/kit';
import { organization, user } from '$lib/server/db/schema';
import { eq, and, isNull, sql } from 'drizzle-orm';
import {
	PENDING_ORGANIZATION_COOKIE_NAME,
	verifyPendingOrganizationCookie
} from '$lib/server/session';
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
	const organizationId = url.searchParams.get('organizationId');

	return {
		userType,
		organizationId: organizationId ? Number(organizationId) : null,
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
		const organizationId = data.get('organizationId');

		// Use normalized email from session, not from form
		const email = session.email.trim().toLowerCase();

		if (!name || typeof name !== 'string' || name.trim() === '') {
			return fail(400, {
				name: name ?? '',
				email: email,
				error: '名前を入力してください'
			});
		}

		const orgId = organizationId ? Number(organizationId) : null;
		if (userType !== 'personal' && userType !== 'corporate') {
			return fail(400, {
				name: name,
				email: email,
				error: '無効な利用形態です'
			});
		}
		if (userType === 'personal' && orgId !== null) {
			return fail(400, {
				name: name,
				email: email,
				error: '個人利用では組織を指定できません'
			});
		}
		if (userType === 'corporate' && orgId === null) {
			return fail(400, {
				name: name,
				email: email,
				error: '組織情報がありません。最初からやり直してください'
			});
		}
		if (orgId !== null && (!Number.isInteger(orgId) || orgId <= 0)) {
			return fail(400, {
				name: name,
				email: email,
				error: '無効な組織IDです'
			});
		}

		if (orgId !== null) {
			const pendingOrganizationCookie = cookies.get(PENDING_ORGANIZATION_COOKIE_NAME);
			const isAuthorized = pendingOrganizationCookie
				? await verifyPendingOrganizationCookie(
						pendingOrganizationCookie,
						session.uid,
						orgId,
						platform?.env as Record<string, unknown> | undefined
					)
				: false;
			if (!isAuthorized) {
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
				.where(and(sql`lower(trim(${user.email})) = ${email}`, isNull(user.deletedAt)));
			if (registeredEmail) {
				return fail(403, {
					name,
					email,
					error: '登録済みのメールアドレスです。登録メール宛てのログインリンクで認証してください。'
				});
			}

			// Determine role: only assign 'owner' if org exists and has no existing owner
			let role = 'member';
			if (orgId) {
				const [org] = await locals.db.select().from(organization).where(eq(organization.id, orgId));
				if (!org) {
					return fail(400, {
						name: name,
						email: email,
						error: '指定された組織が見つかりません'
					});
				}
				const [existingOwner] = await locals.db
					.select({ id: user.id })
					.from(user)
					.where(
						and(eq(user.organizationId, orgId), eq(user.role, 'owner'), isNull(user.deletedAt))
					);
				role = existingOwner ? 'member' : 'owner';
			}

			await locals.db.insert(user).values({
				name: name.trim(),
				email: email,
				userType,
				role,
				organizationId: orgId,
				authUserId: session.uid
			});
			cookies.delete(PENDING_ORGANIZATION_COOKIE_NAME, { path: '/' });
		} catch (error) {
			// If it's a redirect, re-throw it
			if (error && typeof error === 'object' && 'status' in error && error.status === 303) {
				throw error;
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
