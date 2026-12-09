import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import { applyLocalD1Migrations } from './db/local-d1-migrations';
import { resolve } from 'node:path';
import { createDb } from '#lib/server/db/index.js';
import { load as loginLoad } from '../../routes/login/+page.server';
import { getProviderAvailability } from '../../auth';
import { createAuth } from './auth';
import { resolveAuthEnvironment } from './auth-environment';

const mocks = vi.hoisted(() => ({ workerEnvironment: {} as Record<string, unknown> }));

const privateEnvironment = vi.hoisted(() => ({
	BETTER_AUTH_SECRET: 'test-only-auth-secret-long-enough-for-validation',
	BETTER_AUTH_URL: 'http://localhost:5173',
	GOOGLE_CLIENT_ID: 'test-google-client',
	GOOGLE_CLIENT_SECRET: 'test-google-secret'
}));

vi.mock('#lib/server/runtime-environment.js', async () => {
	const { resolveAuthEnvironment } = await import('./auth-environment');
	return {
		getRuntimeEnvironment: () =>
			resolveAuthEnvironment(mocks.workerEnvironment, { ...privateEnvironment }),
		getDatabaseBinding: () => mocks.workerEnvironment.DB
	};
});

describe('auth environment resolution with local platform bindings', () => {
	let binding: D1Database;
	let dispose: (() => Promise<void>) | undefined;

	beforeAll(async () => {
		const platform = await getPlatformProxy<{ DB: D1Database }>({
			configPath: resolve(process.cwd(), 'wrangler.jsonc'),
			persist: false,
			remoteBindings: false
		});
		binding = platform.env.DB;
		dispose = platform.dispose;
		await applyLocalD1Migrations(binding);
	});

	afterAll(async () => {
		await dispose?.();
	});

	it('keeps private Vite settings when platform env provides only bindings', async () => {
		mocks.workerEnvironment.DB = binding;
		const event = {
			locals: { db: createDb(binding), session: null },
			url: new URL('http://localhost:5173/login')
		};

		const providers = getProviderAvailability();
		expect(providers.find((provider) => provider.id === 'google')?.ready).toBe(true);
		expect(providers.find((provider) => provider.id === 'microsoft')?.ready).toBe(false);

		const page = await loginLoad(event as never);
		if (!page || !('providers' in page) || !page.providers) {
			throw new Error('login page did not load');
		}
		expect(page.providers.find((provider) => provider.id === 'google')?.ready).toBe(true);
		const auth = createAuth(event as never);
		const sessionResponse = await auth.handler(
			new Request('http://localhost:5173/api/auth/get-session', {
				headers: { origin: 'http://localhost:5173' }
			})
		);
		expect(sessionResponse.status).toBe(200);
		expect(await sessionResponse.json()).toBeNull();
	});

	it('lets configured platform values override private fallbacks', () => {
		const privateEnvironment = {
			BETTER_AUTH_URL: 'http://private.example.test',
			BETTER_AUTH_SECRET: 'test-only-secret'
		};
		const platformEnvironment = {
			DB: binding,
			BETTER_AUTH_URL: 'http://platform.example.test',
			OPTIONAL_SETTING: undefined
		};

		const resolved = resolveAuthEnvironment(platformEnvironment, privateEnvironment);
		expect(resolved).toMatchObject({
			BETTER_AUTH_URL: 'http://platform.example.test',
			BETTER_AUTH_SECRET: 'test-only-secret'
		});
		expect(resolved.DB).toBe(binding);
		expect(resolved).not.toHaveProperty('OPTIONAL_SETTING');
		expect(privateEnvironment.BETTER_AUTH_URL).toBe('http://private.example.test');
	});
});
