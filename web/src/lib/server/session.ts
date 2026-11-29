import { SignJWT, jwtVerify } from 'jose';
import { env } from '$env/dynamic/private';
import { resolveAuthEnvironment, type AuthEnvironment } from './auth-environment';

const PENDING_ORGANIZATION_COOKIE_NAME = 'pending_organization';
const PENDING_ORGANIZATION_DURATION_SECONDS = 60 * 10;

interface PendingOrganizationPayload {
	uid: string;
	organizationId: number;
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

export async function verifyPendingOrganizationCookie(
	cookie: string,
	uid: string,
	organizationId: number,
	platformEnvironment?: AuthEnvironment
): Promise<boolean> {
	try {
		const { payload } = await jwtVerify(cookie, getSecret(platformEnvironment));
		return payload['uid'] === uid && payload['organizationId'] === organizationId;
	} catch {
		return false;
	}
}

export { PENDING_ORGANIZATION_COOKIE_NAME, PENDING_ORGANIZATION_DURATION_SECONDS };
