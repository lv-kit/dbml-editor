export type AuthEnvironment = Record<string, unknown>;

export function resolveAuthEnvironment(
	platformEnvironment: AuthEnvironment | undefined,
	privateEnvironment: AuthEnvironment
): AuthEnvironment {
	const resolvedEnvironment = { ...privateEnvironment };

	for (const [key, value] of Object.entries(platformEnvironment ?? {})) {
		if (value !== undefined) resolvedEnvironment[key] = value;
	}

	return resolvedEnvironment;
}
