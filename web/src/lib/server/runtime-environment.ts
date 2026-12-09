import { env as workerEnvironment } from 'cloudflare:workers';
import * as privateEnvironment from '$app/env/private';
import { resolveAuthEnvironment, type AuthEnvironment } from './auth-environment';

/**
 * Worker の binding・変数・secret（`cloudflare:workers`）を、`src/env.ts` で宣言した
 * 環境変数（`$app/env/private`）より優先して返す。
 */
export function getRuntimeEnvironment(): AuthEnvironment {
	return resolveAuthEnvironment(workerEnvironment as unknown as AuthEnvironment, {
		...privateEnvironment
	});
}

export function getDatabaseBinding(): D1Database {
	return workerEnvironment.DB;
}
