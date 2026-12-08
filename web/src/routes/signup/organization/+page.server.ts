import { fail, redirect } from '@sveltejs/kit';
import { and, eq, isNull } from 'drizzle-orm';
import { organization } from '$lib/server/db/schema';
import {
	createPendingOrganizationCookie,
	PENDING_ORGANIZATION_COOKIE_NAME,
	PENDING_ORGANIZATION_DURATION_SECONDS
} from '$lib/server/session';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
	const session = locals.session;
	if (!session?.uid || !session.email) {
		const returnTo = encodeURIComponent(url.pathname + url.search);
		throw redirect(303, `/login?returnTo=${returnTo}`);
	}
	if (!session.emailVerified) throw redirect(303, '/signup?error=email-verification');
};

export const actions: Actions = {
	default: async ({ request, locals, cookies, platform }) => {
		const session = locals.session;
		if (!session?.uid || !session.email) {
			return fail(401, { name: '', slug: '', error: '認証が必要です' });
		}
		if (!session.emailVerified) {
			return fail(403, {
				name: '',
				slug: '',
				error: '組織を作成するには、登録メール宛てのログインリンクで確認してください。'
			});
		}

		const data = await request.formData();
		const name = data.get('name');
		const slug = data.get('slug');

		if (!name || typeof name !== 'string' || name.trim() === '') {
			return fail(400, { name: name ?? '', slug: slug ?? '', error: '組織名を入力してください' });
		}

		if (!slug || typeof slug !== 'string' || slug.trim() === '') {
			return fail(400, {
				name: name,
				slug: slug ?? '',
				error: 'スラッグを入力してください'
			});
		}

		if (!/^[a-z0-9-]+$/.test(slug.trim())) {
			return fail(400, {
				name: name,
				slug: slug,
				error: 'スラッグは半角英数字とハイフンのみ使用できます'
			});
		}

		const organizationName = name.trim();
		const organizationSlug = slug.trim();
		try {
			const [existingOrganization] = await locals.db
				.select({ id: organization.id })
				.from(organization)
				.where(and(eq(organization.slug, organizationSlug), isNull(organization.deletedAt)));
			if (existingOrganization) {
				return fail(409, {
					name: name,
					slug: slug,
					error: 'このスラッグは既に使用されています'
				});
			}

			// The organization is created together with its owner at the account step.
			const pendingOrganizationCookie = await createPendingOrganizationCookie(
				{ uid: session.uid, name: organizationName, slug: organizationSlug },
				platform?.env as Record<string, unknown> | undefined
			);
			cookies.set(PENDING_ORGANIZATION_COOKIE_NAME, pendingOrganizationCookie, {
				path: '/',
				httpOnly: true,
				secure: true,
				sameSite: 'lax',
				maxAge: PENDING_ORGANIZATION_DURATION_SECONDS
			});
		} catch {
			return fail(500, {
				name: name,
				slug: slug,
				error: '組織情報の確認に失敗しました'
			});
		}

		throw redirect(303, '/signup/account?userType=corporate');
	}
};
