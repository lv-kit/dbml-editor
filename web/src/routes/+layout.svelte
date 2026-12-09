<script lang="ts">
	import { page } from '$app/state';
	import { locales, localizeHref } from '#lib/paraglide/runtime.js';
	import './layout.css';
	import favicon from '#lib/assets/favicon.svg';
	import { onMount, setContext } from 'svelte';
	import AppHeader from '#lib/components/AppHeader.svelte';
	import { shouldShowAppHeader } from '#lib/app-navigation.js';
	import {
		LEGACY_THEME_STORAGE_KEY,
		THEME_STORAGE_KEY,
		applyDarkMode,
		resolveDarkMode,
		resolveThemePreference,
		type ThemePreference
	} from '#lib/theme.js';

	let { children, data } = $props();

	let themePreference = $state<ThemePreference>('system');
	let prefersDark = $state(false);
	let isReady = $state(false);
	// app.html applies the saved theme before hydration; mirror it until onMount reads the preference.
	const initialDark =
		typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
	let isDark = $derived(isReady ? resolveDarkMode(themePreference, prefersDark) : initialDark);

	let session = $derived(data.session);
	let showAppHeader = $derived(shouldShowAppHeader(page.url.pathname, Boolean(session?.uid)));

	onMount(() => {
		themePreference = resolveThemePreference(
			readStorage(THEME_STORAGE_KEY),
			readStorage(LEGACY_THEME_STORAGE_KEY)
		);
		const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
		prefersDark = mediaQuery.matches;
		const updatePreference = (event: MediaQueryListEvent) => (prefersDark = event.matches);
		mediaQuery.addEventListener('change', updatePreference);
		isReady = true;
		return () => mediaQuery.removeEventListener('change', updatePreference);
	});

	$effect(() => {
		if (isReady) applyDarkMode(document.documentElement, isDark);
	});

	function readStorage(key: string): string | null {
		try {
			return localStorage.getItem(key);
		} catch {
			return null;
		}
	}

	function toggleDarkMode() {
		themePreference = isDark ? 'light' : 'dark';
		try {
			localStorage.setItem(THEME_STORAGE_KEY, themePreference);
			localStorage.removeItem(LEGACY_THEME_STORAGE_KEY);
		} catch {
			// Storage can be unavailable (private mode); the choice still applies to this visit.
		}
	}

	setContext('darkMode', {
		get isDark() {
			return isDark;
		},
		toggle: toggleDarkMode
	});
</script>

<svelte:head><link rel="icon" href={favicon} /></svelte:head>

{#if showAppHeader && session}
	<AppHeader pathname={page.url.pathname} userName={session.name} userEmail={session.email} />
{/if}
{@render children()}

<div style="display:none">
	{#each locales as locale (locale)}
		<a href={localizeHref(page.url.pathname, { locale })}>{locale}</a>
	{/each}
</div>
