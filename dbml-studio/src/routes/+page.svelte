<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { getCurrentWindow } from '@tauri-apps/api/window';
	import { ArrowLeft, Download, FilePlus2, FolderOpen, SaveAll, Settings, X } from '@lucide/svelte';
	import DbmlCodeEditor from '#lib/components/DbmlCodeEditor.svelte';
	import DbmlDiagram from '#lib/components/DbmlDiagram.svelte';
	import EditorStatus from '#lib/components/EditorStatus.svelte';
	import HelpTooltip from '#lib/components/HelpTooltip.svelte';
	import SplitPane from '#lib/components/SplitPane.svelte';
	import SettingsDialog from '#lib/components/SettingsDialog.svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import {
		DEFAULT_SPLIT_RATIO,
		SPLIT_RATIO_STORAGE_KEY,
		isSaveShortcut,
		parseStoredSplitRatio,
		saveShortcutLabel
	} from '#lib/editor-layout.js';
	import { validateDbml } from '#lib/dbml-validator.js';
	import { applyLocale, LOCALE_STORAGE_KEY, messages, resolveLocale, type Locale } from '#lib/i18n.js';
	import {
		applyDarkMode,
		LEGACY_THEME_STORAGE_KEY,
		resolveDarkMode,
		resolveThemePreference,
		THEME_STORAGE_KEY,
		type ThemePreference
	} from '#lib/theme.js';
	import {
		exportDbmlFile,
		isTauriRuntime,
		openDbmlFile,
		readBrowserDbmlFile,
		saveDbmlFile,
		saveDbmlFileAs
	} from '#lib/file-system.js';
	import { confirmDiscardChanges } from '#lib/unsaved-changes.js';

	let content = $state('');
	let savedContent = $state('');
	let currentPath = $state<string | null>(null);
	let currentFileName = $state('untitled.dbml');
	let hasStarted = $state(false);
	let activePanel = $state<'editor' | 'diagram'>('editor');
	let isBusy = $state(false);
	let isSaving = $state(false);
	let errorMessage = $state<string | null>(null);
	let isDark = $state(
		typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
	);
	let locale = $state<Locale>('ja');
	let themePreference = $state<ThemePreference>('system');
	let isSettingsOpen = $state(false);
	let fileInput: HTMLInputElement | null = $state(null);
	let settingsButton: HTMLButtonElement | null = $state(null);
	let splitRatio = $state(DEFAULT_SPLIT_RATIO);
	let shortcutLabel = $state('Ctrl+S');

	let isEdited = $derived(content !== savedContent);
	let text = $derived(messages[locale]);
	let validation = $derived(validateDbml(content, text.emptyDbml));

	onMount(() => {
		const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
		themePreference = resolveThemePreference(
			localStorage.getItem(THEME_STORAGE_KEY),
			localStorage.getItem(LEGACY_THEME_STORAGE_KEY)
		);
		localStorage.setItem(THEME_STORAGE_KEY, themePreference);
		updateTheme(mediaQuery.matches);
		const handleSystemThemeChange = (event: MediaQueryListEvent) => {
			if (themePreference === 'system') updateTheme(event.matches);
		};
		mediaQuery.addEventListener('change', handleSystemThemeChange);
		locale = resolveLocale(localStorage.getItem(LOCALE_STORAGE_KEY), navigator.language);
		applyLocale(document.documentElement, locale);
		try {
			splitRatio = parseStoredSplitRatio(localStorage.getItem(SPLIT_RATIO_STORAGE_KEY));
		} catch {
			splitRatio = DEFAULT_SPLIT_RATIO;
		}
		shortcutLabel = saveShortcutLabel(navigator.platform);
		const stopWatchingWindowClose = watchWindowClose();

		return () => {
			mediaQuery.removeEventListener('change', handleSystemThemeChange);
			stopWatchingWindowClose();
		};
	});

	function watchWindowClose(): () => void {
		if (!isTauriRuntime()) {
			const handleBeforeUnload = (event: BeforeUnloadEvent) => {
				if (isEdited) event.preventDefault();
			};
			window.addEventListener('beforeunload', handleBeforeUnload);
			return () => window.removeEventListener('beforeunload', handleBeforeUnload);
		}

		let isDisposed = false;
		let unlisten: (() => void) | null = null;
		getCurrentWindow()
			.onCloseRequested(async (event) => {
				if (!(await confirmDiscardIfEdited())) event.preventDefault();
			})
			.then((stopListening) => {
				if (isDisposed) stopListening();
				else unlisten = stopListening;
			})
			.catch((error: unknown) => {
				const message = error instanceof Error ? error.message : text.unknownError;
				errorMessage = `${text.closeConfirmationUnavailable}: ${message}`;
			});
		return () => {
			isDisposed = true;
			unlisten?.();
		};
	}

	async function confirmDiscardIfEdited(): Promise<boolean> {
		if (!isEdited) return true;
		return confirmDiscardChanges(text.discardChangesConfirm, text.unsavedChangesTitle);
	}

	async function confirmBeforeReplacingDocument(): Promise<boolean> {
		if (isBusy) return false;
		isBusy = true;
		try {
			return await confirmDiscardIfEdited();
		} finally {
			isBusy = false;
		}
	}

	function applyDarkClass(dark: boolean) {
		applyDarkMode(document.documentElement, dark);
	}

	function changeSplitRatio(ratio: number) {
		splitRatio = ratio;
		try {
			localStorage.setItem(SPLIT_RATIO_STORAGE_KEY, String(ratio));
		} catch {
			// The ratio still applies for this session when storage is unavailable.
		}
	}

	function handleWindowKeydown(event: KeyboardEvent) {
		if (!hasStarted || isSettingsOpen || !isSaveShortcut(event)) return;
		event.preventDefault();
		if (isEdited && !isBusy) saveFile();
	}

	function changeLocale(nextLocale: Locale) {
		locale = nextLocale;
		applyLocale(document.documentElement, locale);
		localStorage.setItem(LOCALE_STORAGE_KEY, locale);
	}

	function updateTheme(prefersDark: boolean) {
		isDark = resolveDarkMode(themePreference, prefersDark);
		applyDarkClass(isDark);
	}

	function changeTheme(nextPreference: ThemePreference) {
		themePreference = nextPreference;
		localStorage.setItem(THEME_STORAGE_KEY, themePreference);
		updateTheme(window.matchMedia('(prefers-color-scheme: dark)').matches);
	}

	async function closeSettings() {
		isSettingsOpen = false;
		await tick();
		settingsButton?.focus();
	}

	function initialDbml() {
		return `// ${text.newDbmlComment}

Table users {
  id integer [primary key]
  email varchar [not null, unique]
  created_at timestamp
}
`;
	}

	async function startNew() {
		if (!(await confirmBeforeReplacingDocument())) return;

		content = initialDbml();
		savedContent = '';
		currentPath = null;
		currentFileName = text.untitledFileName;
		hasStarted = true;
		errorMessage = null;
	}

	function goHome() {
		hasStarted = false;
		errorMessage = null;
	}

	async function openFile() {
		if (!(await confirmBeforeReplacingDocument())) return;

		if (!isTauriRuntime()) {
			fileInput?.click();
			return;
		}

		await runFileAction(async () => {
			const document = await openDbmlFile();
			if (!document) return;

			loadDocument(document);
		}, text.fileOpenFailed);
	}

	async function handleBrowserFileSelect(event: Event & { currentTarget: HTMLInputElement }) {
		const input = event.currentTarget;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;

		await runFileAction(async () => {
			loadDocument(await readBrowserDbmlFile(file));
		}, text.fileOpenFailed);
	}

	function loadDocument(document: { content: string; path: string | null; fileName: string }) {
		content = document.content;
		savedContent = document.content;
		currentPath = document.path;
		currentFileName = document.fileName;
		hasStarted = true;
	}

	async function saveFile() {
		const path = currentPath;
		if (!path) {
			await saveFileAs();
			return;
		}

		await runFileAction(async () => {
			isSaving = true;
			const savingContent = content;
			await saveDbmlFile(path, savingContent);
			savedContent = savingContent;
		}, text.fileSaveFailed);
	}

	async function saveFileAs() {
		await runFileAction(async () => {
			isSaving = true;
			const document = await saveDbmlFileAs(content, currentFileName);
			if (!document) return;

			currentPath = document.path;
			currentFileName = document.fileName;
			savedContent = document.content;
		}, text.fileSaveFailed);
	}

	async function exportFile() {
		await runFileAction(async () => {
			await exportDbmlFile(content, currentFileName);
		}, text.fileSaveFailed);
	}

	async function runFileAction(action: () => Promise<void>, fallbackMessage: string) {
		isBusy = true;
		errorMessage = null;
		try {
			await action();
		} catch (error) {
			const message = error instanceof Error ? error.message : text.unknownError;
			errorMessage = `${fallbackMessage}: ${message}`;
		} finally {
			isBusy = false;
			isSaving = false;
		}
	}
</script>

<svelte:window onkeydown={handleWindowKeydown} />

<input
	bind:this={fileInput}
	type="file"
	accept=".dbml,text/plain"
	class="sr-only"
	tabindex="-1"
	onchange={handleBrowserFileSelect}
/>

{#snippet errorBanner()}
	{#if errorMessage}
		<div
			class="flex items-center justify-between gap-4 border-b border-destructive/30 bg-destructive/10 px-4 py-2 text-sm text-destructive"
			role="alert"
		>
			<span>{errorMessage}</span>
			<button
				type="button"
				onclick={() => (errorMessage = null)}
				class="rounded p-1 transition-colors hover:bg-destructive/15 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
				aria-label={text.closeError}
			>
				<X class="size-4" />
			</button>
		</div>
	{/if}
{/snippet}

{#snippet settingsTrigger()}
	<button
		bind:this={settingsButton}
		type="button"
		class="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
		onclick={() => (isSettingsOpen = true)}
		aria-label={text.settings}
		title={text.settings}
	>
		<Settings class="size-4" />
	</button>
{/snippet}

{#if !hasStarted}
	<main class="flex h-screen flex-col bg-background text-foreground">
		<header class="flex h-12 shrink-0 items-center justify-between border-b border-border px-4">
			<h1 class="text-sm font-semibold">{text.appName}</h1>
			{@render settingsTrigger()}
		</header>

		{@render errorBanner()}

		<section class="flex flex-1 items-center justify-center px-4 py-12">
			<div class="w-full max-w-xl">
				<div class="grid gap-3 sm:grid-cols-2">
					{#each [{ action: startNew, icon: FilePlus2, title: text.newFile, description: text.newFileDescription }, { action: openFile, icon: FolderOpen, title: text.openFile, description: text.openFileDescription }] as option (option.title)}
						<button
							type="button"
							onclick={option.action}
							disabled={isBusy}
							class="flex flex-col items-start rounded-xl border border-border bg-card p-5 text-left shadow-xs transition hover:border-primary/50 hover:shadow-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60"
						>
							<span
								class="mb-4 inline-flex size-9 items-center justify-center rounded-lg bg-accent text-accent-foreground"
							>
								<option.icon class="size-4.5" />
							</span>
							<span class="font-medium">{option.title}</span>
							<span class="mt-1 text-sm text-muted-foreground">{option.description}</span>
						</button>
					{/each}
				</div>
			</div>
		</section>
	</main>
{:else}
	<main class="flex h-screen flex-col bg-background text-foreground">
		<header class="flex h-12 shrink-0 items-center gap-2 border-b border-border px-2 sm:px-3">
			<Button variant="ghost" size="icon" onclick={goHome} aria-label={text.backToStart}>
				<ArrowLeft />
			</Button>
			<span class="min-w-0 truncate text-sm font-medium" title={currentPath ?? currentFileName}
				>{currentFileName}</span
			>
			<EditorStatus
				state={isSaving ? 'saving' : isEdited ? 'unsaved' : 'saved'}
				hasError={!validation.valid}
				labels={{ saved: text.saved, unsaved: text.unsaved, saving: text.saving }}
				errorLabel={text.dbmlError}
			/>

			<div class="ml-auto flex shrink-0 items-center gap-1">
				<Button
					variant="ghost"
					size="sm"
					onclick={startNew}
					disabled={isBusy}
					aria-label={text.new}
				>
					<FilePlus2 />
					<span class="hidden xl:inline">{text.new}</span>
				</Button>
				<Button
					variant="ghost"
					size="sm"
					onclick={openFile}
					disabled={isBusy}
					aria-label={text.open}
				>
					<FolderOpen />
					<span class="hidden xl:inline">{text.open}</span>
				</Button>
				<Button
					variant="ghost"
					size="sm"
					onclick={saveFileAs}
					disabled={isBusy}
					aria-label={text.saveAs}
				>
					<SaveAll />
					<span class="hidden xl:inline">{text.saveAs}</span>
				</Button>
				<Button
					variant="ghost"
					size="icon"
					onclick={exportFile}
					disabled={isBusy}
					aria-label={text.export}
					title={text.export}
				>
					<Download />
				</Button>
				<span class="mx-1 hidden h-5 w-px bg-border sm:block" aria-hidden="true"></span>
				<HelpTooltip {locale} />
				{@render settingsTrigger()}
				<Button
					size="sm"
					class="ml-1"
					onclick={saveFile}
					disabled={!isEdited || isBusy}
					aria-keyshortcuts="Meta+S Control+S"
				>
					{isSaving ? text.saving : text.save}
					<kbd
						class="hidden rounded border border-primary-foreground/25 px-1 font-sans text-[10px] leading-4 opacity-80 sm:inline"
						>{shortcutLabel}</kbd
					>
				</Button>
			</div>
		</header>

		{@render errorBanner()}

		{#if !validation.valid}
			<div
				class="border-b border-warning/35 bg-warning/10 px-4 py-2 font-mono text-xs text-foreground"
				role="alert"
				aria-live="assertive"
			>
				{validation.error}
			</div>
		{/if}

		<div class="border-b border-border p-1.5 md:hidden">
			<div
				class="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1"
				role="group"
				aria-label={text.viewMode}
			>
				{#each [{ panel: 'editor', label: text.editor }, { panel: 'diagram', label: text.diagram }] as const as option (option.panel)}
					<button
						type="button"
						aria-pressed={activePanel === option.panel}
						onclick={() => (activePanel = option.panel)}
						class="rounded-md px-3 py-1.5 text-sm text-muted-foreground transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-pressed:bg-background aria-pressed:font-medium aria-pressed:text-foreground aria-pressed:shadow-xs"
					>
						{option.label}
					</button>
				{/each}
			</div>
		</div>

		<SplitPane
			ratio={splitRatio}
			onratiochange={changeSplitRatio}
			separatorLabel={text.resizePanes}
			mobilePane={activePanel === 'editor' ? 'start' : 'end'}
		>
			{#snippet start()}
				<DbmlCodeEditor
					value={content}
					onchange={(value) => (content = value)}
					label={text.editor}
				/>
			{/snippet}
			{#snippet end()}
				<DbmlDiagram
					dbml={content}
					onchange={(value) => (content = value)}
					darkMode={isDark}
					{locale}
				/>
			{/snippet}
		</SplitPane>
	</main>
{/if}

{#if isSettingsOpen}
	<SettingsDialog
		{locale}
		{themePreference}
		confirmUpdateInstall={confirmDiscardIfEdited}
		onclose={closeSettings}
		onlocalechange={changeLocale}
		onthemechange={changeTheme}
	/>
{/if}
