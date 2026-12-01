function errorChainIncludes(error: unknown, message: string): boolean {
	const visited = new Set<object>();
	let current: unknown = error;

	while (typeof current === 'object' && current !== null && !visited.has(current)) {
		visited.add(current);

		if (
			'message' in current &&
			typeof current.message === 'string' &&
			current.message.includes(message)
		) {
			return true;
		}

		current = 'cause' in current ? current.cause : undefined;
	}

	return false;
}

export function isDuplicateUserEmailError(error: unknown): boolean {
	return errorChainIncludes(error, "UNIQUE constraint failed: index 'user_email_active_unique'");
}

export function isDuplicateOrganizationSlugError(error: unknown): boolean {
	return errorChainIncludes(error, 'UNIQUE constraint failed: organization.slug');
}

export function isDuplicateUserAuthIdError(error: unknown): boolean {
	return errorChainIncludes(error, 'UNIQUE constraint failed: user.auth_user_id');
}

export function isDuplicatePendingInvitationError(error: unknown): boolean {
	return errorChainIncludes(
		error,
		'UNIQUE constraint failed: organization_invitation.organization_id, organization_invitation.email'
	);
}
