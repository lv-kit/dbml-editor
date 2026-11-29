import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { getPlatformProxy } from 'wrangler';
import { resolve } from 'node:path';
import { createDb } from '$lib/server/db';
import { load as loginLoad } from '../../routes/login/+page.server';
import { getProviderAvailability } from '../../auth';
import { createAuth } from './auth';
import { resolveAuthEnvironment } from './auth-environment';

vi.mock('$env/dynamic/private', () => ({
	env: {
		BETTER_AUTH_SECRET: 'test-only-auth-secret-long-enough-for-validation',
		BETTER_AUTH_URL: 'http://localhost:5173',
		GOOGLE_CLIENT_ID: 'test-google-client',
		GOOGLE_CLIENT_SECRET: 'test-google-secret'
	}
}));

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
		for (const migrationFile of [
			'0000_cute_xavin.sql',
			'0001_exotic_the_watchers.sql',
			'0002_real_blue_blade.sql',
			'0003_common_sugar_man.sql'
		]) {
			const migration = await readFile(
				new URL(`../../../migrations/${migrationFile}`, import.meta.url),
				'utf8'
			);
			for (const statement of migration.split('--> statement-breakpoint')) {
				if (statement.trim()) await binding.prepare(statement).run();
			}
		}
	});

	afterAll(async () => {
		await dispose?.();
	});

	it('keeps private Vite settings when platform env provides only bindings', async () => {
		const event = {
			platform: { env: { DB: binding } },
			locals: { db: createDb(binding), session: null },
			url: new URL('http://localhost:5173/login')
		};

		const providers = getProviderAvailability(event as never);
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
