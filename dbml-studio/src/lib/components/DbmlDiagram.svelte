<script lang="ts">
	import { messages, type Locale } from '#lib/i18n.js';
	import { HEADER_HEIGHT, ROW_HEIGHT } from './dbml-diagram-layout';
	import {
		keepLastValidDiagram,
		parseDbmlDiagram,
		tableKey,
		type DiagramRef,
		type DiagramTable,
		type ParsedDiagram
	} from './dbml-diagram-parser';
	import {
		DEFAULT_SCHEMA_NAME,
		addRefToDbml,
		removeFieldFromDbml,
		removeRefFromDbml,
		removeTableFromDbml
	} from './dbml-diagram-mutation';
	import { diagramPalette, zoomPercent, zoomViewBox } from './diagram-palette';
	import { Maximize, Minus, Plus } from '@lucide/svelte';

	interface Props {
		dbml: string;
		onchange?: (dbml: string) => void;
		darkMode?: boolean;
		locale: Locale;
	}

	let { dbml, onchange, darkMode = false, locale }: Props = $props();
	const instanceId = $props.id();
	let text = $derived(messages[locale]);

	interface NoteTooltip {
		table: string;
		field: string;
		fieldType: string;
		note: string;
		x: number;
		y: number;
	}

	const TOOLTIP_WIDTH = 240;
	const TOOLTIP_COLORS = {
		shadow: 'rgba(15,23,42,0.18)',
		body: '#0f172a',
		border: '#334155',
		divider: '#475569',
		type: '#fbbf24',
		note: '#e2e8f0'
	};

	let colors = $derived(diagramPalette(darkMode));

	// Custom table positions (overrides grid layout when dragged)
	let tablePositions: Record<string, { x: number; y: number }> = $state({});
	let parsed = $state<ParsedDiagram>({ tables: [], refs: [], error: null });
	let lastValidParsed = $state<ParsedDiagram | null>(null);
	// Shown only while the DBML is still the text the failed edit was attempted on.
	let mutationFailure = $state<{ dbml: string; message: string } | null>(null);
	let mutationErrorMessage = $derived(
		mutationFailure?.dbml === dbml ? mutationFailure.message : null
	);

	$effect(() => {
		const nextParsed = parseDbmlDiagram(dbml, tablePositions);

		if (!nextParsed.error) {
			parsed = nextParsed;
			lastValidParsed = nextParsed;
			return;
		}

		parsed = keepLastValidDiagram(nextParsed, lastValidParsed);
	});

	function getTableById(tableId: string): DiagramTable | undefined {
		return parsed.tables.find((table) => tableKey(table.schema, table.name) === tableId);
	}

	// Tables in the default schema keep their bare name so labels stay short.
	function tableLabel(schema: string, name: string): string {
		return schema === DEFAULT_SCHEMA_NAME ? name : `${schema}.${name}`;
	}

	function getFieldY(table: DiagramTable, fieldName: string): number {
		const fieldIndex = table.fields.findIndex((f) => f.name === fieldName);
		if (fieldIndex === -1) return table.y + HEADER_HEIGHT;
		return table.y + HEADER_HEIGHT + fieldIndex * ROW_HEIGHT + ROW_HEIGHT / 2;
	}

	function truncateText(text: string, maxChars: number): string {
		const chars = Array.from(text);
		if (chars.length <= maxChars) return text;
		if (maxChars <= 1) return '\u2026';
		return `${chars.slice(0, maxChars - 1).join('')}\u2026`;
	}

	// Split note text into up to two lines and truncate the final line with an ellipsis.
	function splitTooltipNote(note: string, maxCharsPerLine = 26, maxLines = 2): string[] {
		const chars = Array.from(note.trim());
		if (chars.length === 0) return [''];

		const lines: string[] = [];
		for (let i = 0; i < chars.length && lines.length < maxLines; i += maxCharsPerLine) {
			const lineChars = chars.slice(i, i + maxCharsPerLine);
			if (lines.length === maxLines - 1 && i + maxCharsPerLine < chars.length) {
				lines.push(`${lineChars.slice(0, Math.max(lineChars.length - 1, 1)).join('')}\u2026`);
				return lines;
			}
			lines.push(lineChars.join(''));
		}

		return lines;
	}

	function computeRefPath(ref: DiagramRef): string | null {
		const fromTable = getTableById(tableKey(ref.fromSchema, ref.fromTable));
		const toTable = getTableById(tableKey(ref.toSchema, ref.toTable));
		if (!fromTable || !toTable) return null;

		const fromY = getFieldY(fromTable, ref.fromField);
		const toY = getFieldY(toTable, ref.toField);

		const fromRight = fromTable.x + fromTable.width;
		const toLeft = toTable.x;
		const fromLeft = fromTable.x;
		const toRight = toTable.x + toTable.width;

		let x1: number, x2: number;
		if (fromRight <= toLeft) {
			x1 = fromRight;
			x2 = toLeft;
		} else if (toRight <= fromLeft) {
			x1 = fromLeft;
			x2 = toRight;
		} else {
			x1 = fromRight;
			x2 = toRight;
		}

		const cpOffset = Math.max(Math.abs(x2 - x1) * 0.4, 30);

		return `M ${x1} ${fromY} C ${x1 + cpOffset} ${fromY}, ${x2 - cpOffset * Math.sign(x2 - x1)} ${toY}, ${x2} ${toY}`;
	}

	let svgWidth = $derived(Math.max(800, ...parsed.tables.map((t) => t.x + t.width + 40)));
	let svgHeight = $derived(Math.max(600, ...parsed.tables.map((t) => t.y + t.height + 40)));

	// Pan & zoom state
	let containerEl: HTMLDivElement | undefined = $state();
	let viewBox = $state({ x: 0, y: 0, w: 0, h: 0 });
	let isPanning = $state(false);
	let panStart = $state({ x: 0, y: 0, vx: 0, vy: 0 });

	// Drag table state
	let draggingTable = $state<string | null>(null);
	let dragOffset = $state({ x: 0, y: 0 });

	// Connection drawing state
	let connecting = $state<{ table: string; field: string } | null>(null);
	let connectMousePos = $state({ x: 0, y: 0 });

	// Track if mouse actually moved during mousedown→mouseup (drag detection)
	let hasDragged = $state(false);
	let mouseDownPos = $state<{ x: number; y: number } | null>(null);
	const DRAG_THRESHOLD = 5;

	// Unified selection state
	type Selection =
		| { type: 'ref'; ref: DiagramRef }
		| { type: 'table'; tableId: string }
		| { type: 'field'; tableId: string; fieldName: string }
		| null;

	let selection = $state<Selection>(null);
	let selectedLabel = $derived.by(() => {
		if (selection?.type !== 'table') return '';
		const table = getTableById(selection.tableId);
		return table ? tableLabel(table.schema, table.name) : '';
	});

	// Highlight field under cursor during connection
	let hoveredField = $state<{ table: string; field: string } | null>(null);

	// Tooltip for field notes on hover
	let noteTooltip = $state<NoteTooltip | null>(null);

	$effect(() => {
		const element = containerEl;
		if (!element) return;

		let currentWidth = 0;
		let currentHeight = 0;
		const updateViewBox = () => {
			const { clientWidth, clientHeight } = element;
			if (clientWidth === 0 || clientHeight === 0) return;
			if (currentWidth === 0 || currentHeight === 0) {
				currentWidth = clientWidth;
				currentHeight = clientHeight;
				viewBox = { x: 0, y: 0, w: clientWidth, h: clientHeight };
				return;
			}
			if (currentWidth === clientWidth && currentHeight === clientHeight) return;
			const scale = viewBox.w / currentWidth;
			const centerX = viewBox.x + viewBox.w / 2;
			const centerY = viewBox.y + viewBox.h / 2;
			const width = clientWidth * scale;
			const height = clientHeight * scale;
			currentWidth = clientWidth;
			currentHeight = clientHeight;
			viewBox = {
				x: centerX - width / 2,
				y: centerY - height / 2,
				w: width,
				h: height
			};
		};

		updateViewBox();
		let frameId: number | undefined;
		const resizeObserver = new ResizeObserver(() => {
			if (frameId !== undefined) return;
			frameId = requestAnimationFrame(() => {
				frameId = undefined;
				updateViewBox();
			});
		});
		resizeObserver.observe(element);
		return () => {
			resizeObserver.disconnect();
			if (frameId !== undefined) cancelAnimationFrame(frameId);
		};
	});

	// Use window-level mouseup to reliably catch mouseup even if mouse leaves SVG elements
	$effect(() => {
		const onMouseUp = (e: MouseEvent) => handleMouseUp(e);
		window.addEventListener('mouseup', onMouseUp);
		return () => window.removeEventListener('mouseup', onMouseUp);
	});

	// Use window-level keydown (capture phase) so we intercept Delete/Backspace
	// before CodeMirror processes it when a diagram selection is active
	$effect(() => {
		const onKeyDown = (e: KeyboardEvent) => handleKeyDown(e);
		window.addEventListener('keydown', onKeyDown, true);
		return () => window.removeEventListener('keydown', onKeyDown, true);
	});

	// Clear selection when clicking outside the diagram container
	$effect(() => {
		const onMouseDown = (e: MouseEvent) => {
			if (selection && containerEl && !containerEl.contains(e.target as Node)) {
				selection = null;
			}
		};
		window.addEventListener('mousedown', onMouseDown, true);
		return () => window.removeEventListener('mousedown', onMouseDown, true);
	});

	function clientToSvg(clientX: number, clientY: number): { x: number; y: number } {
		if (!containerEl) return { x: 0, y: 0 };
		const rect = containerEl.getBoundingClientRect();
		return {
			x: viewBox.x + ((clientX - rect.left) / rect.width) * viewBox.w,
			y: viewBox.y + ((clientY - rect.top) / rect.height) * viewBox.h
		};
	}

	function zoomFromControls(factor: number) {
		viewBox = zoomViewBox(viewBox, factor, containerEl?.clientWidth ?? 0);
	}

	function resetView() {
		if (!containerEl) return;
		viewBox = { x: 0, y: 0, w: containerEl.clientWidth, h: containerEl.clientHeight };
	}

	let zoomLevel = $derived(zoomPercent(viewBox, containerEl?.clientWidth ?? 0));

	// The dot grid follows panning and zooming so the canvas feels anchored.
	let canvasStyle = $derived.by(() => {
		const pixelsPerUnit = viewBox.w > 0 ? (containerEl?.clientWidth ?? viewBox.w) / viewBox.w : 1;
		const gridSize = 20 * pixelsPerUnit;
		return [
			`background-color: ${colors.canvasBg}`,
			`background-image: radial-gradient(${colors.canvasDot} 1px, transparent 1px)`,
			`background-size: ${gridSize}px ${gridSize}px`,
			`background-position: ${-viewBox.x * pixelsPerUnit}px ${-viewBox.y * pixelsPerUnit}px`
		].join('; ');
	});

	function handleWheel(e: WheelEvent) {
		e.preventDefault();
		if (e.ctrlKey || e.metaKey) {
			const scaleFactor = e.deltaY > 0 ? 1.1 : 0.9;
			const rect = containerEl!.getBoundingClientRect();
			const mouseX = e.clientX - rect.left;
			const mouseY = e.clientY - rect.top;
			const svgX = viewBox.x + (mouseX / rect.width) * viewBox.w;
			const svgY = viewBox.y + (mouseY / rect.height) * viewBox.h;

			const newW = viewBox.w * scaleFactor;
			const newH = viewBox.h * scaleFactor;
			viewBox = {
				x: svgX - (mouseX / rect.width) * newW,
				y: svgY - (mouseY / rect.height) * newH,
				w: newW,
				h: newH
			};
		} else {
			const panSpeed = viewBox.w / (containerEl?.clientWidth || 800);
			viewBox = {
				...viewBox,
				x: viewBox.x + e.deltaX * panSpeed,
				y: viewBox.y + e.deltaY * panSpeed
			};
		}
	}

	function handleMouseDown(e: MouseEvent) {
		// Left click on empty area (not on table header/field/ref — those call stopPropagation)
		// → clear selection
		if (e.button === 0 && !e.shiftKey && !draggingTable && !connecting) {
			selection = null;
		}

		if (draggingTable || connecting) return;
		if (e.button === 1 || (e.button === 0 && e.shiftKey)) {
			isPanning = true;
			panStart = { x: e.clientX, y: e.clientY, vx: viewBox.x, vy: viewBox.y };
			e.preventDefault();
		}
	}

	function checkDragThreshold(e: MouseEvent) {
		if (!hasDragged && mouseDownPos) {
			const dx = e.clientX - mouseDownPos.x;
			const dy = e.clientY - mouseDownPos.y;
			if (Math.sqrt(dx * dx + dy * dy) >= DRAG_THRESHOLD) {
				hasDragged = true;
			}
		}
	}

	function handleMouseMove(e: MouseEvent) {
		checkDragThreshold(e);

		if (draggingTable && hasDragged) {
			const svgPos = clientToSvg(e.clientX, e.clientY);
			tablePositions = {
				...tablePositions,
				[draggingTable]: {
					x: svgPos.x - dragOffset.x,
					y: svgPos.y - dragOffset.y
				}
			};
			return;
		}

		if (connecting && hasDragged) {
			connectMousePos = clientToSvg(e.clientX, e.clientY);
			return;
		}

		if (!isPanning || !containerEl) return;
		const scale = viewBox.w / containerEl.clientWidth;
		viewBox = {
			...viewBox,
			x: panStart.vx - (e.clientX - panStart.x) * scale,
			y: panStart.vy - (e.clientY - panStart.y) * scale
		};
	}

	function handleMouseUp(e: MouseEvent) {
		if (draggingTable) {
			const tableId = draggingTable;
			draggingTable = null;
			if (!hasDragged) {
				// Click on table header → select table
				selection = { type: 'table', tableId };
				containerEl?.focus();
			}
			mouseDownPos = null;
			hasDragged = false;
			return;
		}

		if (connecting) {
			const source = connecting;
			connecting = null;
			if (!hasDragged) {
				// Click on field → select field
				selection = { type: 'field', tableId: source.table, fieldName: source.field };
				containerEl?.focus();
			} else {
				// Dragged → try to create ref
				const svgPos = clientToSvg(e.clientX, e.clientY);
				const target = findFieldAtPosition(svgPos.x, svgPos.y);
				if (target && (target.table !== source.table || target.field !== source.field)) {
					addRef(source.table, source.field, target.table, target.field);
				}
			}
			mouseDownPos = null;
			hasDragged = false;
			return;
		}

		isPanning = false;
		mouseDownPos = null;
		hasDragged = false;
	}

	function handleTableHeaderMouseDown(e: MouseEvent, tableId: string) {
		if (e.button !== 0 || e.shiftKey) return;
		e.stopPropagation();
		mouseDownPos = { x: e.clientX, y: e.clientY };
		hasDragged = false;
		const table = getTableById(tableId);
		if (!table) return;

		const svgPos = clientToSvg(e.clientX, e.clientY);
		dragOffset = { x: svgPos.x - table.x, y: svgPos.y - table.y };
		draggingTable = tableId;
	}

	function handleFieldMouseDown(e: MouseEvent, tableId: string, fieldName: string) {
		if (e.button !== 0 || e.shiftKey) return;
		e.stopPropagation();
		mouseDownPos = { x: e.clientX, y: e.clientY };
		hasDragged = false;
		connecting = { table: tableId, field: fieldName };
		connectMousePos = clientToSvg(e.clientX, e.clientY);
	}

	function findFieldAtPosition(
		svgX: number,
		svgY: number
	): { table: string; field: string } | null {
		for (const table of parsed.tables) {
			if (svgX < table.x || svgX > table.x + table.width) continue;
			const relY = svgY - table.y - HEADER_HEIGHT;
			if (relY < 0 || relY > table.fields.length * ROW_HEIGHT) continue;
			const fieldIndex = Math.floor(relY / ROW_HEIGHT);
			if (fieldIndex >= 0 && fieldIndex < table.fields.length) {
				return { table: tableKey(table.schema, table.name), field: table.fields[fieldIndex].name };
			}
		}
		return null;
	}

	function applyMutation(updated: string | null, failureMessage: string): boolean {
		if (!onchange) return false;
		if (updated === null) {
			mutationFailure = { dbml, message: failureMessage };
			return false;
		}
		mutationFailure = null;
		onchange(updated);
		return true;
	}

	function addRef(fromTable: string, fromField: string, toTable: string, toField: string) {
		const from = getTableById(fromTable);
		const to = getTableById(toTable);
		const updated =
			from && to
				? addRefToDbml(
						dbml,
						{ schema: from.schema, table: from.name, field: fromField },
						{ schema: to.schema, table: to.name, field: toField }
					)
				: null;
		applyMutation(updated, text.addRefFailed);
	}

	function getConnectingLinePath(): string | null {
		if (!connecting || !hasDragged) return null;
		const table = getTableById(connecting.table);
		if (!table) return null;

		const fromY = getFieldY(table, connecting.field);
		const fromX = table.x + table.width;
		const toX = connectMousePos.x;
		const toY = connectMousePos.y;
		const cpOffset = Math.max(Math.abs(toX - fromX) * 0.4, 30);

		return `M ${fromX} ${fromY} C ${fromX + cpOffset} ${fromY}, ${toX - cpOffset} ${toY}, ${toX} ${toY}`;
	}

	// --- Selection & deletion ---

	function handleRefMouseDown(e: MouseEvent, ref: DiagramRef) {
		if (e.button !== 0) return;
		e.stopPropagation();
		selection = { type: 'ref', ref };
		containerEl?.focus();
	}

	function removeRef(ref: DiagramRef) {
		if (applyMutation(removeRefFromDbml(dbml, ref), text.deleteFailed)) {
			selection = null;
		}
	}

	function removeTable(tableId: string) {
		const table = getTableById(tableId);
		const updated = table
			? removeTableFromDbml(dbml, { schema: table.schema, table: table.name })
			: null;
		if (applyMutation(updated, text.deleteFailed)) {
			const { [tableId]: _, ...rest } = tablePositions;
			tablePositions = rest;
			selection = null;
		}
	}

	function removeField(tableId: string, fieldName: string) {
		const table = getTableById(tableId);
		const updated = table
			? removeFieldFromDbml(dbml, { schema: table.schema, table: table.name }, fieldName)
			: null;
		if (applyMutation(updated, text.deleteFailed)) {
			selection = null;
		}
	}

	function handleKeyDown(e: KeyboardEvent) {
		// Keys pressed on the zoom controls belong to those buttons, not to table navigation.
		if (e.target instanceof HTMLElement && e.target.closest('button')) return;
		if (containerEl?.contains(document.activeElement) && parsed.tables.length > 0) {
			const navigationKeys = ['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft', 'Home', 'End'];
			if (navigationKeys.includes(e.key)) {
				e.preventDefault();
				const selectedTableId = selection?.type === 'table' ? selection.tableId : null;
				const currentIndex = selectedTableId
					? parsed.tables.findIndex(
							(table) => tableKey(table.schema, table.name) === selectedTableId
						)
					: -1;
				const direction = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1;
				const nextIndex =
					e.key === 'Home'
						? 0
						: e.key === 'End'
							? parsed.tables.length - 1
							: (currentIndex + direction + parsed.tables.length) % parsed.tables.length;
				const nextTable = parsed.tables[nextIndex];
				selection = { type: 'table', tableId: tableKey(nextTable.schema, nextTable.name) };
			}
		}
		const diagramHasFocus = containerEl?.contains(document.activeElement) === true;
		if (diagramHasFocus && selection && (e.key === 'Delete' || e.key === 'Backspace')) {
			e.preventDefault();
			e.stopImmediatePropagation();
			if (selection.type === 'ref') {
				removeRef(selection.ref);
			} else if (selection.type === 'table') {
				removeTable(selection.tableId);
			} else if (selection.type === 'field') {
				removeField(selection.tableId, selection.fieldName);
			}
		}
		if (diagramHasFocus && e.key === 'Escape') {
			selection = null;
			mutationFailure = null;
		}
	}

	function handleFieldMouseEnter(tableId: string, fieldName: string) {
		if (connecting && (tableId !== connecting.table || fieldName !== connecting.field)) {
			hoveredField = { table: tableId, field: fieldName };
		}
		// Show note tooltip
		const table = getTableById(tableId);
		if (!table) return;
		const field = table.fields.find((f) => f.name === fieldName);
		if (field && field.note) {
			const fy = getFieldY(table, fieldName);
			noteTooltip = {
				table: tableId,
				field: fieldName,
				fieldType: field.type,
				note: field.note,
				x: table.x + table.width + 8,
				y: fy
			};
		}
	}

	function handleFieldMouseLeave() {
		hoveredField = null;
		noteTooltip = null;
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
	bind:this={containerEl}
	class="relative h-full w-full overflow-hidden outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
	style={canvasStyle}
	role="application"
	tabindex="0"
	aria-label={text.diagram}
	aria-describedby="diagram-keyboard-help"
	aria-keyshortcuts="ArrowDown ArrowRight ArrowUp ArrowLeft Home End Delete Backspace Escape"
	onwheel={handleWheel}
	onmousedown={handleMouseDown}
	onmousemove={handleMouseMove}
	onmouseleave={() => {
		isPanning = false;
		draggingTable = null;
		connecting = null;
		hasDragged = false;
		mouseDownPos = null;
	}}
>
	<p id="diagram-keyboard-help" class="sr-only">{text.diagramKeyboardHelp}</p>
	<p class="sr-only" aria-live="polite">
		{selection?.type === 'table' ? `${text.selected}: ${selectedLabel}` : ''}
	</p>
	{#if mutationErrorMessage}
		<div
			data-testid="diagram-mutation-error"
			role="alert"
			aria-live="assertive"
			class="absolute top-3 left-3 z-10 max-w-72 rounded-md border border-warning/40 bg-popover px-3 py-2 text-xs text-warning shadow-sm"
		>
			{mutationErrorMessage}
		</div>
	{/if}
	{#if parsed.error && parsed.tables.length > 0}
		<div
			data-testid="diagram-parse-warning"
			role="alert"
			aria-live="assertive"
			class="absolute top-3 right-3 z-10 max-w-72 rounded-md border border-warning/40 bg-popover px-3 py-2 text-xs text-warning shadow-sm"
		>
			<div class="font-semibold">{text.parseError}</div>
			<div class="mt-1 line-clamp-3">{parsed.error}</div>
		</div>
	{/if}
	{#if parsed.error && parsed.tables.length === 0}
		<div
			class="flex h-full items-center justify-center"
			style="color: {colors.emptyText}"
			role="alert"
			aria-live="assertive"
		>
			<div class="text-center">
				<p class="mb-2 text-lg">{text.diagram}</p>
				<p class="text-sm">{parsed.error}</p>
			</div>
		</div>
	{:else if parsed.tables.length === 0}
		<div class="flex h-full items-center justify-center" style="color: {colors.emptyText}">
			<p>{text.emptyDiagram}</p>
		</div>
	{:else}
		<svg
			width="100%"
			height="100%"
			viewBox="{viewBox.x} {viewBox.y} {viewBox.w} {viewBox.h}"
			style="cursor: {draggingTable && hasDragged
				? 'grabbing'
				: connecting && hasDragged
					? 'crosshair'
					: 'default'}"
		>
			<!-- Relationship lines -->
			{#each parsed.refs as ref}
				{@const path = computeRefPath(ref)}
				{@const refId = `${tableLabel(ref.fromSchema, ref.fromTable)}.${ref.fromField}-${tableLabel(ref.toSchema, ref.toTable)}.${ref.toField}`}
				{@const isSelected =
					selection?.type === 'ref' &&
					selection.ref.fromSchema === ref.fromSchema &&
					selection.ref.fromTable === ref.fromTable &&
					selection.ref.fromField === ref.fromField &&
					selection.ref.toSchema === ref.toSchema &&
					selection.ref.toTable === ref.toTable &&
					selection.ref.toField === ref.toField}
				{#if path}
					<!-- Invisible wider hit area for clicking -->
					<!-- svelte-ignore a11y_no_static_element_interactions -->
					<path
						d={path}
						data-testid={`ref-hit-${refId}`}
						fill="none"
						stroke="transparent"
						stroke-width="12"
						style="cursor: pointer"
						onmousedown={(e) => handleRefMouseDown(e, ref)}
					/>
					<!-- Visible line -->
					<path
						d={path}
						data-testid={`ref-line-${refId}`}
						fill="none"
						stroke={isSelected ? colors.selection : colors.refLine}
						stroke-width={isSelected ? 2.5 : 1.5}
						style="pointer-events: none"
					/>
				{/if}
			{/each}

			<!-- Connection drawing preview -->
			{#if connecting && hasDragged}
				{@const connectPath = getConnectingLinePath()}
				{#if connectPath}
					<path
						d={connectPath}
						fill="none"
						stroke="#3b82f6"
						stroke-width="2"
						stroke-dasharray="6 3"
					/>
				{/if}
			{/if}

			<!-- Tables -->
			{#each parsed.tables as table, tableIndex}
				{@const tableId = tableKey(table.schema, table.name)}
				{@const label = tableLabel(table.schema, table.name)}
				{@const isTableSelected = selection?.type === 'table' && selection.tableId === tableId}
				<g>
					<!-- Shadow -->
					<rect
						x={table.x + 2}
						y={table.y + 2}
						width={table.width}
						height={table.height}
						rx="6"
						fill={colors.tableShadow}
					/>

					<!-- Table body -->
					<rect
						x={table.x}
						y={table.y}
						width={table.width}
						height={table.height}
						rx="6"
						fill={colors.tableBg}
						stroke={isTableSelected
							? colors.selection
							: draggingTable === tableId && hasDragged
								? colors.selection
								: colors.tableBorder}
						stroke-width={isTableSelected || (draggingTable === tableId && hasDragged) ? 2 : 1}
					/>

					<!-- Header (draggable / clickable for selection) -->
					<clipPath id="{instanceId}-table-clip-{tableIndex}">
						<rect x={table.x} y={table.y} width={table.width} height={table.height} rx="6" />
					</clipPath>
					<g clip-path="url(#{instanceId}-table-clip-{tableIndex})">
						<!-- svelte-ignore a11y_no_static_element_interactions -->
						<rect
							x={table.x}
							y={table.y}
							width={table.width}
							height={HEADER_HEIGHT}
							fill={colors.tableHeaderBg}
							style="cursor: grab"
							data-testid={`table-header-${label}`}
							onmousedown={(e) => handleTableHeaderMouseDown(e, tableId)}
						/>
						<rect
							x={table.x}
							y={table.y}
							width={table.width}
							height="3"
							fill={table.headerColor}
							style="pointer-events: none"
						/>
					</g>
					<line
						x1={table.x}
						y1={table.y + HEADER_HEIGHT - 0.5}
						x2={table.x + table.width}
						y2={table.y + HEADER_HEIGHT - 0.5}
						stroke={colors.tableBorder}
						style="pointer-events: none"
					/>

					<!-- Table name -->
					<text
						x={table.x + 12}
						y={table.y + HEADER_HEIGHT / 2 + 2}
						fill={colors.tableName}
						font-size="13"
						font-weight="600"
						dominant-baseline="middle"
						style="pointer-events: none"
					>
						{table.name}
					</text>

					<!-- Fields -->
					{#each table.fields as field, i}
						{@const fy = table.y + HEADER_HEIGHT + i * ROW_HEIGHT}
						{@const isHovered =
							hoveredField?.table === tableId && hoveredField?.field === field.name}
						{@const isConnectSource =
							connecting?.table === tableId && connecting?.field === field.name}
						{@const isFieldSelected =
							selection?.type === 'field' &&
							selection.tableId === tableId &&
							selection.fieldName === field.name}

						<!-- Hit area for connection / selection -->
						<!-- svelte-ignore a11y_no_static_element_interactions -->
						<rect
							x={table.x}
							y={fy}
							width={table.width}
							height={ROW_HEIGHT}
							data-testid={`field-row-${label}-${field.name}`}
							fill={isFieldSelected
								? 'rgba(59, 130, 246, 0.18)'
								: isHovered
									? 'rgba(59, 130, 246, 0.1)'
									: isConnectSource
										? 'rgba(59, 130, 246, 0.05)'
										: 'transparent'}
							style="cursor: {connecting && hasDragged ? 'crosshair' : 'pointer'}"
							onmousedown={(e) => handleFieldMouseDown(e, tableId, field.name)}
							onmouseenter={() => handleFieldMouseEnter(tableId, field.name)}
							onmouseleave={handleFieldMouseLeave}
						/>

						<!-- Selected field border indicator -->
						{#if isFieldSelected}
							<rect
								x={table.x + 1}
								y={fy + 1}
								width={table.width - 2}
								height={ROW_HEIGHT - 2}
								rx="2"
								fill="none"
								stroke="#3b82f6"
								stroke-width="1.5"
								style="pointer-events: none"
							/>
						{/if}

						<!-- Row separator -->
						{#if i > 0 && !isFieldSelected}
							<line
								x1={table.x}
								y1={fy}
								x2={table.x + table.width}
								y2={fy}
								stroke={colors.rowSeparator}
								stroke-width="1"
								style="pointer-events: none"
							/>
						{/if}

						<!-- Connection dot indicator (left) -->
						<circle
							cx={table.x}
							cy={fy + ROW_HEIGHT / 2}
							r="4"
							fill={isFieldSelected
								? colors.selection
								: isHovered
									? colors.selection
									: isConnectSource
										? colors.selection
										: colors.dot}
							stroke={colors.dotStroke}
							stroke-width="1.5"
							style="pointer-events: none"
						/>

						<!-- Connection dot indicator (right) -->
						<circle
							cx={table.x + table.width}
							cy={fy + ROW_HEIGHT / 2}
							r="4"
							fill={isFieldSelected
								? colors.selection
								: isHovered
									? colors.selection
									: isConnectSource
										? colors.selection
										: colors.dot}
							stroke={colors.dotStroke}
							stroke-width="1.5"
							style="pointer-events: none"
						/>

						<!-- PK indicator -->
						{#if field.pk}
							<text
								x={table.x + 8}
								y={fy + ROW_HEIGHT / 2 + 1}
								fill="#f59e0b"
								font-size="10"
								font-weight="bold"
								dominant-baseline="middle"
								style="pointer-events: none"
							>
								PK
							</text>
							<text
								x={table.x + 30}
								y={fy + ROW_HEIGHT / 2 + 1}
								fill={colors.pkFieldName}
								font-size="12"
								font-weight="600"
								dominant-baseline="middle"
								style="pointer-events: none"
							>
								{field.name}
							</text>
						{:else}
							<text
								x={table.x + 10}
								y={fy + ROW_HEIGHT / 2 + 1}
								fill={colors.fieldName}
								font-size="12"
								dominant-baseline="middle"
								style="pointer-events: none"
							>
								{field.name}
							</text>
						{/if}

						<!-- Type -->
						<text
							x={table.x + table.width - 10}
							y={fy + ROW_HEIGHT / 2 + 1}
							fill={colors.fieldType}
							font-size="11"
							text-anchor="end"
							dominant-baseline="middle"
							style="pointer-events: none"
						>
							{field.type}
						</text>

						<!-- Note indicator dot for fields with notes -->
						{#if field.note}
							<circle
								cx={table.x + table.width - 6}
								cy={fy + 6}
								r="3"
								fill="#fbbf24"
								style="pointer-events: none"
							/>
						{/if}
					{/each}
				</g>

				<!-- Table note as sticky note -->
				{#if table.note}
					{@const noteX = table.x}
					{@const noteY = table.y + table.height + 8}
					{@const noteWidth = table.width}
					{@const noteLines =
						table.note.length > 30
							? [
									table.note.slice(0, 30),
									table.note.slice(30, 60) + (table.note.length > 60 ? '\u2026' : '')
								]
							: [table.note]}
					{@const noteHeight = 28 + noteLines.length * 16}
					<g style="pointer-events: none">
						<!-- Sticky note shadow -->
						<rect
							x={noteX + 2}
							y={noteY + 2}
							width={noteWidth}
							height={noteHeight}
							rx="3"
							fill={colors.noteShadow}
						/>
						<!-- Sticky note body -->
						<rect
							x={noteX}
							y={noteY}
							width={noteWidth}
							height={noteHeight}
							rx="3"
							fill={colors.noteBg}
							stroke={colors.noteBorder}
							stroke-width="1"
						/>
						<!-- Sticky note top accent -->
						<rect
							x={noteX}
							y={noteY}
							width={noteWidth}
							height="4"
							rx="3"
							fill={colors.noteAccent}
						/>
						<!-- Note label -->
						<text
							x={noteX + 8}
							y={noteY + 18}
							fill={colors.noteLabel}
							font-size="11"
							dominant-baseline="middle"
							font-weight="bold"
						>
							Note
						</text>
						<!-- Note text lines -->
						{#each noteLines as line, li}
							<text
								x={noteX + 8}
								y={noteY + 18 + (li + 1) * 16}
								fill={colors.noteText}
								font-size="11"
								dominant-baseline="middle"
							>
								{line}
							</text>
						{/each}
					</g>
				{/if}
			{/each}

			<!-- Field note tooltip on hover -->
			{#if noteTooltip}
				{@const noteLines = splitTooltipNote(noteTooltip.note)}
				{@const ttWidth = TOOLTIP_WIDTH}
				{@const ttHeight = 30 + noteLines.length * 16}
				{@const ttTop = noteTooltip.y - ttHeight / 2}
				<g data-testid="note-tooltip" style="pointer-events: none">
					<!-- Tooltip shadow -->
					<rect
						x={noteTooltip.x + 1}
						y={ttTop + 1}
						width={ttWidth}
						height={ttHeight}
						rx="4"
						fill={TOOLTIP_COLORS.shadow}
					/>
					<!-- Tooltip body -->
					<rect
						x={noteTooltip.x}
						y={ttTop}
						width={ttWidth}
						height={ttHeight}
						rx="4"
						fill={TOOLTIP_COLORS.body}
						stroke={TOOLTIP_COLORS.border}
						stroke-width="1"
					/>
					<line
						x1={noteTooltip.x + 10}
						y1={ttTop + 24}
						x2={noteTooltip.x + ttWidth - 10}
						y2={ttTop + 24}
						stroke={TOOLTIP_COLORS.divider}
						stroke-width="1"
					/>
					<!-- Tooltip arrow -->
					<polygon
						points="{noteTooltip.x - 4},{noteTooltip.y} {noteTooltip.x},{noteTooltip.y -
							4} {noteTooltip.x},{noteTooltip.y + 4}"
						fill={TOOLTIP_COLORS.body}
					/>
					<text
						data-testid="note-tooltip-field"
						x={noteTooltip.x + 10}
						y={ttTop + 15}
						fill="white"
						font-size="12"
						font-weight="600"
						dominant-baseline="middle"
					>
						{truncateText(noteTooltip.field, 20)}
					</text>
					<text
						data-testid="note-tooltip-type"
						x={noteTooltip.x + ttWidth - 10}
						y={ttTop + 15}
						fill={TOOLTIP_COLORS.type}
						font-size="12"
						font-weight="600"
						text-anchor="end"
						dominant-baseline="middle"
					>
						{truncateText(noteTooltip.fieldType, 16)}
					</text>
					{#each noteLines as line, index}
						<text
							data-testid={`note-tooltip-note-${index}`}
							x={noteTooltip.x + 10}
							y={ttTop + 37 + index * 16}
							fill={TOOLTIP_COLORS.note}
							font-size="11"
							dominant-baseline="middle"
						>
							{line}
						</text>
					{/each}
				</g>
			{/if}
		</svg>
	{/if}
	{#if parsed.tables.length > 0}
		<!-- Pointer events are stopped here so the canvas does not start panning under the controls. -->
		<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
		<div
			class="absolute right-3 bottom-3 z-10 flex items-center gap-0.5 rounded-lg border border-border bg-popover p-0.5 text-popover-foreground shadow-sm"
			role="group"
			aria-label={text.zoomControls}
			onmousedown={(e) => e.stopPropagation()}
			onwheel={(e) => e.stopPropagation()}
		>
			<button
				type="button"
				class="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
				onclick={() => zoomFromControls(1.25)}
				aria-label={text.zoomOut}
				title={text.zoomOut}
			>
				<Minus class="size-4" />
			</button>
			<span class="w-11 text-center font-mono text-xs text-muted-foreground tabular-nums"
				>{zoomLevel}%</span
			>
			<button
				type="button"
				class="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
				onclick={() => zoomFromControls(0.8)}
				aria-label={text.zoomIn}
				title={text.zoomIn}
			>
				<Plus class="size-4" />
			</button>
			<span class="mx-0.5 h-4 w-px bg-border" aria-hidden="true"></span>
			<button
				type="button"
				class="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
				onclick={resetView}
				aria-label={text.resetZoom}
				title={text.resetZoom}
			>
				<Maximize class="size-4" />
			</button>
		</div>
	{/if}
</div>
