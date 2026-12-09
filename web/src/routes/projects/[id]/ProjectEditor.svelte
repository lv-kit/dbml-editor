<script lang="ts">
	import { getContext, onMount, untrack } from 'svelte';
	import { deserialize } from '$app/forms';
	import { beforeNavigate } from '$app/navigation';
	import {
		ArrowLeft,
		ChevronRight,
		Download,
		FilePlus2,
		FolderOpen,
		HardDriveUpload,
		X
	} from '@lucide/svelte';
	import DbmlCodeEditor from '#lib/components/DbmlCodeEditor.svelte';
	import DbmlDiagram from '#lib/components/DbmlDiagram.svelte';
	import EditorStatus from '#lib/components/EditorStatus.svelte';
	import HelpTooltip from '#lib/components/HelpTooltip.svelte';
	import SplitPane from '#lib/components/SplitPane.svelte';
	import ThemeToggle from '#lib/components/ThemeToggle.svelte';
	import { validateDbml, type ValidationResult } from '#lib/dbml-validator.js';
	import {
		SPLIT_RATIO_STORAGE_KEY,
		DEFAULT_SPLIT_RATIO,
		isSaveShortcut,
		parseStoredSplitRatio,
		saveShortcutLabel
	} from '#lib/editor-layout.js';
	import {
		isFileSystemAccessSupported,
		openDbmlFile,
		writeToFileHandle
	} from '#lib/file-system.js';
	import { SAVE_FAILED_MESSAGE, interpretSaveResult, type SaveOutcome } from '#lib/project-save.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import type { PageData } from './$types';

	let { project }: { project: PageData['project'] } = $props();

	const theme = getContext<{ readonly isDark: boolean }>('darkMode');

	// The parent remounts this component per project id via {#key}, so the editor state
	// starts from the loaded content once and is not overwritten when load data is invalidated.
	const initialContent = untrack(() => project.dbmlContent);
	let content = $state(initialContent);
	let savedContent = $state(initialContent);
	let isEdited = $derived(content !== savedContent);
	let isSaving = $state(false);
	let saveError = $state<string | null>(null);
	let hasStarted = $state(!!initialContent);
	let activePanel = $state<'editor' | 'diagram'>('editor');
	let fileInput = $state<HTMLInputElement>();
	let fileHandle = $state<FileSystemFileHandle | null>(null);
	let splitRatio = $state(DEFAULT_SPLIT_RATIO);
	let shortcutLabel = $state('Ctrl+S');

	let isOverwriting = $state(false);
	let overwriteError = $state<string | null>(null);
	let openError = $state<string | null>(null);

	let validation = $derived<ValidationResult>(validateDbml(content));

	const DISCARD_CONFIRM_MESSAGE = '未保存の変更があります。破棄して移動しますか？';

	// A "leave" navigation (tab close, reload, external URL) can only be held by the browser's native prompt.
	beforeNavigate((navigation) => {
		if (!isEdited) return;
		if (navigation.type === 'leave' || !confirm(DISCARD_CONFIRM_MESSAGE)) navigation.cancel();
	});

	function handleBeforeUnload(event: BeforeUnloadEvent) {
		if (isEdited) event.preventDefault();
	}

	function describeFailure(prefix: string, error: unknown): string {
		return `${prefix}: ${error instanceof Error ? error.message : '不明なエラー'}`;
	}

	onMount(() => {
		shortcutLabel = saveShortcutLabel(navigator.platform);
		try {
			splitRatio = parseStoredSplitRatio(localStorage.getItem(SPLIT_RATIO_STORAGE_KEY));
		} catch {
			splitRatio = DEFAULT_SPLIT_RATIO;
		}
	});

	function changeSplitRatio(ratio: number) {
		splitRatio = ratio;
		try {
			localStorage.setItem(SPLIT_RATIO_STORAGE_KEY, String(ratio));
		} catch {
			// Storage can be unavailable (private mode); the ratio still applies to this visit.
		}
	}

	function handleWindowKeydown(event: KeyboardEvent) {
		if (!hasStarted || !isSaveShortcut(event)) return;
		event.preventDefault();
		if (isEdited && !isSaving) save();
	}

	async function handleFileSelect(event: Event) {
		const input = event.target as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;
		openError = null;

		try {
			const text = await file.text();
			content = text;
			savedContent = project.dbmlContent;
			hasStarted = true;
		} catch (error) {
			openError = describeFailure('ファイルを読み込めませんでした', error);
		} finally {
			// Without this, choosing the same file again fires no change event and a retry is ignored.
			input.value = '';
		}
	}

	async function handleFileSelectWithApi() {
		openError = null;
		try {
			const result = await openDbmlFile();
			content = result.content;
			fileHandle = result.handle;
			savedContent = project.dbmlContent;
			hasStarted = true;
		} catch (e) {
			if (e instanceof DOMException && e.name === 'AbortError') return;
			openError = describeFailure('ファイルを開けませんでした', e);
		}
	}

	function startNew() {
		openError = null;
		content = `// ${project.name}\n// 新しいDBMLスキーマを作成してください\n\nTable example {\n  id integer [primary key]\n  name varchar\n  created_at timestamp\n}\n`;
		savedContent = project.dbmlContent;
		hasStarted = true;
	}

	function selectFile() {
		if (isFileSystemAccessSupported()) {
			handleFileSelectWithApi();
		} else {
			fileInput?.click();
		}
	}

	async function save() {
		isSaving = true;
		saveError = null;
		// Edits made while the request is in flight are not part of it and must stay unsaved.
		const savingContent = content;
		try {
			const formData = new FormData();
			formData.set('dbmlContent', savingContent);

			const response = await fetch(`/projects/${project.id}?/save`, {
				method: 'POST',
				body: formData,
				headers: { accept: 'application/json', 'x-sveltekit-action': 'true' }
			});
			const responseText = await response.text();

			let outcome: SaveOutcome;
			try {
				outcome = interpretSaveResult(deserialize(responseText));
			} catch {
				outcome = { saved: false, message: SAVE_FAILED_MESSAGE };
			}
			if (outcome.saved) {
				savedContent = savingContent;
			} else {
				saveError = outcome.message;
			}
		} catch {
			saveError = '保存に失敗しました。ネットワーク接続を確認してください。';
		} finally {
			isSaving = false;
		}
	}

	async function overwriteLocalFile() {
		if (!fileHandle || !validation.valid) return;
		isOverwriting = true;
		overwriteError = null;
		try {
			await writeToFileHandle(fileHandle, content);
		} catch (e) {
			overwriteError = describeFailure('ファイル上書きに失敗しました', e);
		} finally {
			isOverwriting = false;
		}
	}

	function download() {
		const blob = new Blob([content], { type: 'text/plain' });
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = `${project.name}.dbml`;
		a.click();
		URL.revokeObjectURL(url);
	}

	let errorMessage = $derived(saveError ?? overwriteError ?? openError);

	function dismissError() {
		saveError = null;
		overwriteError = null;
		openError = null;
	}
</script>

<svelte:window onkeydown={handleWindowKeydown} onbeforeunload={handleBeforeUnload} />
<svelte:head><title>{project.name} — DBML Editor</title></svelte:head>

{#snippet errorBanner()}
	{#if errorMessage}
		<div
			class="flex items-center justify-between gap-4 border-b border-destructive/30 bg-destructive/10 px-4 py-2 text-sm text-destructive"
			role="alert"
		>
			<span>{errorMessage}</span>
			<button
				type="button"
				onclick={dismissError}
				class="rounded p-1 transition-colors hover:bg-destructive/15 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
				aria-label="エラーを閉じる"
			>
				<X class="size-4" />
			</button>
		</div>
	{/if}
{/snippet}

{#if !hasStarted}
	<div class="flex min-h-screen flex-col bg-background">
		<header class="flex h-12 items-center gap-2 border-b border-border px-3">
			<Button href="/projects" variant="ghost" size="icon" aria-label="プロジェクト一覧へ戻る">
				<ArrowLeft />
			</Button>
			<span class="truncate text-sm font-medium">{project.name}</span>
			<ThemeToggle class="ml-auto" />
		</header>

		{@render errorBanner()}

		<main class="flex flex-1 items-center justify-center px-4 py-12">
			<div class="w-full max-w-xl">
				<h1 class="text-xl font-semibold tracking-tight">スキーマを用意しましょう</h1>
				<p class="mt-1.5 text-sm text-muted-foreground">
					テンプレートから書き始めるか、手元の .dbml ファイルを読み込みます。
				</p>

				<div class="mt-6 grid gap-3 sm:grid-cols-2">
					<button
						type="button"
						onclick={startNew}
						class="group flex flex-col items-start rounded-xl border border-border bg-card p-5 text-left shadow-xs transition hover:border-primary/50 hover:shadow-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none"
					>
						<span
							class="mb-4 inline-flex size-9 items-center justify-center rounded-lg bg-accent text-accent-foreground"
						>
							<FilePlus2 class="size-4.5" />
						</span>
						<span class="font-medium">新規作成</span>
						<span class="mt-1 text-sm text-muted-foreground">
							テンプレートから新しいスキーマを作成
						</span>
					</button>

					<button
						type="button"
						onclick={selectFile}
						class="group flex flex-col items-start rounded-xl border border-border bg-card p-5 text-left shadow-xs transition hover:border-primary/50 hover:shadow-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none"
					>
						<span
							class="mb-4 inline-flex size-9 items-center justify-center rounded-lg bg-accent text-accent-foreground"
						>
							<FolderOpen class="size-4.5" />
						</span>
						<span class="font-medium">ファイルを開く</span>
						<span class="mt-1 text-sm text-muted-foreground">
							既存の DBML ファイルを読み込んで編集
						</span>
					</button>
				</div>
				<input
					bind:this={fileInput}
					type="file"
					accept=".dbml"
					class="hidden"
					onchange={handleFileSelect}
				/>
			</div>
		</main>
	</div>
{:else}
	<div class="flex h-screen flex-col bg-background">
		<header class="flex h-12 shrink-0 items-center gap-2 border-b border-border px-2 sm:px-3">
			<Button href="/projects" variant="ghost" size="icon" aria-label="プロジェクト一覧へ戻る">
				<ArrowLeft />
			</Button>
			<nav aria-label="パンくずリスト" class="flex min-w-0 items-center gap-1.5 text-sm">
				<a
					href="/projects"
					class="hidden shrink-0 rounded text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:inline"
				>
					プロジェクト
				</a>
				<ChevronRight
					class="hidden size-3.5 shrink-0 text-muted-foreground sm:block"
					aria-hidden="true"
				/>
				<span class="truncate font-medium" aria-current="page">{project.name}</span>
			</nav>
			<EditorStatus
				state={isSaving ? 'saving' : isEdited ? 'unsaved' : 'saved'}
				hasError={!validation.valid}
				errorLabel="DBMLエラー"
			/>

			<div class="ml-auto flex shrink-0 items-center gap-1">
				{#if fileHandle}
					<Button
						variant="ghost"
						size="sm"
						onclick={overwriteLocalFile}
						disabled={!validation.valid || isOverwriting}
						title={validation.error
							? `バリデーションエラー: ${validation.error}`
							: 'ローカルファイルを上書き'}
						aria-label={validation.error
							? `ファイル上書き（バリデーションエラー: ${validation.error}）`
							: 'ローカルファイルを上書き'}
						data-testid="overwrite-button"
					>
						<HardDriveUpload />
						<span class="hidden lg:inline">{isOverwriting ? '上書き中…' : 'ファイル上書き'}</span>
					</Button>
				{/if}
				<Button variant="ghost" size="sm" onclick={download} aria-label="DBMLをダウンロード">
					<Download />
					<span class="hidden lg:inline">ダウンロード</span>
				</Button>
				<HelpTooltip />
				<ThemeToggle />
				<Button
					size="sm"
					class="ml-1"
					onclick={save}
					disabled={!isEdited || isSaving}
					aria-keyshortcuts="Meta+S Control+S"
				>
					{isSaving ? '保存中…' : '保存'}
					<kbd
						class="hidden rounded border border-primary-foreground/25 px-1 font-sans text-[10px] leading-4 opacity-80 sm:inline"
					>
						{shortcutLabel}
					</kbd>
				</Button>
			</div>
		</header>

		{@render errorBanner()}

		<div class="border-b border-border p-1.5 md:hidden">
			<div
				class="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1"
				role="group"
				aria-label="表示切替"
			>
				{#each [{ panel: 'editor', label: 'コード' }, { panel: 'diagram', label: '図' }] as const as option (option.panel)}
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
			separatorLabel="エディタとダイアグラムの幅を調整"
			mobilePane={activePanel === 'editor' ? 'start' : 'end'}
		>
			{#snippet start()}
				<DbmlCodeEditor value={content} onchange={(v) => (content = v)} label="DBMLコード" />
			{/snippet}
			{#snippet end()}
				<DbmlDiagram dbml={content} onchange={(v) => (content = v)} darkMode={theme.isDark} />
			{/snippet}
		</SplitPane>
	</div>
{/if}
