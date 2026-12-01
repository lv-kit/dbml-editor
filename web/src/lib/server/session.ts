import { SignJWT, jwtVerify } from 'jose';
import { env } from '$env/dynamic/private';
import { resolveAuthEnvironment, type AuthEnvironment } from './auth-environment';

const PENDING_ORGANIZATION_COOKIE_NAME = 'pending_organization';
const PENDING_ORGANIZATION_DURATION_SECONDS = 60 * 10;

export interface PendingOrganization {
	name: string;
	slug: string;
}

interface PendingOrganizationPayload extends PendingOrganization {
	uid: string;
}

function getSecret(platformEnvironment?: AuthEnvironment): Uint8Array {
	const source = resolveAuthEnvironment(platformEnvironment, env as AuthEnvironment);
	const secret = source['BETTER_AUTH_SECRET'];
	if (typeof secret !== 'string' || secret.length < 32)
		throw new Error('BETTER_AUTH_SECRET must be at least 32 characters');
	return new TextEncoder().encode(secret);
}

export async function createPendingOrganizationCookie(
	payload: PendingOrganizationPayload,
	platformEnvironment?: AuthEnvironment
): Promise<string> {
	const token = await new SignJWT({ ...payload })
		.setProtectedHeader({ alg: 'HS256' })
		.setIssuedAt()
		.setExpirationTime(`${PENDING_ORGANIZATION_DURATION_SECONDS}s`)
		.sign(getSecret(platformEnvironment));
	return token;
}

/**
 * Return the organization the user entered at the organization signup step,
 * or null when the cookie is invalid, expired, or issued to another user.
 */
export async function readPendingOrganizationCookie(
	cookie: string,
	uid: string,
	platformEnvironment?: AuthEnvironment
): Promise<PendingOrganization | null> {
	try {
		const { payload } = await jwtVerify(cookie, getSecret(platformEnvironment));
		const { name, slug } = payload;
		if (payload['uid'] !== uid || typeof name !== 'string' || typeof slug !== 'string') {
			return null;
		}
		return { name, slug };
	} catch {
		return null;
	}
}

export { PENDING_ORGANIZATION_COOKIE_NAME, PENDING_ORGANIZATION_DURATION_SECONDS };
