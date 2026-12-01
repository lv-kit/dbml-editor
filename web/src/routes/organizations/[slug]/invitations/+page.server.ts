import { error, fail, redirect } from '@sveltejs/kit';
import { and, eq, isNull } from 'drizzle-orm';
import { env } from '$env/dynamic/private';
import { organization, user } from '$lib/server/db/schema';
import { canManageMembers, validateEmail, validateMemberRole } from '$lib/members';
import { resolveAuthEnvironment, type AuthEnvironment } from '$lib/server/auth-environment';
import { sendOrganizationInvitationEmail } from '$lib/server/invitation-email';
import {
	createOrganizationInvitation,
	listOrganizationPendingInvitations,
	revokeOrganizationInvitation,
	type InvitationCreationResult
} from '$lib/server/services/organization-invitation';
import type { Actions, PageServerLoad } from './$types';

const CREATION_FAILURES: Record<
	Extract<InvitationCreationResult, { ok: false }>['reason'],
	{ status: number; message: string }
> = {
	'role-not-allowed': { status: 403, message: 'この権限で招待する権限がありません' },
	'user-not-found': {
		status: 404,
		message:
			'このメールアドレスのユーザーは登録されていません。未登録の方はメンバー管理から追加してください'
	},
	'email-unverified': {
		status: 400,
		message: 'メールアドレスの確認が完了していないユーザーは招待できません'
	},
	'already-affiliated': { status: 409, message: 'このユーザーは既に組織に所属しています' },
	duplicate: { status: 409, message: 'このメールアドレスには既に招待を送っています' }
};

/** The organization and the signed-in user's membership in it, or null when either is missing. */
async function resolveManagedOrganization(locals: App.Locals, slug: string) {
	const session = locals.session;
	if (!session?.uid) return { session: null, organization: null, currentUser: null };

	const [currentOrganization] = await locals.db
		.select({ id: organization.id, name: organization.name, slug: organization.slug })
		.from(organization)
		.where(and(eq(organization.slug, slug), isNull(organization.deletedAt)));
	if (!currentOrganization) return { session, organization: null, currentUser: null };

	const [currentUser] = await locals.db
		.select({ id: user.id, role: user.role })
		.from(user)
		.where(
			and(
				eq(user.authUserId, session.uid),
				eq(user.organizationId, currentOrganization.id),
				isNull(user.deletedAt)
			)
		);
	return { session, organization: currentOrganization, currentUser: currentUser ?? null };
}

export const load: PageServerLoad = async ({ params, locals, url }) => {
	const resolved = await resolveManagedOrganization(locals, params.slug);
	if (!resolved.session) {
		const returnTo = encodeURIComponent(url.pathname + url.search);
		throw redirect(303, `/login?returnTo=${returnTo}`);
	}
	if (!resolved.organization) throw error(404, '組織が見つかりません');
	const currentUser = resolved.currentUser;
	if (
		!currentUser ||
		!validateMemberRole(currentUser.role) ||
		!canManageMembers(currentUser.role)
	) {
		throw error(403, '招待を管理する権限がありません');
	}

	const invitations = await listOrganizationPendingInvitations(locals.db, {
		organizationId: resolved.organization.id,
		now: new Date()
	});
	return {
		org: resolved.organization,
		invitations,
		canInviteAdmin: currentUser.role === 'owner'
	};
};

export const actions: Actions = {
	create: async ({ request, params, locals, platform }) => {
		const resolved = await resolveManagedOrganization(locals, params.slug);
		if (!resolved.session) return fail(401, { error: '認証が必要です' });
		if (!resolved.organization) return fail(404, { error: '組織が見つかりません' });
		const currentUser = resolved.currentUser;
		if (
			!currentUser ||
			!validateMemberRole(currentUser.role) ||
			!canManageMembers(currentUser.role)
		) {
			return fail(403, { error: '招待を管理する権限がありません' });
		}

		const data = await request.formData();
		const email = data.get('email');
		const role = data.get('role');
		if (typeof email !== 'string' || !validateEmail(email)) {
			return fail(400, { error: '有効なメールアドレスを入力してください' });
		}
		if (typeof role !== 'string' || !validateMemberRole(role)) {
			return fail(400, { error: '無効な権限です' });
		}

		const result = await createOrganizationInvitation(locals.db, {
			organizationId: resolved.organization.id,
			inviter: { id: currentUser.id, role: currentUser.role },
			email,
			role,
			now: new Date()
		});
		if (!result.ok) {
			const failure = CREATION_FAILURES[result.reason];
			return fail(failure.status, { error: failure.message });
		}

		const emailSent = await sendOrganizationInvitationEmail(
			resolveAuthEnvironment(platform?.env as AuthEnvironment | undefined, env as AuthEnvironment),
			{ to: result.email, organizationName: resolved.organization.name }
		);
		return { success: true, result: 'created' as const, emailSent };
	},

	revoke: async ({ request, params, locals }) => {
		const resolved = await resolveManagedOrganization(locals, params.slug);
		if (!resolved.session) return fail(401, { error: '認証が必要です' });
		if (!resolved.organization) return fail(404, { error: '組織が見つかりません' });
		const currentUser = resolved.currentUser;
		if (
			!currentUser ||
			!validateMemberRole(currentUser.role) ||
			!canManageMembers(currentUser.role)
		) {
			return fail(403, { error: '招待を管理する権限がありません' });
		}

		const data = await request.formData();
		const invitationId = Number(data.get('invitationId'));
		if (!Number.isInteger(invitationId) || invitationId <= 0) {
			return fail(400, { error: '無効な招待IDです' });
		}

		const revoked = await revokeOrganizationInvitation(locals.db, {
			organizationId: resolved.organization.id,
			invitationId,
			now: new Date()
		});
		if (!revoked) return fail(404, { error: '招待が見つかりません' });
		return { success: true, result: 'revoked' as const };
	}
};
