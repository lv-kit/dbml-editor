export function isDuplicateUserEmailError(error: unknown): boolean {
	const visited = new Set<object>();
	let current: unknown = error;

	while (typeof current === 'object' && current !== null && !visited.has(current)) {
		visited.add(current);

		if (
			'message' in current &&
			typeof current.message === 'string' &&
			current.message.includes('UNIQUE constraint failed: user.email')
		) {
			return true;
		}

		current = 'cause' in current ? current.cause : undefined;
	}

	return false;
}
