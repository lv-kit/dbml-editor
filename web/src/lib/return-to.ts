export function getSafeReturnTo(returnTo: string | null, origin: string, fallback: string): string {
	if (!returnTo || !returnTo.startsWith('/') || returnTo.startsWith('//')) {
		return fallback;
	}
	try {
		const resolved = new URL(returnTo, origin);
		if (resolved.origin !== origin) return fallback;
		return `${resolved.pathname}${resolved.search}${resolved.hash}`;
	} catch {
		return fallback;
	}
}
