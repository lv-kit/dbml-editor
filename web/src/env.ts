import { defineEnvVars } from '@sveltejs/kit/env';

// 未設定でも起動できるよう、すべて任意として読む。必須かどうかの判定は
// `#lib/server/auth.js` と `src/auth.ts` が、値の有無から行う。
const optionalString = { schema: (value: string | undefined) => value };

export const variables = defineEnvVars({
	BETTER_AUTH_SECRET: optionalString,
	BETTER_AUTH_URL: optionalString,
	AUTH_EMAIL_FROM: optionalString,
	GOOGLE_CLIENT_ID: optionalString,
	GOOGLE_CLIENT_SECRET: optionalString,
	MICROSOFT_CLIENT_ID: optionalString,
	MICROSOFT_CLIENT_SECRET: optionalString
});
