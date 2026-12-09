<script lang="ts">
	import { goto, refreshAll } from '$app/navigation';
	import { LogOut } from '@lucide/svelte';
	import { authClient } from '#lib/auth-client.js';
	import { NAVIGATION_ITEMS, activeNavigationSection } from '#lib/app-navigation.js';
	import AppLogo from './AppLogo.svelte';
	import ThemeToggle from './ThemeToggle.svelte';

	interface Props {
		pathname: string;
		userName: string;
		userEmail: string;
	}

	let { pathname, userName, userEmail }: Props = $props();

	let activeSection = $derived(activeNavigationSection(pathname));
	let isMenuOpen = $state(false);
	let isSigningOut = $state(false);
	let signOutError = $state<string | null>(null);
	let menuRoot: HTMLDivElement | undefined = $state();
	let menuTrigger: HTMLButtonElement | undefined = $state();
	let initial = $derived((userName.trim() || userEmail).charAt(0).toUpperCase());

	$effect(() => {
		if (!isMenuOpen) return;
		const closeOnOutsidePointer = (event: PointerEvent) => {
			if (menuRoot && !menuRoot.contains(event.target as Node)) isMenuOpen = false;
		};
		const closeOnEscape = (event: KeyboardEvent) => {
			if (event.key !== 'Escape') return;
			isMenuOpen = false;
			menuTrigger?.focus();
		};
		window.addEventListener('pointerdown', closeOnOutsidePointer, true);
		window.addEventListener('keydown', closeOnEscape);
		return () => {
			window.removeEventListener('pointerdown', closeOnOutsidePointer, true);
			window.removeEventListener('keydown', closeOnEscape);
		};
	});

	async function signOut() {
		isSigningOut = true;
		signOutError = null;
		let signedOut = false;
		try {
			const result = await authClient.signOut();
			signedOut = !result.error;
		} catch {
			signedOut = false;
		}
		if (!signedOut) {
			signOutError = 'ログアウトに失敗しました。もう一度お試しください。';
			isSigningOut = false;
			return;
		}
		await refreshAll();
		await goto('/login');
	}
</script>

<header class="sticky top-0 z-40 border-b border-border bg-background/85 backdrop-blur">
	<div class="mx-auto flex h-14 max-w-6xl items-center gap-6 px-4 sm:px-6">
		<a
			href="/projects"
			class="flex items-center gap-2 rounded-md text-sm font-semibold focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
		>
			<AppLogo />
			<span class="hidden sm:inline">DBML Editor</span>
		</a>

		<nav aria-label="メイン" class="flex items-center gap-1">
			{#each NAVIGATION_ITEMS as item (item.section)}
				<a
					href={item.href}
					aria-current={activeSection === item.section ? 'page' : undefined}
					class="rounded-md px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-[current=page]:bg-secondary aria-[current=page]:font-medium aria-[current=page]:text-foreground"
				>
					{item.label}
				</a>
			{/each}
		</nav>

		<div class="ml-auto flex items-center gap-1">
			<ThemeToggle />
			<div class="relative" bind:this={menuRoot}>
				<button
					bind:this={menuTrigger}
					type="button"
					class="ml-1 inline-flex size-8 items-center justify-center rounded-full bg-secondary text-xs font-semibold text-secondary-foreground ring-offset-2 ring-offset-background transition hover:ring-2 hover:ring-border focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
					aria-label="アカウントメニュー"
					aria-expanded={isMenuOpen}
					aria-controls={isMenuOpen ? 'account-menu' : undefined}
					onclick={() => (isMenuOpen = !isMenuOpen)}
				>
					{initial}
				</button>

				{#if isMenuOpen}
					<div
						id="account-menu"
						role="region"
						aria-label="アカウント"
						class="absolute top-full right-0 z-50 mt-2 w-64 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg"
					>
						<div class="px-3 py-2">
							<p class="truncate text-sm font-medium">{userName}</p>
							<p class="truncate text-xs text-muted-foreground">{userEmail}</p>
						</div>
						<div class="my-1 h-px bg-border" aria-hidden="true"></div>
						<button
							type="button"
							class="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:outline-none disabled:opacity-50"
							onclick={signOut}
							disabled={isSigningOut}
						>
							<LogOut class="size-4" />
							{isSigningOut ? 'ログアウト中…' : 'ログアウト'}
						</button>
						{#if signOutError}
							<p class="px-3 py-2 text-xs text-destructive" role="alert">{signOutError}</p>
						{/if}
					</div>
				{/if}
			</div>
		</div>
	</div>
</header>
