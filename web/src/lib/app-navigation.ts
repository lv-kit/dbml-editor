export type NavigationSection = 'projects' | 'organizations';

export const NAVIGATION_ITEMS: ReadonlyArray<{
	section: NavigationSection;
	href: string;
	label: string;
}> = [
	{ section: 'projects', href: '/projects', label: 'プロジェクト' },
	{ section: 'organizations', href: '/organizations', label: '組織' }
];

const PATHS_WITHOUT_APP_HEADER = ['/login', '/signup', '/demo', '/doc'];
const EDITOR_PATH_PATTERN = /^\/projects\/[^/]+\/?$/;

function isWithinPath(pathname: string, basePath: string): boolean {
	return pathname === basePath || pathname.startsWith(`${basePath}/`);
}

export function shouldShowAppHeader(pathname: string, isSignedIn: boolean): boolean {
	if (!isSignedIn) return false;
	if (PATHS_WITHOUT_APP_HEADER.some((basePath) => isWithinPath(pathname, basePath))) return false;
	return !EDITOR_PATH_PATTERN.test(pathname);
}

export function activeNavigationSection(pathname: string): NavigationSection | null {
	const item = NAVIGATION_ITEMS.find(({ href }) => isWithinPath(pathname, href));
	return item?.section ?? null;
}
