import { redirect } from '@sveltejs/kit';
import { getSafeReturnTo } from '$lib/return-to';
import { getProviderAvailability } from '../../../auth';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = (event) => {
	const { locals, url } = event;
	if (!locals.session) throw redirect(303, '/login?error=magic-link');

	const returnTo = getSafeReturnTo(url.searchParams.get('returnTo'), url.origin, '/signup');
	return {
		returnTo,
		providers: getProviderAvailability(event),
		linked: url.searchParams.get('linked') === '1'
	};
};
