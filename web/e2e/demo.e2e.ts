import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

test('デモページに見出しが表示される', async ({ app, screen }) => {
	await app.open('/demo/playwright');
	await expect(screen.getByRole('heading', { level: 1 })).toBeVisible();
});
