import type { AuthEnvironment } from '#lib/server/auth-environment.js';
import { getRuntimeEnvironment } from '#lib/server/runtime-environment.js';

export interface ProviderAvailability {
	id: 'google' | 'microsoft' | 'email';
	name: string;
	ready: boolean;
	registrationReady: boolean;
}

function getString(source: AuthEnvironment, key: string): string {
	const value = source[key];
	return typeof value === 'string' ? value : '';
}

export function getProviderAvailability(): ProviderAvailability[] {
	const source = getRuntimeEnvironment();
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
