import { env } from '$env/dynamic/private';
import type { RequestEvent } from '@sveltejs/kit';
import { resolveAuthEnvironment, type AuthEnvironment } from '$lib/server/auth-environment';

export interface ProviderAvailability {
	id: 'google' | 'microsoft' | 'email';
	name: string;
	ready: boolean;
	registrationReady: boolean;
}

function resolveEnv(event?: RequestEvent): AuthEnvironment {
	return resolveAuthEnvironment(
		event?.platform?.env as AuthEnvironment | undefined,
		env as AuthEnvironment
	);
}

function getString(source: AuthEnvironment, key: string): string {
	const value = source[key];
	return typeof value === 'string' ? value : '';
}

export function getProviderAvailability(event?: RequestEvent): ProviderAvailability[] {
	const source = resolveEnv(event);
	const authReady =
		getString(source, 'BETTER_AUTH_SECRET').length >= 32 &&
		Boolean(getString(source, 'BETTER_AUTH_URL'));
	const emailBinding = source.EMAIL;
	const emailReady =
		authReady &&
		typeof emailBinding !== 'string' &&
		Boolean(emailBinding) &&
		Boolean(getString(source, 'AUTH_EMAIL_FROM'));
	const googleReady =
		authReady &&
		Boolean(getString(source, 'GOOGLE_CLIENT_ID')) &&
		Boolean(getString(source, 'GOOGLE_CLIENT_SECRET'));
	const microsoftReady =
		authReady &&
		Boolean(getString(source, 'MICROSOFT_CLIENT_ID')) &&
		Boolean(getString(source, 'MICROSOFT_CLIENT_SECRET'));

	return [
		{
			id: 'google',
			name: 'Google',
			ready: googleReady,
			registrationReady: googleReady && emailReady
		},
		{
			id: 'microsoft',
			name: 'Microsoft',
			ready: microsoftReady,
			registrationReady: microsoftReady && emailReady
		},
		{
			id: 'email',
			name: 'Email',
			ready: emailReady,
			registrationReady: emailReady
		}
	];
}
