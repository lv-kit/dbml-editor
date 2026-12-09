import { fail, redirect } from '@sveltejs/kit';
import { user } from '#lib/server/db/schema.js';
import { and, eq, isNull } from 'drizzle-orm';
import { createOrganizationForOwner } from '#lib/server/services/organization-creation.js';
import type { Actions, PageServerLoad } from './$types';

const AFFILIATED_USER_ERROR = '既に組織に所属しているため、新しい組織を作成できません';

export const load: PageServerLoad = async ({ locals, url }) => {
	const session = locals.session;
	if (!session?.uid) {
		const returnTo = encodeURIComponent(url.pathname + url.search);
		throw redirect(303, `/login?returnTo=${returnTo}`);
	}

	return {};
};

export const actions: Actions = {
	default: async ({ request, locals }) => {
		const session = locals.session;
		if (!session?.uid) {
			return fail(401, { name: '', slug: '', error: '認証が必要です' });
		}

		const [currentUser] = await locals.db
			.select({ id: user.id, organizationId: user.organizationId })
			.from(user)
			.where(and(eq(user.authUserId, session.uid), isNull(user.deletedAt)));

		if (!currentUser) {
			return fail(401, { name: '', slug: '', error: 'ユーザーが見つかりません' });
		}

		if (currentUser.organizationId !== null) {
			return fail(409, { name: '', slug: '', error: AFFILIATED_USER_ERROR });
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

		try {
			const organizationId = await createOrganizationForOwner(locals.db, {
				name: name.trim(),
				slug: slug.trim(),
				userId: currentUser.id
			});

			if (!organizationId) {
				return fail(500, {
					name,
					slug,
					error: '組織の作成に失敗しました'
				});
			}
		} catch {
			return fail(500, {
				name: name,
				slug: slug,
				error: '組織の作成に失敗しました'
			});
		}

		throw redirect(303, '/organizations');
	}
};
