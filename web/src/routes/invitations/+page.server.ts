import { fail, redirect } from '@sveltejs/kit';
import {
	acceptOrganizationInvitation,
	declineOrganizationInvitation,
	listPendingInvitationsForAuthUser
} from '#lib/server/services/organization-invitation.js';
import type { Actions, PageServerLoad } from './$types';

function readInvitationId(data: FormData): number | null {
	const invitationId = Number(data.get('invitationId'));
	return Number.isInteger(invitationId) && invitationId > 0 ? invitationId : null;
}

export const load: PageServerLoad = async ({ locals, url }) => {
	const session = locals.session;
	if (!session?.uid) {
		const returnTo = encodeURIComponent(url.pathname + url.search);
		throw redirect(303, `/login?returnTo=${returnTo}`);
	}

	return listPendingInvitationsForAuthUser(locals.db, {
		authUserId: session.uid,
		now: new Date()
	});
};

export const actions: Actions = {
	accept: async ({ request, locals }) => {
		const session = locals.session;
		if (!session?.uid) return fail(401, { error: '認証が必要です' });

		const invitationId = readInvitationId(await request.formData());
		if (invitationId === null) return fail(400, { error: '無効な招待IDです' });

		const result = await acceptOrganizationInvitation(locals.db, {
			authUserId: session.uid,
			invitationId,
			now: new Date()
		});
		if (!result.ok) {
			return result.reason === 'already-affiliated'
				? fail(409, { error: '既に組織に所属しているため、招待を承諾できません' })
				: fail(404, { error: '招待が見つからないか、有効期限が切れています' });
		}

		throw redirect(303, '/organizations');
	},

	decline: async ({ request, locals }) => {
		const session = locals.session;
		if (!session?.uid) return fail(401, { error: '認証が必要です' });

		const invitationId = readInvitationId(await request.formData());
		if (invitationId === null) return fail(400, { error: '無効な招待IDです' });

		const declined = await declineOrganizationInvitation(locals.db, {
			authUserId: session.uid,
			invitationId,
			now: new Date()
		});
		if (!declined) return fail(404, { error: '招待が見つからないか、有効期限が切れています' });
		return { success: true };
	}
};
