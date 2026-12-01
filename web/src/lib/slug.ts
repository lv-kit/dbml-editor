/** Derives an organization slug candidate (a-z, 0-9 and single hyphens) from a display name. */
export function slugFromName(name: string): string {
	return name
		.toLowerCase()
		.replace(/\s+/g, '-')
		.replace(/[^a-z0-9-]/g, '')
		.replace(/-+/g, '-')
		.replace(/^-|-$/g, '');
}
