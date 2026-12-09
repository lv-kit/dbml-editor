import { error, fail, redirect } from '@sveltejs/kit';
import { authUser, organization, user, normalizedUserEmail } from '#lib/server/db/schema.js';
import { eq, and, isNull } from 'drizzle-orm';
import {
	canManageMembers,
	canChangeRole,
	canRemoveMember,
	canAssignRole,
	validateMemberRole,
	validateEmail,
	type MemberRole
} from '#lib/members.js';
import type { Actions, PageServerLoad } from './$types';
import { isDuplicateUserEmailError } from '#lib/server/services/unique-constraint-errors.js';
import {
	hasOtherActiveOwner,
	updateOrganizationMemberRole
} from '#lib/server/services/organization.js';

const LAST_OWNER_ERROR = '組織には少なくとも1人のオーナーが必要です';
const ROLE_CHANGED_ERROR =
	'このメンバーの権限は別の操作で変更されました。画面を更新してからやり直してください';

async function resolveCurrentUser(locals: App.Locals, orgId: number) {
	const session = locals.session;
	if (!session?.uid) return null;
	const [currentUser] = await locals.db
		.select({
			id: user.id,
			name: user.name,
			email: user.email,
			role: user.role
		})
		.from(user)
		.where(
			and(eq(user.authUserId, session.uid), eq(user.organizationId, orgId), isNull(user.deletedAt))
		);

	return currentUser ?? null;
}

export const load: PageServerLoad = async ({ params, locals, url }) => {
	const session = locals.session;
	if (!session?.uid) {
		const returnTo = encodeURIComponent(url.pathname + url.search);
		throw redirect(303, `/login?returnTo=${returnTo}`);
	}

	const [org] = await locals.db
		.select()
		.from(organization)
		.where(and(eq(organization.slug, params.slug), isNull(organization.deletedAt)));

	if (!org) {
		return { error: '組織が見つかりません', org: null, members: [], currentUser: null };
	}

	const currentUser = await resolveCurrentUser(locals, org.id);

	if (!currentUser) {
		throw error(403, 'この組織へのアクセス権がありません');
	}

	const members = await locals.db
		.select({ id: user.id, name: user.name, email: user.email, role: user.role })
		.from(user)
		.where(and(eq(user.organizationId, org.id), isNull(user.deletedAt)));

	return { org, members, currentUser };
};

export const actions: Actions = {
	add: async ({ request, params, locals }) => {
		const session = locals.session;
		if (!session?.uid) {
			return fail(401, { error: '認証が必要です' });
		}

		const data = await request.formData();
		const name = data.get('name');
		const email = data.get('email');
		const role = data.get('role');

		const [org] = await locals.db
			.select()
			.from(organization)
			.where(and(eq(organization.slug, params.slug), isNull(organization.deletedAt)));

		if (!org) {
			return fail(404, { error: '組織が見つかりません' });
		}

		const currentUser = await resolveCurrentUser(locals, org.id);

		if (
			!currentUser ||
			!validateMemberRole(currentUser.role) ||
			!canManageMembers(currentUser.role as MemberRole)
		) {
			return fail(403, { error: 'メンバーを管理する権限がありません' });
		}

		if (!name || typeof name !== 'string' || name.trim() === '') {
			return fail(400, { error: '名前を入力してください' });
		}

		if (!email || typeof email !== 'string' || !validateEmail(email)) {
			return fail(400, { error: '有効なメールアドレスを入力してください' });
		}

		const memberRole = typeof role === 'string' && validateMemberRole(role) ? role : 'member';
		if (memberRole !== 'member') {
			return fail(403, {
				error:
					'メールアドレスの確認後に、管理者またはオーナー権限を付与できます。まずメンバーとして追加してください。'
			});
		}

		if (!canAssignRole(currentUser.role as MemberRole, memberRole as MemberRole)) {
			return fail(403, { error: 'この権限を付与する権限がありません' });
		}

		try {
			const normalizedInsertEmail = email.trim().toLowerCase();

			const [existingUser] = await locals.db
				.select({ id: user.id })
				.from(user)
				.where(and(eq(normalizedUserEmail, normalizedInsertEmail), isNull(user.deletedAt)));

			if (existingUser) {
				return fail(409, { error: 'このメールアドレスは既に登録されています' });
			}

			await locals.db.insert(user).values({
				name: name.trim(),
				email: normalizedInsertEmail,
				userType: 'corporate',
				role: memberRole,
				organizationId: org.id
			});
		} catch (err) {
			if (isDuplicateUserEmailError(err)) {
				return fail(409, { error: 'このメールアドレスは既に登録されています' });
			}
			return fail(500, { error: 'メンバーの追加に失敗しました' });
		}

		return { success: true };
	},

	updateRole: async ({ request, params, locals }) => {
		const session = locals.session;
		if (!session?.uid) {
			return fail(401, { error: '認証が必要です' });
		}

		const data = await request.formData();
		const targetUserId = data.get('targetUserId');
		const newRole = data.get('role');

		const [org] = await locals.db
			.select()
			.from(organization)
			.where(and(eq(organization.slug, params.slug), isNull(organization.deletedAt)));

		if (!org) {
			return fail(404, { error: '組織が見つかりません' });
		}

		const currentUser = await resolveCurrentUser(locals, org.id);

		if (!currentUser) {
			return fail(403, { error: '権限がありません' });
		}

		if (!targetUserId) {
			return fail(400, { error: 'パラメータが不足しています' });
		}

		const targetUserIdNum = Number(targetUserId);
		if (!Number.isInteger(targetUserIdNum) || targetUserIdNum <= 0) {
			return fail(400, { error: '無効なユーザーIDです' });
		}

		if (!newRole || typeof newRole !== 'string' || !validateMemberRole(newRole)) {
			return fail(400, { error: '無効な権限です' });
		}

		const [targetUser] = await locals.db
			.select({
				id: user.id,
				role: user.role,
				authUserId: user.authUserId,
				authUserEmailVerified: authUser.emailVerified
			})
			.from(user)
			.leftJoin(authUser, eq(user.authUserId, authUser.id))
			.where(
				and(eq(user.id, targetUserIdNum), eq(user.organizationId, org.id), isNull(user.deletedAt))
			);

		if (!targetUser) {
			return fail(404, { error: 'ユーザーが見つかりません' });
		}
		if (newRole !== 'member' && (!targetUser.authUserId || !targetUser.authUserEmailVerified)) {
			return fail(403, { error: '登録メールアドレスの確認後に権限を付与できます。' });
		}
		const expectedAuthUserId = targetUser.authUserId;

		if (
			!validateMemberRole(currentUser.role) ||
			!validateMemberRole(targetUser.role) ||
			!canChangeRole(
				currentUser.role as MemberRole,
				targetUser.role as MemberRole,
				newRole as MemberRole,
				{ targetIsRequester: targetUser.id === currentUser.id }
			) ||
			!canAssignRole(currentUser.role as MemberRole, newRole as MemberRole)
		) {
			return fail(403, { error: '権限を変更する権限がありません' });
		}

		const demotesOwner = targetUser.role === 'owner' && newRole !== 'owner';
		if (
			demotesOwner &&
			!(await hasOtherActiveOwner(locals.db, { organizationId: org.id, userId: targetUserIdNum }))
		) {
			return fail(403, { error: LAST_OWNER_ERROR });
		}

		try {
			const updated = await updateOrganizationMemberRole(locals.db, {
				organizationId: org.id,
				userId: targetUserIdNum,
				role: newRole,
				expectedAuthUserId,
				expectedCurrentRole: targetUser.role
			});

			if (!updated) {
				const [currentTarget] = await locals.db
					.select({ role: user.role })
					.from(user)
					.where(
						and(
							eq(user.id, targetUserIdNum),
							eq(user.organizationId, org.id),
							isNull(user.deletedAt)
						)
					);
				if (!currentTarget) {
					return fail(404, { error: 'ユーザーが見つかりません' });
				}
				if (currentTarget.role !== targetUser.role) {
					return fail(409, { error: ROLE_CHANGED_ERROR });
				}
				if (demotesOwner) {
					return fail(403, { error: LAST_OWNER_ERROR });
				}
				if (newRole !== 'member') {
					return fail(403, {
						error: '登録メールアドレスの確認後に権限を付与できます。'
					});
				}
				return fail(404, { error: 'ユーザーが見つかりません' });
			}
		} catch {
			return fail(500, { error: '権限の変更に失敗しました' });
		}

		return { success: true };
	},

	remove: async ({ request, params, locals }) => {
		const session = locals.session;
		if (!session?.uid) {
			return fail(401, { error: '認証が必要です' });
		}

		const data = await request.formData();
		const targetUserId = data.get('targetUserId');

		const [org] = await locals.db
			.select()
			.from(organization)
			.where(and(eq(organization.slug, params.slug), isNull(organization.deletedAt)));

		if (!org) {
			return fail(404, { error: '組織が見つかりません' });
		}

		const currentUser = await resolveCurrentUser(locals, org.id);

		if (!currentUser) {
			return fail(403, { error: '権限がありません' });
		}

		if (!targetUserId) {
			return fail(400, { error: 'パラメータが不足しています' });
		}

		const targetUserIdNum = Number(targetUserId);
		if (!Number.isInteger(targetUserIdNum) || targetUserIdNum <= 0) {
			return fail(400, { error: '無効なユーザーIDです' });
		}

		const [targetUser] = await locals.db
			.select()
			.from(user)
			.where(
				and(eq(user.id, targetUserIdNum), eq(user.organizationId, org.id), isNull(user.deletedAt))
			);

		if (!targetUser) {
			return fail(404, { error: 'ユーザーが見つかりません' });
		}

		if (
			!validateMemberRole(currentUser.role) ||
			!validateMemberRole(targetUser.role) ||
			!canRemoveMember(currentUser.role as MemberRole, targetUser.role as MemberRole)
		) {
			return fail(403, { error: 'メンバーを削除する権限がありません' });
		}

		try {
			const removed = await locals.db
				.update(user)
				.set({ deletedAt: new Date() })
				.where(
					and(eq(user.id, targetUserIdNum), eq(user.organizationId, org.id), isNull(user.deletedAt))
				)
				.returning({ id: user.id });

			if (removed.length === 0) {
				return fail(404, { error: 'ユーザーが見つかりません' });
			}
		} catch {
			return fail(500, { error: 'メンバーの削除に失敗しました' });
		}

		return { success: true };
	}
};
