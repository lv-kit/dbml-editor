import { SignJWT, jwtVerify } from 'jose';
import { getRuntimeEnvironment } from './runtime-environment';

const PENDING_ORGANIZATION_COOKIE_NAME = 'pending_organization';
const PENDING_ORGANIZATION_DURATION_SECONDS = 60 * 10;

export interface PendingOrganization {
	name: string;
	slug: string;
}

interface PendingOrganizationPayload extends PendingOrganization {
	uid: string;
}

function getSecret(): Uint8Array {
	const source = getRuntimeEnvironment();
	const secret = source['BETTER_AUTH_SECRET'];
	if (typeof secret !== 'string' || secret.length < 32)
		throw new Error('BETTER_AUTH_SECRET must be at least 32 characters');
	return new TextEncoder().encode(secret);
}

export async function createPendingOrganizationCookie(
	payload: PendingOrganizationPayload
): Promise<string> {
	const token = await new SignJWT({ ...payload })
		.setProtectedHeader({ alg: 'HS256' })
		.setIssuedAt()
		.setExpirationTime(`${PENDING_ORGANIZATION_DURATION_SECONDS}s`)
		.sign(getSecret());
	return token;
}

/**
 * Return the organization the user entered at the organization signup step,
 * or null when the cookie is invalid, expired, or issued to another user.
 */
export async function readPendingOrganizationCookie(
	cookie: string,
	uid: string
): Promise<PendingOrganization | null> {
	try {
		const { payload } = await jwtVerify(cookie, getSecret());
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
