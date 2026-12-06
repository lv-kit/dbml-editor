import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

// Tauri 外のブラウザでもフロントエンドが描画されることだけを確認する。
test('トップ画面に見出しが表示される', async ({ app, screen }) => {
  await app.open('/');
  await expect(screen.getByRole('heading', { level: 1 })).toBeVisible();
});
