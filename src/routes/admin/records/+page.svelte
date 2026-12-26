<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { enhance } from '$app/forms';
	import { afterNavigate, goto, invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import SourcePicker from '$lib/components/SourcePicker.svelte';
	import SourceFields from '$lib/components/SourceFields.svelte';
	import EntityPicker from '$lib/components/EntityPicker.svelte';
	import { NEW_SOURCE } from '$lib/sources';
	import QueryBuilder from '$lib/components/query/QueryBuilder.svelte';
	import Breadcrumbs from '$lib/components/query/Breadcrumbs.svelte';
	import { buildChoices, buildFields, newCond, opsFor, serializeQuery, type Cond, type Group, type QField } from '$lib/query';
	import { mediaSrc } from '$lib/media';
	import MediaThumb from '$lib/components/MediaThumb.svelte';
	import { toFuzzyInput } from '$lib/time';
	import { CONFIDENCES, type Vocabulary } from '$lib/types';
	import {
		CONFLICTS,
		MODES,
		PER_PAGE,
		PRESET_VIEWS,
		SORTS,
		columnNumber,
		numberSort,
		numberSorts,
		allColumns,
		cellConds,
		GROUPABLE,
		columnField,
		dropLegacy,
		LEGACY_KEYS,
		readGrid,
		type Column,
		type ConflictRule,
		type GridRow,
		type WriteItem,
		type WriteSummary
	} from '$lib/records';
	import CellEditor, { type EditorSubmit } from './CellEditor.svelte';
	import Preview from './Preview.svelte';
	import WorkThrough from './WorkThrough.svelte';
	import RecordsNav from './RecordsNav.svelte';

	let { data, form } = $props();

	const vocab = $derived(page.data.vocab as Vocabulary);
	const grid = $derived(readGrid(new URLSearchParams(page.url.search)));
	const columns = $derived(allColumns(vocab));
	const shown = $derived(grid.cols.map((id) => columns.find((c) => c.id === id)).filter(Boolean) as Column[]);
	const rows = $derived(data.grid.rows as GridRow[]);
	const ctx = $derived(data.context);
	const year = $derived(data.at.slice(0, 4));
	const editing = $derived(!!data.current);
	const pages = $derived(Math.max(1, Math.ceil(data.grid.listed / grid.per)));

	// ------------------------------------------------------------ the URL (filters, columns, sort, page)
	function nav(change: (u: URLSearchParams) => void, keepPage = false) {
		const u = new URLSearchParams(page.url.search);
		change(u);
		if (!keepPage) u.delete('page');
		goto(`?${u}`, { keepFocus: true, noScroll: true, invalidateAll: true });
	}
	const setParam = (k: string, v: string | null) => nav((u) => (v ? u.set(k, v) : u.delete(k)));
	function setCols(ids: string[]) {
		nav((u) => u.set('cols', ids.join(',')), true);
	}
	function toggleCol(id: string) {
		setCols(grid.cols.includes(id) ? grid.cols.filter((c) => c !== id) : [...grid.cols, id]);
	}

	// ------------------------------------------------------------ the query
	const fields = $derived(buildFields(vocab));
	const choices = $derived(buildChoices(vocab, { tags: data.tags, banners: data.banners, sources: data.sources.map((x) => ({ id: x.id, title: x.title })) }));
	let draft = $state<Group>(untrack(() => structuredClone(data.tree)));
	let names = $state<Record<string, string>>(untrack(() => ({ ...data.pageNames })));
	let filterOpen = $state(untrack(() => !!data.queryError));
	$effect(() => {
		const t = data.tree;
		const n = data.pageNames;
		untrack(() => {
			draft = structuredClone(t);
			Object.assign(names, n);
		});
	});
	/** run a query: it goes in the URL as text (?where=…), replacing the old filter parameters */
	function applyQuery(tree: Group | null) {
		const text = tree ? serializeQuery(tree, fields) : '';
		nav((u) => {
			dropLegacy(u);
			if (text) u.set('where', text);
			else u.delete('where');
		});
	}
	/** a row for a field, from the "Filter on…" and "Missing…" menus */
	function addRow(f: QField, empty = false) {
		const c = newCond(f);
		if (empty) {
			c.op = 'empty';
			delete c.value;
			if (f.history) c.when = { ever: true };
		}
		if (draft.join === 'or' && draft.items.length > 1) draft = { t: 'g', join: 'and', items: [draft, c] };
		else draft.items.push(c);
		filterOpen = true;
	}
	const canBeEmpty = $derived(fields.filter((f) => opsFor(f).some((o) => o.id === 'empty') && f.type !== 'number'));
	const fieldGroups = (list: QField[]) => {
		const m = new Map<string, QField[]>();
		for (const f of list) (m.get(f.group) ?? m.set(f.group, []).get(f.group)!).push(f);
		return [...m.entries()];
	};
	// old links (?kind=…&has_tags=unset) are shown as the query they mean
	$effect(() => {
		const u = new URLSearchParams(page.url.search);
		if (u.get('where') || !data.tree.items.length || ![...u.keys()].some((k) => LEGACY_KEYS.includes(k) || k.startsWith('has_') || /^fact\d/.test(k))) return;
		const text = serializeQuery(data.tree, fields);
		untrack(() => {
			dropLegacy(u);
			u.set('where', text);
			goto(`?${u}`, { replaceState: true, keepFocus: true, noScroll: true });
		});
	});
	// ------------------------------------------------------------ list menus (as in ServiceNow)
	type MenuItem = { label: string; run: () => void | Promise<void>; hint?: string } | 'sep';
	let menu = $state<{ x: number; y: number; title: string; items: MenuItem[] } | null>(null);
	let menuEl = $state<HTMLDivElement | null>(null);
	const tagSlug = (id: string) => data.tags.find((t) => t.id === id)?.slug;
	/** add a condition to what's asked (ANDed) and run it */
	function addAndRun(c: Cond) {
		const base = structuredClone($state.snapshot(data.tree)) as Group;
		const tree: Group = base.join === 'and' && !base.not ? { ...base, items: [...base.items, c] } : { t: 'g', join: 'and', items: base.items.length ? [base, c] : [c] };
		applyQuery(tree);
	}
	/** links are asked by page slug: look them up for the ids a cell has */
	async function withSlugs(c: Cond, ids?: string[]): Promise<Cond> {
		if (!ids?.length) return c;
		const found = (await api({ op: 'slugs', ids })) as { id: string; slug: string; name: string }[];
		for (const f of found) names[f.slug] = f.name;
		return { ...c, value: ids.map((id) => found.find((f) => f.id === id)?.slug).filter(Boolean) as string[] };
	}
	const plain = (r: GridRow, c: Column) => (c.type === 'fact' ? (r.cells[c.id] ?? []).map((f) => f.label).join(', ') || (c.id === 'name' ? r.name_then : '') : cellText(r, c));
	function openMenu(x: number, y: number, title: string, items: MenuItem[]) {
		menu = { x: Math.min(x, window.innerWidth - 240), y: Math.min(y, window.innerHeight - 40 - items.length * 30), title, items };
		tick().then(() => menuEl?.querySelector('button')?.focus());
	}
	function cellMenu(i: number, j: number, x: number, y: number) {
		const r = rows[i];
		const col = shown[j];
		if (!r || !col) return;
		focus = { r: i, c: j };
		const cc = cellConds(r, col, tagSlug);
		const items: MenuItem[] = [];
		const shownVal = plain(r, col);
		if (cc) {
			items.push({ label: 'Show matching', hint: shownVal ? `${col.label}: ${shownVal}` : `no ${col.label.toLowerCase()}`, run: async () => addAndRun(await withSlugs(cc.match, cc.slugs)) });
			items.push({ label: 'Filter out', run: async () => addAndRun(await withSlugs(cc.out, cc.slugs)) });
			if (cc.before) items.push({ label: `Show before ${cc.before.value}`, run: () => addAndRun(cc.before!) });
			if (cc.over) items.push({ label: `Show over ${Number(cc.over.value).toLocaleString()}`, run: () => addAndRun(cc.over!) });
			if (cc.under) items.push({ label: `Show under ${Number(cc.under.value).toLocaleString()}`, run: () => addAndRun(cc.under!) });
			if (cc.after) items.push({ label: `Show after ${cc.after.value}`, run: () => addAndRun(cc.after!) });
		}
		if (editable(col)) items.push('sep', { label: 'Edit', run: () => openEditor(i, j) });
		if (GROUPABLE(col.id)) items.push('sep', { label: `Group by ${col.label}`, run: () => setParam('group', col.id) });
		items.push({ label: 'Copy value', run: () => navigator.clipboard?.writeText(shownVal) });
		openMenu(x, y, `${r.name} · ${col.label}`, items);
	}
	const SORT_OF: Record<string, string> = { name: 'name', address: 'address', lifespan: 'start' };
	// by a number: any fact, the footprint… (which one, and which way)
	const byNumber = $derived(numberSort(grid.sort));
	const numbers = $derived.by(() => {
		const list = numberSorts(vocab);
		if (!byNumber || list.some((n) => n.id === byNumber.id)) return list;
		// the numbers written in a text fact, from its column's menu
		const col = columns.find((c) => columnNumber(c.id) === byNumber.id);
		return [...list, { id: byNumber.id, label: `${col?.label ?? byNumber.id} (the number in it)` }];
	});
	/** said beside the page's name when no column shows it */
	const sortedBy = $derived(byNumber && !shown.some((c) => columnNumber(c.id) === byNumber.id) ? numbers.find((n) => n.id === byNumber.id)?.label : null);
	/** a column that can be sorted by number: a text one, only if there's a number in it here */
	const numberOf = (col: Column) => {
		const id = columnNumber(col.id);
		return id && (col.type === 'info' || col.input === 'number' || rows.some((r) => (r.cells[col.id] ?? []).some((f) => /\d/.test(f.label)))) ? id : null;
	};
	function colMenu(col: Column | null, x: number, y: number) {
		const items: MenuItem[] = [];
		if (!col) {
			items.push({ label: 'Sort by name', run: () => setParam('sort', 'name') }, { label: 'Sort by last edited', run: () => setParam('sort', 'updated') }, 'sep');
			items.push({ label: 'Group by kind', run: () => setParam('group', 'kind') }, { label: 'Group by article status', run: () => setParam('group', 'article_status') });
			if (vocab.districtTypes?.length) items.push({ label: 'Group by district type', run: () => setParam('group', 'district_type') });
			if (grid.group) items.push({ label: 'Ungroup', run: () => setParam('group', null) });
			return openMenu(x, y, 'Page', items);
		}
		if (SORT_OF[col.id]) items.push({ label: `Sort by ${col.label.toLowerCase()}`, run: () => setParam('sort', SORT_OF[col.id]) });
		const n = numberOf(col);
		if (n) items.push({ label: 'Sort: highest first', run: () => setParam('sort', `${n}:desc`) }, { label: 'Sort: lowest first', run: () => setParam('sort', `${n}:asc`) });
		if (GROUPABLE(col.id)) items.push(grid.group === col.id ? { label: 'Ungroup', run: () => setParam('group', null) } : { label: `Group by ${col.label.toLowerCase()}`, run: () => setParam('group', col.id) });
		const fid = columnField(col.id);
		const f = fid ? fields.find((x) => x.id === fid) : null;
		if (f) items.push({ label: `Filter on ${col.label.toLowerCase()}…`, run: () => addRow(f) }, { label: `Missing ${col.label.toLowerCase()}`, run: () => addAndRun({ t: 'c', field: f.id, op: f.type === 'number' ? 'empty' : 'empty' }) });
		items.push('sep', { label: 'Hide column', run: () => toggleCol(col.id) });
		openMenu(x, y, col.label, items);
	}
	function menuKey(e: KeyboardEvent) {
		if (!menu) return;
		const btns = [...(menuEl?.querySelectorAll('button') ?? [])] as HTMLButtonElement[];
		const i = btns.indexOf(document.activeElement as HTMLButtonElement);
		if (e.key === 'Escape') {
			e.preventDefault();
			menu = null;
			gridEl?.focus();
		} else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();
			btns[(i + (e.key === 'ArrowDown' ? 1 : btns.length - 1)) % btns.length]?.focus();
		}
	}
	// ------------------------------------------------------------ grouped list
	const groupKey = (r: GridRow) => (grid.group ? ((data.grid.keys as Record<string, string> | null)?.[r.id] ?? null) : undefined);
	const groupCount = (k: string | null) => (data.grid.groups ?? []).find((g: { key: string | null; count: number }) => g.key === k)?.count ?? 0;
	let collapsed = $state<Set<string>>(new Set());
	const ck = (k: string | null | undefined) => k ?? '\u0000none';
	function toggleGroup(k: string | null) {
		const n = new Set(collapsed);
		n.has(ck(k)) ? n.delete(ck(k)) : n.add(ck(k));
		collapsed = n;
	}
	const groupLabel = $derived(grid.group === 'kind' ? 'kind' : grid.group === 'article_status' ? 'article status' : grid.group === 'district_type' ? 'district type' : (columns.find((c) => c.id === grid.group)?.label ?? grid.group).toLowerCase());
	const bannerLabel = (id: string) => (id === 'custom' ? "page's own" : (data.banners.find((b) => b.id === id)?.label ?? id));
	// what isn't part of the query: picked pages, "inside", the search box
	const extras = $derived.by(() => {
		const out: { label: string; drop: (u: URLSearchParams) => void }[] = [];
		if (grid.picked) out.push({ label: `${grid.ids.length} picked page${grid.ids.length === 1 ? '' : 's'}`, drop: (u) => u.delete('ids') });
		if (grid.inside) out.push({ label: 'Inside a building', drop: (u) => u.delete('inside') });
		if (grid.search.q) out.push({ label: `Search: “${grid.search.q}”`, drop: (u) => u.delete('q') });
		if (grid.group) out.push({ label: `Grouped by ${groupLabel}`, drop: (u) => u.delete('group') });
		return out;
	});
	let viewsOpen = $state(false);
	/**
	 * A saved (or ready-made) filter's link, applied to what's open now: the pages picked (from the
	 * workbench, say) or "inside a building" stay, so the filter narrows that subset instead of
	 * showing the whole site; the year stays too, unless the filter sets its own.
	 */
	function onSubset(href: string): string {
		const [path, query = ''] = href.split('?');
		if (path !== '/admin/records') return href;
		const u = new URLSearchParams(query);
		const now = page.url.searchParams;
		for (const k of ['ids', 'inside']) if (now.has(k)) u.set(k, now.get(k)!);
		if (now.get('y') && !u.get('y')) u.set('y', now.get('y')!);
		u.delete('page');
		return `${path}?${u}`;
	}
	const subsetNote = $derived(grid.picked ? `${grid.ids.length} picked page${grid.ids.length === 1 ? '' : 's'}` : grid.inside ? 'the pages inside this building' : null);
	/** what a saved filter keeps: the conditions, columns, sort and grouping, not which pages were picked */
	const savedQuery = $derived.by(() => {
		const u = new URLSearchParams(page.url.search);
		for (const k of ['ids', 'inside', 'page']) u.delete(k);
		const q = u.toString();
		return q ? `?${q}` : '';
	});
	/** a drop-down menu opens to whichever side of its button has room */
	function alignMenu(d: HTMLDetailsElement) {
		if (!d.open) return;
		const m = d.querySelector('.col-menu') as HTMLElement | null;
		if (!m) return;
		m.style.left = '';
		m.style.right = '';
		const r = m.getBoundingClientRect();
		if (r.left < 8) {
			m.style.right = 'auto';
			m.style.left = '0';
		}
	}
	afterNavigate(() => (viewsOpen = false));
	let qText = $state(untrack(() => grid.search.q));
	$effect(() => {
		const q = grid.search.q;
		untrack(() => (qText = q));
	});
	const searchLink = $derived.by(() => {
		const u = new URLSearchParams(page.url.search);
		['cols', 'per', 'page', 'ids', 'inside', 'y'].forEach((k) => u.delete(k));
		if (!['relevance', 'name', 'start', 'end', 'updated'].includes(u.get('sort') ?? '')) u.delete('sort');
		return `/search/advanced?${u}`;
	});

	// ------------------------------------------------------------ selection
	let sel = $state<Set<string>>(new Set());
	let lastClicked = $state<number | null>(null);
	const allOnPage = $derived(rows.length > 0 && rows.every((r) => sel.has(r.id)));
	function toggleRow(i: number, e: MouseEvent | KeyboardEvent) {
		const next = new Set(sel);
		const on = !sel.has(rows[i].id);
		if (e.shiftKey && lastClicked !== null) {
			const [a, b] = [Math.min(lastClicked, i), Math.max(lastClicked, i)];
			for (let k = a; k <= b; k++) on ? next.add(rows[k].id) : next.delete(rows[k].id);
		} else on ? next.add(rows[i].id) : next.delete(rows[i].id);
		sel = next;
		lastClicked = i;
	}
	function togglePage() {
		const next = new Set(sel);
		if (allOnPage) rows.forEach((r) => next.delete(r.id));
		else rows.forEach((r) => next.add(r.id));
		sel = next;
	}
	let selectingAll = $state(false);
	async function selectAllMatching() {
		selectingAll = true;
		try {
			const r = (await api({ op: 'ids', search: page.url.search, at: data.at })) as { ids: string[] };
			sel = new Set(r.ids);
		} catch (e) {
			say((e as Error).message, 'error');
		} finally {
			selectingAll = false;
		}
	}
	/** The rows an action works on: the selection on this page, else the whole page. */
	const targetRows = () => (sel.size ? rows.filter((r) => sel.has(r.id)) : rows);

	// ------------------------------------------------------------ talking to the server
	async function api(body: unknown) {
		const r = await fetch('/admin/records/api', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
		const j = await r.json().catch(() => ({ message: r.statusText }));
		if (!r.ok) throw new Error(j.message ?? 'Something went wrong');
		return j;
	}

	type Toast = { text: string; kind: 'ok' | 'error' | 'info'; detail?: string[]; retry?: WriteItem[] };
	let toast = $state<Toast | null>(null);
	let toastTimer: ReturnType<typeof setTimeout> | undefined;
	function say(text: string, kind: Toast['kind'] = 'ok', extra: Partial<Toast> = {}) {
		toast = { text, kind, ...extra };
		clearTimeout(toastTimer);
		if (kind === 'ok' && !extra.retry) toastTimer = setTimeout(() => (toast = null), 6000);
	}

	/** What this session did, newest last: each can be taken back (Ctrl+Z). */
	let undoStack = $state<{ after: number; label: string }[]>([]);
	let undoing = $state(false);
	async function undoLast() {
		const last = undoStack.at(-1);
		if (!last || undoing) return;
		undoing = true;
		try {
			const r = (await api({ op: 'undoLast', after: last.after })) as { undone: boolean; conflicts: { name: string | null }[] };
			if (!r.undone) say(`Can't undo “${last.label}”: ${r.conflicts.map((c) => c.name ?? 'a page').slice(0, 3).join(', ')} changed since.`, 'error');
			else {
				undoStack = undoStack.slice(0, -1);
				say(`Undid: ${last.label}`, 'info');
				await invalidateAll();
			}
		} catch (e) {
			say((e as Error).message, 'error');
		} finally {
			undoing = false;
		}
	}

	type Check = (c: ConflictRule, preview: boolean) => Promise<WriteSummary & { steps?: string[] }>;
	let preview = $state<{ title: string; notes: string[]; summary: WriteSummary; conflict: ConflictRule; check: Check } | null>(null);
	const writeCheck =
		(items: WriteItem[]): Check =>
		(c, pv) =>
			api({ op: 'write', items: items.map((it) => ({ ...it, conflict: c })), preview: pv }) as Promise<WriteSummary>;
	async function openPreview(title: string, check: Check, conflict: ConflictRule = ctx.conflict) {
		try {
			const summary = await check(conflict, true);
			preview = { title, notes: summary.steps ?? [], summary, conflict, check };
		} catch (e) {
			say((e as Error).message, 'error');
		}
	}
	let applying = $state(false);

	const describe = (s: WriteSummary) =>
		[s.changed && `${s.changed} changed`, s.cited && `${s.cited} cited`, s.already && `${s.already} already so`, s.skipped && `${s.skipped} skipped`, s.conflict && `${s.conflict} in conflict`]
			.filter(Boolean)
			.join(', ') || 'Nothing to do';

	/** One item applies straight away; more are previewed first. */
	async function run(items: WriteItem[], title: string, conflict: ConflictRule = ctx.conflict) {
		if (!editing) return say('Set the year and the source you’re working from first (the bar at the top).', 'error');
		if (!items.length) return say('Nothing to change.', 'info');
		const withRule = items.map((it) => ({ ...it, conflict: it.conflict ?? conflict }));
		try {
			if (items.length === 1) {
				const s = (await api({ op: 'write', items: withRule })) as WriteSummary;
				const r = s.items[0];
				if (r.outcome === 'conflict') say(`${r.name}: ${r.reason}`, 'error', { retry: withRule });
				else if (r.outcome === 'skipped') say(`${r.name ?? 'Skipped'}: ${r.reason}`, 'error');
				else if (r.outcome === 'already') say(`${r.name}: already so${r.when ? ` in ${r.when}` : ''}.`, 'info');
				else {
					say(`${r.name}: ${r.steps?.join('; ')}`, 'ok');
					if (s.after !== null) undoStack = [...undoStack, { after: s.after, label: title }];
				}
				await invalidateAll();
				return;
			}
			await openPreview(title, writeCheck(items), conflict);
		} catch (e) {
			say((e as Error).message, 'error');
		}
	}
	async function recheck(c: ConflictRule) {
		if (!preview) return;
		const p = preview;
		try {
			const summary = await p.check(c, true);
			preview = { ...p, notes: summary.steps ?? [], summary, conflict: c };
		} catch (e) {
			say((e as Error).message, 'error');
		}
	}
	async function applyPreview() {
		if (!preview) return;
		applying = true;
		const p = preview;
		try {
			const s = await p.check(p.conflict, false);
			if (s.after !== null && s.changed + s.cited) undoStack = [...undoStack, { after: s.after, label: p.title }];
			say(`${p.title}: ${describe(s)}.`, s.skipped || s.conflict ? 'info' : 'ok');
			preview = null;
			await invalidateAll();
		} catch (e) {
			say((e as Error).message, 'error');
		} finally {
			applying = false;
		}
	}
	async function retryWith(c: ConflictRule) {
		const items = toast?.retry;
		if (!items) return;
		toast = null;
		await run(
			items.map((it) => ({ ...it, conflict: c })),
			'Edit',
			c
		);
	}

	async function patchPages(ids: string[], patch: Record<string, unknown>, label: string) {
		if (!editing) return say('Open a change set first (the bar at the top).', 'error');
		try {
			const r = (await api({ op: 'pages', ids, patch })) as { changed: number; after: number };
			undoStack = [...undoStack, { after: r.after, label }];
			say(`${label}: ${r.changed} page${r.changed === 1 ? '' : 's'}.`);
			await invalidateAll();
		} catch (e) {
			say((e as Error).message, 'error');
		}
	}

	// ------------------------------------------------------------ cells: focus, editing, paste
	let focus = $state<{ r: number; c: number } | null>(null);
	let edit = $state<{ r: number; c: number; initial: string } | null>(null);
	let gridEl: HTMLDivElement;
	let editorPos = $state({ top: 0, left: 0 });

	const editable = (c: Column) => c.type !== 'info';
	async function openEditor(r: number, c: number, initial = '') {
		const col = shown[c];
		if (!col || !editable(col)) return;
		if (!editing && col.type === 'fact' && ctx.mode !== 'correct') return say('Set the year and the source you’re working from first (the bar at the top).', 'error');
		focus = { r, c };
		edit = { r, c, initial };
		await tick();
		const cell = gridEl?.querySelector<HTMLElement>(`[data-cell="${r}:${c}"]`);
		if (cell) {
			const wrap = gridEl.getBoundingClientRect();
			const b = cell.getBoundingClientRect();
			editorPos = { top: b.bottom - wrap.top + gridEl.scrollTop + 2, left: Math.max(0, Math.min(b.left - wrap.left + gridEl.scrollLeft, gridEl.scrollWidth - 340)) };
		}
	}
	function closeEditor() {
		edit = null;
		gridEl?.focus({ preventScroll: true });
	}
	const editorTargets = (r: number) => (sel.has(rows[r].id) && sel.size > 1 ? [...sel] : [rows[r].id]);

	async function submitEditor(s: EditorSubmit) {
		if (!edit) return;
		const col = shown[edit.c];
		const ids = editorTargets(edit.r);
		const one = ids.length === 1 ? rows[edit.r].name_then : `${ids.length} pages`;
		closeEditor();
		if (s.kind === 'page') return patchPages(ids, s.patch, `${col.label} for ${one}`);
		const items: WriteItem[] = ids.map((entity) => ({
			entity,
			field: col.id,
			op: s.op,
			value: s.value,
			mode: s.mode,
			...(s.mode === 'only' ? { to: s.to, to_p: s.to_p } : {})
		}));
		await run(items, `${col.label} for ${one}`);
	}

	function moveFocus(dr: number, dc: number) {
		const f = focus ?? { r: 0, c: 0 };
		const r = Math.max(0, Math.min(rows.length - 1, f.r + dr));
		const c = Math.max(0, Math.min(shown.length - 1, f.c + dc));
		focus = { r, c };
		tick().then(() => gridEl?.querySelector<HTMLElement>(`[data-cell="${r}:${c}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
	}

	function gridKey(e: KeyboardEvent) {
		if (edit || (e.target as HTMLElement).closest('input, select, textarea, .editor')) return;
		const k = e.key;
		if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'z') {
			e.preventDefault();
			undoLast();
			return;
		}
		if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'a') {
			e.preventDefault();
			togglePage();
			return;
		}
		if (!rows.length) return;
		const moves: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
		if (moves[k]) {
			e.preventDefault();
			moveFocus(...moves[k]);
		} else if (k === 'Tab' && focus) {
			e.preventDefault();
			moveFocus(0, e.shiftKey ? -1 : 1);
		} else if ((k === 'ContextMenu' || (k === 'F10' && e.shiftKey)) && focus) {
			e.preventDefault();
			const td = gridEl?.querySelector(`[data-cell="${focus.r}:${focus.c}"]`) as HTMLElement | null;
			const b = td?.getBoundingClientRect();
			cellMenu(focus.r, focus.c, b ? b.left + 8 : 100, b ? b.bottom : 100);
		} else if ((k === 'Enter' || k === 'F2') && focus) {
			e.preventDefault();
			openEditor(focus.r, focus.c);
		} else if (k === ' ' && focus) {
			e.preventDefault();
			toggleRow(focus.r, e);
		} else if (k === 'Escape') {
			if (sel.size) sel = new Set();
			else focus = null;
		} else if (focus && k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && ['text', 'number', 'address'].includes(shown[focus.c]?.input)) {
			e.preventDefault();
			openEditor(focus.r, focus.c, k);
		}
	}

	/** Paste a column from a spreadsheet: one value per row, from the focused cell down. */
	function gridPaste(e: ClipboardEvent) {
		if (edit || !focus || (e.target as HTMLElement).closest('input, select, textarea')) return;
		const text = e.clipboardData?.getData('text/plain') ?? '';
		const lines = text.replace(/\r/g, '').split('\n');
		while (lines.length && !lines.at(-1)?.trim()) lines.pop();
		if (!lines.length) return;
		e.preventDefault();
		const col = shown[focus.c];
		if (!col || col.type !== 'fact') return say('Paste into a column of facts (a name, condition, address, tag or fact).', 'error');
		const items: WriteItem[] = [];
		const bad: string[] = [];
		lines.forEach((raw, i) => {
			const row = rows[focus!.r + i];
			const v = raw.split('\t')[0].trim();
			if (!row || !v) return;
			let value: unknown = v;
			if (col.input === 'status') {
				value = vocab.statuses.find((s) => s.id === v || s.label.toLowerCase() === v.toLowerCase())?.id;
				if (!value) bad.push(v);
			} else if (col.input === 'tag') {
				value = data.tags.find((t) => t.label.toLowerCase() === v.toLowerCase() || t.path.toLowerCase() === v.toLowerCase())?.id;
				if (!value) bad.push(v);
			} else if (col.input === 'address') {
				const cur = (row.cells.address?.[0]?.v ?? {}) as { street_id?: string };
				value = /^\d+[a-z]?$/i.test(v) && cur.street_id ? { street_id: cur.street_id, house_number: v } : { text: v };
			} else if (col.input === 'entity') {
				bad.push(v);
				value = undefined;
			}
			if (value !== undefined) items.push({ entity: row.id, field: col.id, op: col.multi ? 'add' : 'set', value });
		});
		if (bad.length) say(`Not recognised: ${bad.slice(0, 5).join(', ')}${bad.length > 5 ? '…' : ''}${col.input === 'entity' ? ' (pick pages with the editor instead)' : ''}`, 'error');
		if (items.length) run(items, `Pasted ${col.label.toLowerCase()} into ${items.length} row${items.length === 1 ? '' : 's'}`);
	}

	// ------------------------------------------------------------ bulk tools
	let fill = $state<{ col: string; start: number; step: number; sides: boolean; oddSide: string; template: string; street: { id: string; name: string } | null } | null>(null);
	const sidesHere = $derived([...new Set(rows.map((r) => r.side).filter(Boolean))] as string[]);
	function openFill() {
		const c = focus ? shown[focus.c] : null;
		const col = c && c.type === 'fact' && (c.input === 'address' || c.input === 'text' || c.input === 'number') ? c.id : grid.cols.includes('address') ? 'address' : (shown.find((x) => x.type === 'fact')?.id ?? 'address');
		const cur = targetRows()[0]?.cells.address?.[0];
		fill = { col, start: 100, step: 2, sides: sidesHere.length === 2, oddSide: sidesHere[0] ?? 'north', template: 'Storefront {n}', street: cur ? { id: (cur.v as { street_id: string }).street_id, name: cur.label.replace(/^\S+\s+/, '') } : null };
	}
	function fillItems(): WriteItem[] {
		if (!fill) return [];
		const f = fill;
		const col = columns.find((c) => c.id === f.col);
		const list = targetRows();
		const out: WriteItem[] = [];
		const count: Record<string, number> = {};
		for (const r of list) {
			const side = f.sides && r.side ? r.side : '_';
			const k = (count[side] = (count[side] ?? -1) + 1);
			let n = f.start + k * f.step;
			if (f.sides && r.side) {
				// odd numbers on one side of the street, even on the other
				const wantOdd = r.side === f.oddSide;
				if (Math.abs(n % 2) === 1 !== wantOdd) n += 1;
			}
			if (col?.input === 'address') {
				const street = f.street?.id ?? (r.cells.address?.[0]?.v as { street_id?: string } | undefined)?.street_id;
				out.push({ entity: r.id, field: 'address', op: 'set', value: { street_id: street, house_number: String(n) } });
			} else if (col) out.push({ entity: r.id, field: col.id, op: 'set', value: col.input === 'number' ? n : f.template.replace('{n}', String(n)) });
		}
		return out;
	}
	async function previewFill() {
		const items = fillItems();
		const col = columns.find((c) => c.id === fill?.col);
		fill = null;
		await run(items, `Numbered ${col?.label.toLowerCase() ?? ''} on ${items.length} rows`);
	}

	/** Confirm what each row shows, as seen in the context year (cites it, joins it up). */
	async function confirmRows() {
		const items: WriteItem[] = [];
		for (const r of targetRows())
			for (const c of shown.filter((x) => x.type === 'fact'))
				for (const f of r.cells[c.id] ?? []) items.push({ entity: r.id, field: c.id, op: c.multi ? 'add' : 'set', value: f.v, mode: 'seen' });
		await run(items, `Confirmed ${targetRows().length} rows as seen in ${year}`);
	}

	// ---- workflow: an organization for named spaces
	let mt = $state<{ match: string; org: { id: string; name: string } | null; newName: string; dates: string; sources: string; rename: string; widen: boolean } | null>(null);
	function openMakeTenant() {
		const q = grid.search.q;
		mt = { match: q, org: null, newName: q ? q.replace(/\b\w/g, (c) => c.toUpperCase()) : '', dates: 'names', sources: 'names', rename: 'keep', widen: true };
	}
	async function previewMakeTenant() {
		if (!mt) return;
		const m = mt;
		const ids = [...sel];
		mt = null;
		const check: Check = (c, pv) =>
			api({ op: 'makeTenant', ids, match: m.match, org: m.org?.id ?? null, newName: m.newName, opts: { dates: m.dates, sources: m.sources, rename: m.rename, widen: m.widen, conflict: c }, preview: pv }) as Promise<WriteSummary & { steps: string[] }>;
		await openPreview(`${m.org?.name ?? m.newName} as tenant of the spaces named “${m.match}”`, check);
	}

	// ---- workflow: tags a page's names suggest
	let sug = $state<{ list: { entity: string; tag: string; path: string; name: string; when: string; item: WriteItem; on: boolean }[] } | null>(null);
	async function openTagSuggestions() {
		try {
			const ids = sel.size ? [...sel] : rows.map((r) => r.id);
			const list = (await api({ op: 'tagSuggestions', ids })) as { entity: string; tag: string; path: string; name: string; when: string; item: WriteItem }[];
			if (!list.length) return say('No tags suggested: no tag’s name appears in these pages’ names (or they have it already).', 'info');
			sug = { list: list.map((s) => ({ ...s, on: true })) };
		} catch (e) {
			say((e as Error).message, 'error');
		}
	}
	const pageName = (id: string) => rows.find((r) => r.id === id)?.name ?? 'page';
	async function previewTags() {
		if (!sug) return;
		const items = sug.list.filter((s) => s.on).map((s) => s.item);
		sug = null;
		await run(items, `Tags from names on ${new Set(items.map((i) => i.entity)).size} pages`);
	}

	// ---- workflow: row by row
	let through = $state<number | null>(null);
	function moveThrough(i: number) {
		if (i < 0) i = 0;
		if (i >= rows.length) {
			through = null;
			if (grid.page < pages) {
				say(`End of page ${grid.page}. Carrying on with the next.`, 'info');
				nav((u) => u.set('page', String(grid.page + 1)), true);
				tick().then(() => (through = 0));
			} else say('That was the last row.', 'info');
			return;
		}
		through = i;
		focus = { r: i, c: 0 };
		tick().then(() => gridEl?.querySelector<HTMLElement>(`[data-cell="${i}:0"]`)?.scrollIntoView({ block: 'center' }));
		if (editing) api({ op: 'progress', progress: { through: { search: page.url.search, index: i, name: rows[i]?.name } } }).catch(() => {});
	}
	const resumeAt = $derived.by(() => {
		const t = (data.current?.progress as { through?: { search: string; index: number; name: string } } | undefined)?.through;
		return t && t.search === page.url.search && t.index < rows.length ? t : null;
	});
	async function confirmOne(r: GridRow) {
		const items: WriteItem[] = [];
		for (const c of shown.filter((x) => x.type === 'fact')) for (const f of r.cells[c.id] ?? []) items.push({ entity: r.id, field: c.id, op: c.multi ? 'add' : 'set', value: f.v, mode: 'seen' });
		if (!items.length) return say(`${r.name}: nothing shown to confirm.`, 'info');
		await openPreview(`Confirm ${r.name_then} as seen in ${year}`, writeCheck(items));
	}

	// ------------------------------------------------------------ banners on many pages
	let bn = $state<{ template: string; note: string; remove: boolean } | null>(null);
	let bnBusy = $state(false);
	const openBanners = () => (bn = { template: data.banners[0]?.id ?? '', note: '', remove: false });
	async function doBanners() {
		if (!bn || !bn.template) return;
		bnBusy = true;
		try {
			const list = targetRows();
			const r = (await api({ op: 'banners', ids: list.map((x) => x.id), template: bn.template, note: bn.note || null, remove: bn.remove })) as {
				added: number;
				updated: number;
				removed: number;
				after: number;
			};
			const what = bannerLabel(bn.template);
			const label = bn.remove ? `Took down ${what} from ${r.removed}` : `Put up ${what} on ${r.added}`;
			undoStack = [...undoStack, { after: r.after, label }];
			say(
				bn.remove
					? `Took the ${what} banner down from ${r.removed} page${r.removed === 1 ? '' : 's'}.`
					: `Put the ${what} banner on ${r.added} page${r.added === 1 ? '' : 's'}${r.updated ? `, and changed the note on ${r.updated}` : ''}${list.length - r.added - r.updated > 0 ? ` (${list.length - r.added - r.updated} had it already)` : ''}.`
			);
			bn = null;
			await invalidateAll();
		} catch (e) {
			say((e as Error).message, 'error');
		} finally {
			bnBusy = false;
		}
	}

	/** The selected rows (else this page of them) as a page bundle or a facts CSV: in requests of 200. */
	let exporting = $state(false);
	async function exportPages(format: 'json' | 'facts.csv') {
		const ids = targetRows().map((r) => r.id);
		if (!ids.length || exporting) return;
		exporting = true;
		try {
			const parts: string[] = [];
			for (let i = 0; i < ids.length; i += 200) {
				const r = await fetch(`/api/bundle?format=${format}&download=0&ids=${ids.slice(i, i + 200).join(',')}`);
				if (!r.ok) throw new Error(`The export failed (${r.status}).`);
				parts.push(await r.text());
			}
			let body: string;
			if (format === 'json') {
				const all = parts.map((t) => JSON.parse(t));
				const sources = new Map<string, unknown>();
				for (const b of all) for (const src of b.sources ?? []) sources.set(src.key ?? src.id, src);
				body = JSON.stringify({ ...all[0], sources: [...sources.values()], pages: all.flatMap((b) => b.pages) }, null, 2);
			} else body = parts.map((t, i) => (i ? t.slice(t.indexOf('\n') + 1) : t)).join('');
			const a = document.createElement('a');
			a.href = URL.createObjectURL(new Blob([body], { type: format === 'json' ? 'application/json' : 'text/csv' }));
			a.download = `records-${ids.length}-pages${format === 'json' ? '.json' : '-facts.csv'}`;
			a.click();
			setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
		} catch (e) {
			say((e as Error).message, 'error');
		} finally {
			exporting = false;
		}
	}
	let toolsOpen = $state(false);
	let exportOpen = $state(false);
	afterNavigate(() => ((toolsOpen = false), (exportOpen = false)));
	const scope = $derived(sel.size ? `the ${sel.size} selected` : `these ${rows.length}`);

	let del = $state<{ typed: string; spaces: boolean } | null>(null);
	let deleting = $state(false);
	async function doDelete() {
		if (!del) return;
		deleting = true;
		try {
			const ids = [...sel];
			const r = (await api({ op: 'delete', ids, expect: Number(del.typed), spaces: del.spaces })) as { deleted: number; after: number };
			undoStack = [...undoStack, { after: r.after, label: `Deleted ${r.deleted} pages` }];
			say(`Deleted ${r.deleted} page${r.deleted === 1 ? '' : 's'}. Ctrl+Z or “Undo last” brings them back.`);
			sel = new Set();
			del = null;
			await invalidateAll();
		} catch (e) {
			say((e as Error).message, 'error');
		} finally {
			deleting = false;
		}
	}

	function exportCsv() {
		const list = targetRows();
		const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
		const head = ['Page', 'Kind', 'Link', 'Lifespan', ...shown.map((c) => c.label)];
		const body = list.map((r) => [r.name, r.kind, `${page.url.origin}/e/${r.slug}`, r.span, ...shown.map((c) => cellText(r, c))]);
		const csv = [head, ...body].map((l) => l.map((v) => esc(String(v ?? ''))).join(',')).join('\n');
		const a = document.createElement('a');
		a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
		a.download = `records-${year}.csv`;
		a.click();
		URL.revokeObjectURL(a.href);
	}

	function cellText(r: GridRow, c: Column): string {
		if (c.id === 'lifespan') return r.span;
		if (c.id === 'parent') return r.parent?.name ?? '';
		if (c.id === 'spaces') return r.spaces ? String(r.spaces) : '';
		if (c.id === 'shape') return r.shape ? 'yes' : '';
		if (c.id === 'area') return r.area == null ? '' : String(r.area);
		if (c.id === 'summary') return r.summary ?? '';
		if (c.id === 'image') return r.media ? (r.media.path || r.media.url ? 'yes' : '') : '';
		if (c.id === 'media_type') return r.media?.type ?? '';
		if (c.id === 'creator') return r.media?.creator ?? '';
		if (c.id === 'rights') return r.media?.rights ?? '';
		if (c.id === 'banners') return (r.banners ?? []).map((b) => (b.note ? `${b.label} (${b.note})` : b.label)).join('; ');
		return (r.cells[c.id] ?? []).map((f) => f.label).join('; ');
	}

	// ------------------------------------------------------------ the context bar
	// svelte-ignore state_referenced_locally
	let sourceId = $state(data.context.source_id ?? '');
	const isAdmin = $derived(data.profile?.role === 'admin' && !data.profile?.suspended);
	// svelte-ignore state_referenced_locally
	let mode = $state(data.context.mode);
	$effect(() => {
		const c = data.context;
		untrack(() => {
			sourceId = c.source_id ?? '';
			mode = c.mode;
		});
	});
	let fresh = $state(false);
	// on a phone, an open set folds the bar to one line
	let ctxOpen = $state(true);
	$effect(() => {
		const narrow = window.matchMedia('(max-width: 700px)').matches;
		const live = editing;
		untrack(() => (ctxOpen = !(narrow && live)));
	});
	let savingCtx = $state(false);
	const atInput = $derived(ctx.at ? toFuzzyInput(ctx.at, ctx.at_p as never) : grid.year);
	const toInput = $derived(ctx.to ? toFuzzyInput(ctx.to, ctx.to_p as never) : '');
	const changeCount = $derived(data.current?.changes ?? 0);
	const others = $derived(data.sets.filter((s) => s.id !== data.current?.id && !s.undone_at));

	// keep the selection to rows that still exist after a reload
	$effect(() => {
		const ids = new Set(rows.map((r) => r.id));
		if (focus && focus.r >= rows.length) untrack(() => (focus = null));
		void ids;
	});
</script>

<svelte:head><title>Records · Admin</title></svelte:head>

<RecordsNav />

<!-- ======================================================== context -->
<section class="context" class:live={editing} aria-label="What you're working from">
	{#if !ctxOpen}
		<button class="ctx-summary" onclick={() => (ctxOpen = true)}>
			<strong>{ctx.at ? toFuzzyInput(ctx.at, ctx.at_p as never) : year}</strong> · {MODES.find((m) => m.id === ctx.mode)?.label} ·
			{data.sources.find((s) => s.id === ctx.source_id)?.title ?? (ctx.source_id || !isAdmin ? 'a source' : 'uncited')} <span class="muted">· change</span>
		</button>
	{/if}
	<form
		hidden={!ctxOpen}
		method="post"
		action="?/context"
		class="ctx-form"
		use:enhance={() => {
			savingCtx = true;
			return async ({ update, result }) => {
				await update({ reset: false });
				savingCtx = false;
				fresh = false;
				if (result.type === 'success') undoStack = [];
			};
		}}
	>
		<input type="hidden" name="fresh" value={fresh ? '1' : '0'} />
		<label class="f year"><span>As of</span><input name="at" value={atInput} placeholder="1925" required aria-label="Year" /></label>
		{#if mode === 'only' || toInput}
			<label class="f year"><span>to</span><input name="to" value={toInput} placeholder="1930" aria-label="Until" /></label>
		{/if}
		<div class="f">
			<span>Edits land</span>
			<div class="pills" role="radiogroup" aria-label="How edits land in time">
				{#each MODES as m (m.id)}
					<label class="pill" class:on={mode === m.id} title={m.hint}><input type="radio" name="mode" value={m.id} bind:group={mode} />{m.label}</label>
				{/each}
			</div>
		</div>
		<div class="f src">
			<span>Citing</span>
			<!-- an admin may work uncited -->
			<SourcePicker
				name="source_id"
				sources={data.sources}
				bind:value={sourceId}
				allowNone={isAdmin}
				noneLabel="Nothing (uncited: admins only)"
				newLabel="New source…"
				placeholder="The map, directory or photo you're working from…"
			/>
		</div>
		<label class="f detail"><span>Where in it</span><input name="source_detail" value={ctx.source_detail ?? ''} placeholder="sheet 14, p. 214" /></label>
		<label class="f conf"
			><span>Confidence</span>
			<select name="confidence" value={ctx.confidence}>
				{#each CONFIDENCES as c (c)}<option value={c}>{c}</option>{/each}
			</select></label
		>
		<label class="f conf"
			><span>If another source disagrees</span>
			<select name="conflict" value={ctx.conflict}>
				{#each CONFLICTS as c (c.id)}<option value={c.id}>{c.label}</option>{/each}
			</select></label
		>
		<div class="f actions">
			<button class="primary" disabled={savingCtx}>{editing ? 'Update' : 'Start editing'}</button>
			{#if editing}<button class="ghost" onclick={() => (fresh = true)} title="Keep the current change set as it is and start another">New set</button>{/if}
		</div>
		{#if sourceId === NEW_SOURCE}
			<div class="newsrc"><SourceFields prefix="ns_" idPrefix="rc-ns" kind="map" note="Saved to the source library, so you can pick it again." /></div>
		{/if}
	</form>
	<div class="set-line small">
		{#if data.current}
			<span><strong>{data.current.title || 'Untitled set'}</strong> · {changeCount} change{changeCount === 1 ? '' : 's'}{data.current.pages ? ` to ${data.current.pages} page${data.current.pages === 1 ? '' : 's'}` : ''}</span>
			{#if undoStack.length}<button class="linkish" onclick={undoLast} disabled={undoing} title="Ctrl+Z">Undo “{undoStack.at(-1)?.label}”</button>{/if}
			<a href="/admin/records/sets/{data.current.id}">Review</a>
			<form method="post" action="?/undoSet" use:enhance={({ cancel }) => { if (!confirm(`Undo all ${changeCount} changes in “${data.current?.title}”?`)) cancel(); return async ({ update }) => { undoStack = []; await update(); }; }}>
				<button class="linkish danger-text">Undo the whole set</button>
			</form>
			<form method="post" action="?/switch" use:enhance><input type="hidden" name="set" value="" /><button class="linkish">Close it</button></form>
		{:else}
			<span class="muted">Looking at {year}. Set a year and the source you're working from to start editing: every edit is dated and cited from here, and kept together as a change set you can review or undo.</span>
		{/if}
		{#if others.length}
			<form method="post" action="?/switch" use:enhance class="switch">
				<select name="set" aria-label="Carry on with an earlier change set" onchange={(e) => (e.currentTarget as HTMLSelectElement).form?.requestSubmit()}>
					<option value="">Earlier sets…</option>
					{#each others as s (s.id)}<option value={s.id}>{s.title || 'Untitled'} ({s.changes})</option>{/each}
				</select>
			</form>
		{/if}
		<a href="/admin/records/sets">All change sets</a>
	</div>
	{#if form && 'error' in form && form.error}
		<p class="notice error small">
			{form.error}
			{#if 'conflicts' in form && form.conflicts}
				{(form.conflicts as { name: string | null }[]).map((c) => c.name ?? 'a page').slice(0, 6).join(', ')}
			{/if}
		</p>
	{/if}
	{#if form && 'undoneSet' in form}<p class="notice ok small">Undid {form.undoneSet} changes.</p>{/if}
</section>

<!-- ======================================================== filters -->
<section class="filters" aria-label="Which pages">
	<form class="q" onsubmit={(e) => (e.preventDefault(), setParam('q', qText.trim() || null))}>
		<input type="search" bind:value={qText} placeholder="Find by name, any name it had…" aria-label="Search" />
	</form>
	<button type="button" class="btn ghost" class:on={filterOpen} aria-expanded={filterOpen} aria-controls="query-panel" onclick={() => (filterOpen = !filterOpen)}>
		Filter{data.tree.items.length ? ` (${data.tree.items.length})` : ''} {filterOpen ? '▴' : '▾'}
	</button>
	<select aria-label="Filter on a field" value="" onchange={(e) => { const f = fields.find((x) => x.id === (e.currentTarget as HTMLSelectElement).value); if (f) addRow(f); (e.currentTarget as HTMLSelectElement).value = ''; }}>
		<option value="">Filter on…</option>
		{#each fieldGroups(fields) as [g, list] (g)}<optgroup label={g}>{#each list as f (f.id)}<option value={f.id}>{f.label}</option>{/each}</optgroup>{/each}
	</select>
	<select aria-label="Missing" value="" onchange={(e) => { const f = fields.find((x) => x.id === (e.currentTarget as HTMLSelectElement).value); if (f) addRow(f, true); (e.currentTarget as HTMLSelectElement).value = ''; }}>
		<option value="">Missing…</option>
		{#each fieldGroups(canBeEmpty) as [g, list] (g)}<optgroup label={g}>{#each list as f (f.id)}<option value={f.id}>No {f.label.toLowerCase()}</option>{/each}</optgroup>{/each}
	</select>
	<div class="inside">
		<EntityPicker name="inside" kinds={['building', 'space', 'site']} placeholder="Inside a building…" onpick={(p) => p && nav((u) => { u.set('inside', p.id); u.set('sort', 'tree'); })} />
	</div>
	<span class="grow"></span>
	<label class="inline small">Sort
		<select value={byNumber?.id ?? grid.sort} onchange={(e) => { const v = (e.currentTarget as HTMLSelectElement).value; setParam('sort', SORTS.some((s) => s.id === v) ? v : `${v}:${byNumber?.dir ?? 'desc'}`); }}>
			{#each SORTS as s (s.id)}<option value={s.id}>{s.label}</option>{/each}
			<optgroup label="By a number">
				{#each numbers as n (n.id)}<option value={n.id}>{n.label}</option>{/each}
			</optgroup>
		</select>
	</label>
	{#if byNumber}<button type="button" class="ghost" onclick={() => setParam('sort', `${byNumber.id}:${byNumber.dir === 'desc' ? 'asc' : 'desc'}`)} title="Turn the order round">{byNumber.dir === 'desc' ? '↓ Highest first' : '↑ Lowest first'}</button>{/if}
	<details class="cols views" bind:open={viewsOpen} ontoggle={(e) => alignMenu(e.currentTarget)}>
		<summary class="btn ghost">Saved filters</summary>
		<div class="col-menu view-menu">
			<div class="col-group">
				<div class="eyebrow">Ready-made</div>
				{#if subsetNote}<p class="small subset-note">Applied to the {subsetNote} open now.</p>{/if}
				{#each PRESET_VIEWS as v (v.href)}<a class="view" href={onSubset(v.href)} data-sveltekit-reload={!v.href.startsWith('/admin/records?')}>{v.name}</a>{/each}
			</div>
			<div class="col-group">
				<div class="eyebrow">Saved</div>
				{#each data.views as v (v.id)}
					<div class="view-row">
						<a class="view" href={onSubset(`/admin/records${v.query}`)}>{v.name}<span class="muted small">{v.owner_id === data.me ? (v.shared ? ' · everyone' : ' · me') : ' · shared with you'}</span></a>
						{#if v.owner_id === data.me}
							<form method="post" action="?/deleteView" use:enhance><input type="hidden" name="id" value={v.id} /><button class="x" aria-label="Delete {v.name}" title="Delete">×</button></form>
						{/if}
					</div>
				{:else}<p class="muted small">None yet.</p>{/each}
				<form method="post" action="?/saveView" use:enhance={() => async ({ update }) => update()} class="save-view">
					<input type="hidden" name="query" value={savedQuery} />
					<input name="name" placeholder="Name this filter…" aria-label="Filter name" required />
					<fieldset class="vis">
						<legend class="small">Who sees it</legend>
						<label class="check small"><input type="radio" name="shared" value="" checked /> Me</label>
						<label class="check small"><input type="radio" name="shared" value="on" /> Everyone (all admins)</label>
					</fieldset>
					<p class="muted small">Saves the conditions, columns, sort and grouping (not the pages picked: it applies to whatever's open).</p>
					<button class="ghost">Save filter</button>
				</form>
			</div>
		</div>
	</details>
	<details class="cols" ontoggle={(e) => alignMenu(e.currentTarget)}>
		<summary class="btn ghost">Columns ({shown.length})</summary>
		<div class="col-menu">
			{#each [['On the page', columns.filter((c) => !c.id.includes(':'))], ['Facts', columns.filter((c) => c.id.startsWith('attr:'))], ['Links', columns.filter((c) => c.id.startsWith('rel:'))]] as [label, list] (label)}
				<div class="col-group">
					<div class="eyebrow">{label}</div>
					{#each list as Column[] as c (c.id)}
						<label class="check"><input type="checkbox" checked={grid.cols.includes(c.id)} onchange={() => toggleCol(c.id)} /> {c.label}</label>
					{/each}
				</div>
			{/each}
		</div>
	</details>
</section>
{#if filterOpen}
	<section id="query-panel" class="query card" aria-label="Conditions">
		<QueryBuilder bind:tree={draft} bind:names {fields} {choices} thenLabel={year} onrun={(t) => applyQuery(t)} onclear={() => applyQuery(null)} />
		<p class="hint">A blank <em>When</em> means {year}, the year you're working in{editing ? ' (the change set’s)' : ''}; type a year, a range (1945-1960) or “any time”.</p>
	</section>
{/if}
{#if data.queryError}
	<p class="notice error small" role="alert">This query doesn't work: {data.queryError.message}</p>
{/if}
{#if data.tree.items.length || extras.length}
	<div class="crumbs-row">
		{#if data.tree.items.length}
			<Breadcrumbs tree={data.tree} {fields} {choices} names={data.pageNames} thenLabel={year} onchange={applyQuery} />
		{/if}
		{#each extras as ch, i (i)}<button class="chip" onclick={() => nav(ch.drop)} title="Remove">{ch.label} ×</button>{/each}
	</div>
{/if}

<!-- ======================================================== bulk -->
<div class="bulkbar" class:on={sel.size > 0}>
	{#if sel.size}
		<strong>{sel.size} selected</strong>
		{#if allOnPage && data.grid.listed > rows.length && sel.size < data.grid.listed}
			<button class="linkish" onclick={selectAllMatching} disabled={selectingAll}>Select all {data.grid.listed} matching</button>
		{/if}
		<span class="muted small">Edit a cell to change all of them.</span>
	{:else}
		<span class="muted small">{data.grid.total} page{data.grid.total === 1 ? '' : 's'}{data.grid.total > data.grid.listed ? ` (the first ${data.grid.listed} listed; narrow the filters)` : ''} · as of {year} · tick rows (Shift for a run) to work on several</span>
	{/if}
	<span class="grow"></span>
	{#if resumeAt && through === null}<button class="ghost" onclick={() => moveThrough(resumeAt.index)}>Resume at {resumeAt.name}</button>{/if}
	<button class="ghost" onclick={() => moveThrough(focus?.r ?? 0)} disabled={!rows.length || !editing} title="One row at a time: its spaces, what it shows, save and move on">Work through</button>
	<button class="ghost" onclick={confirmRows} disabled={!rows.length || !editing} title="Each row's values, seen in {year}: cited and joined up">Confirm {sel.size ? 'selected' : 'page'}</button>
	<button class="ghost" onclick={openBanners} disabled={!rows.length || !editing || !data.banners.length} title="Put a banner up on {scope} pages, or take one down">Banner…</button>
	{#if sel.size}<button class="ghost" onclick={openMakeTenant} disabled={!editing} title="Make an organization the tenant of the selected spaces, for the years they carried its name">Make tenant…</button>{/if}
	<details class="cols menu-btn" bind:open={toolsOpen}>
		<summary class="btn ghost">Tools ▾</summary>
		<div class="col-menu action-menu" role="menu">
			<button role="menuitem" class="ghost" onclick={() => ((toolsOpen = false), openTagSuggestions())} disabled={!rows.length || !editing}>
				<span>Tags from names…</span><span class="desc">Tags whose names appear in these pages' names, dated like those names</span>
			</button>
			<button role="menuitem" class="ghost" onclick={() => ((toolsOpen = false), openFill())} disabled={!rows.length}>
				<span>Fill series…</span><span class="desc">Number the selected rows in order (house numbers, storefronts…)</span>
			</button>
			{#if sel.size && sel.size <= 300}
				<a role="menuitem" class="btn ghost" href="/admin/records/facts?table=entity_states&ids={[...sel].join(',')}">
					<span>Their records</span><span class="desc">Their conditions, names, addresses, facts, tags and links, one record at a time</span>
				</a>
			{/if}
		</div>
	</details>
	<details class="cols menu-btn" bind:open={exportOpen}>
		<summary class="btn ghost">{exporting ? 'Exporting…' : 'Export ▾'}</summary>
		<div class="col-menu action-menu" role="menu">
			<button role="menuitem" class="ghost" onclick={() => ((exportOpen = false), exportCsv())} disabled={!rows.length}>
				<span>This table (CSV)</span><span class="desc">The columns shown, as of {year}, for {scope} rows</span>
			</button>
			<button role="menuitem" class="ghost" onclick={() => ((exportOpen = false), exportPages('json'))} disabled={!rows.length}>
				<span>Page bundle (JSON)</span><span class="desc">Everything on {scope} pages, every year: imports back in</span>
			</button>
			<button role="menuitem" class="ghost" onclick={() => ((exportOpen = false), exportPages('facts.csv'))} disabled={!rows.length}>
				<span>Facts (CSV)</span><span class="desc">The same, one row a fact, for a spreadsheet</span>
			</button>
		</div>
	</details>
	{#if sel.size}<button class="ghost danger-text" onclick={() => (del = { typed: '', spaces: false })} disabled={!editing}>Delete…</button>{/if}
	{#if sel.size}<button class="ghost" onclick={() => (sel = new Set())}>Untick</button>{/if}
</div>

{#if menu}
	<!-- the shade only catches a click outside the menu; Escape closes it from the keyboard -->
	<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
	<div class="menu-shade" onclick={() => (menu = null)} oncontextmenu={(e) => (e.preventDefault(), (menu = null))}></div>
	<div class="list-menu" role="menu" tabindex="-1" aria-label={menu.title} style="left: {menu.x}px; top: {menu.y}px" bind:this={menuEl} onkeydown={menuKey}>
		<div class="menu-title">{menu.title}</div>
		{#each menu.items as it, k (k)}
			{#if it === 'sep'}<hr />{:else}
				<button type="button" role="menuitem" onclick={async () => { const run = it.run; menu = null; await run(); }}>
					{it.label}{#if it.hint}<span class="muted small">{it.hint}</span>{/if}
				</button>
			{/if}
		{/each}
	</div>
{/if}

<!-- ======================================================== grid -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<!-- a spreadsheet with its own keys: the table inside keeps its native table semantics for screen readers -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="grid-wrap" bind:this={gridEl} tabindex="0" onkeydown={gridKey} onpaste={gridPaste} role="application" aria-roledescription="spreadsheet" aria-label="Records: {rows.length} rows (arrow keys move, Enter edits)">
	<table>
		<thead>
			<tr>
				<th class="tick"><input type="checkbox" checked={allOnPage} onchange={togglePage} aria-label="Select this page" /></th>
				<th class="pagecol"><button type="button" class="th" aria-haspopup="menu" onclick={(e) => colMenu(null, e.clientX, e.clientY)}>Page ▾</button></th>
				{#each shown as c (c.id)}
					<th class:ro={!editable(c)} class:grouped={grid.group === c.id}>
						<button type="button" class="th" aria-haspopup="menu" title="Sort, group, filter or hide" onclick={(e) => colMenu(c, e.clientX, e.clientY)}>{c.short ?? c.label}{#if c.unit}<span class="muted"> ({c.unit})</span>{/if} ▾</button>
						<button class="x" onclick={() => toggleCol(c.id)} aria-label="Hide {c.label}" title="Hide">×</button>
					</th>
				{/each}
			</tr>
		</thead>
		<tbody>
			{#each rows as r, i (r.id)}
				{@const gk = groupKey(r)}
				{#if gk !== undefined && (i === 0 || groupKey(rows[i - 1]) !== gk)}
					<tr class="grp">
						<td colspan={shown.length + 2}>
							<button type="button" class="grp-btn" aria-expanded={!collapsed.has(ck(gk))} onclick={() => toggleGroup(gk)}>
								<span aria-hidden="true">{collapsed.has(ck(gk)) ? '▸' : '▾'}</span>
								<strong>{gk ?? `(no ${groupLabel})`}</strong>
								<span class="muted small">{groupCount(gk)} page{groupCount(gk) === 1 ? '' : 's'}</span>
							</button>
							{#if i === 0}
								<button type="button" class="linkish small" onclick={() => (collapsed = collapsed.size ? new Set() : new Set((data.grid.groups ?? []).map((g: { key: string | null }) => ck(g.key))))}>{collapsed.size ? 'Expand all' : 'Collapse all'}</button>
							{/if}
						</td>
					</tr>
				{/if}
				{#if gk === undefined || !collapsed.has(ck(gk))}
				<tr class:selected={sel.has(r.id)} class:absent={!r.there}>
					<td class="tick"><input type="checkbox" checked={sel.has(r.id)} onclick={(e) => toggleRow(i, e)} aria-label="Select {r.name}" /></td>
					<td class="pagecol" style="padding-left: {8 + r.depth * 16}px">
						<a href="/e/{r.slug}" target="_blank" rel="noopener">{r.name}</a>
						<span class="meta">{r.kind}{r.side ? ` · ${r.side} side` : ''}{r.private ? ' · private' : ''}{r.there ? '' : ` · not there in ${year}`}{sortedBy ? ` · ${sortedBy}: ${r.num == null ? 'none' : Number(r.num).toLocaleString()}` : ''}</span>
					</td>
					{#each shown as c, j (c.id)}
						{@const facts = r.cells[c.id] ?? []}
						<td
							data-cell="{i}:{j}"
							class:focus={focus?.r === i && focus?.c === j}
							class:ro={!editable(c)}
							onclick={() => (focus = { r: i, c: j })}
							ondblclick={() => openEditor(i, j)}
							oncontextmenu={(e) => {
								e.preventDefault();
								cellMenu(i, j, e.clientX, e.clientY);
							}}
						>
							{#if c.id === 'name' && !facts.length}
								<span class="implicit" title="No dated name: the page title">{r.name_then}</span>
							{:else if c.type === 'fact'}
								{#each facts as f (f.id)}
									<span class="fact" class:multi={c.multi} title="{f.span}{f.src_title ? ` · ${f.src_title}${f.detail ? `, ${f.detail}` : ''}` : ' · uncited'} · {f.conf}">
										{f.label}<span class="cite" class:none={!f.src}>{f.src ? '◆' : '○'}</span>
									</span>
								{:else}
									<span class="empty">—</span>
								{/each}
							{:else}
								{@const t = cellText(r, c)}
								{#if c.id === 'image' && r.media}
									{@const src = mediaSrc(r.media.path, r.media.url)}
									{#if src}<a href="/e/{r.slug}" target="_blank" rel="noopener" class="thumb" title="Open {r.name}"><MediaThumb {src} mediaType={r.media.type} mime={r.media.mime} /></a>{/if}
								{:else if c.id === 'banners' && r.banners?.length}
									{#each r.banners as b (b.id)}<span class="bn tone-{b.tone}" title={b.note ?? ''}>{b.icon ?? ''} {b.label}{b.note ? ' …' : ''}</span>{/each}
								{:else if c.id === 'parent' && r.parent}<a href="/e/{r.parent.slug}" target="_blank" rel="noopener">{r.parent.name}</a>
								{:else if c.id === 'spaces' && r.spaces}<a href="?inside={r.id}&sort=tree&cols={encodeURIComponent(grid.cols.join(','))}">{r.spaces}</a>
								{:else if c.id === 'area' && r.area != null}<span class="plain">{r.area.toLocaleString()}</span>
								{:else if t}<span class="plain">{t}</span>
								{:else}<span class="empty">—</span>{/if}
							{/if}
						</td>
					{/each}
				</tr>
				{/if}
			{:else}
				<tr><td colspan={shown.length + 2} class="none muted">Nothing matches. Loosen the filters, or open a selection from the workbench.</td></tr>
			{/each}
		</tbody>
	</table>
	{#if edit && rows[edit.r] && shown[edit.c]}
		<div class="editor-at" style="top: {editorPos.top}px; left: {editorPos.left}px">
			<CellEditor
				col={shown[edit.c]}
				row={rows[edit.r]}
				context={ctx}
				statuses={vocab.statuses}
				tags={data.tags}
				count={editorTargets(edit.r).length}
				initial={edit.initial}
				onsubmit={submitEditor}
				oncancel={closeEditor}
			/>
		</div>
	{/if}
</div>

<nav class="pager small" aria-label="Pages">
	<span class="muted">Keys: arrows move · Enter edits · Space ticks · Ctrl+V pastes a column · Ctrl+Z undoes</span>
	<span class="grow"></span>
	{#if pages > 1}
		<button class="ghost" disabled={grid.page <= 1} onclick={() => nav((u) => u.set('page', String(grid.page - 1)), true)}>‹ Prev</button>
		<span>Page {grid.page} of {pages}</span>
		<button class="ghost" disabled={grid.page >= pages} onclick={() => nav((u) => u.set('page', String(grid.page + 1)), true)}>Next ›</button>
	{/if}
	<label class="inline">Rows
		<select value={String(grid.per)} onchange={(e) => setParam('per', (e.currentTarget as HTMLSelectElement).value)}>
			{#each PER_PAGE as n (n)}<option value={String(n)}>{n}</option>{/each}
		</select>
	</label>
</nav>

<!-- ======================================================== dialogs -->
{#if toast}
	<div class="toast {toast.kind}" role="status">
		<span>{toast.text}</span>
		{#if toast.retry}
			<button class="ghost" onclick={() => retryWith('dispute')}>Add mine as disputed</button>
			<button class="ghost" onclick={() => retryWith('trim')}>Cut it back anyway</button>
		{/if}
		<button class="ghost x" onclick={() => (toast = null)} aria-label="Dismiss">×</button>
	</div>
{/if}

{#if preview}
	<Preview title={preview.title} notes={preview.notes} summary={preview.summary} conflict={preview.conflict} busy={applying} onapply={applyPreview} onrecheck={recheck} oncancel={() => (preview = null)} />
{/if}

{#if fill}
	<div class="backdrop" role="presentation" onclick={() => (fill = null)}></div>
	<div class="dialog" role="dialog" aria-modal="true" aria-label="Fill series">
		<h2>Fill series</h2>
		<p class="muted small">Numbers {sel.size ? 'the selected rows' : 'every row on this page'} in the order shown{grid.sort === 'name' ? ' (sort west → east or north → south first for a block)' : ''}.</p>
		<div class="fields">
			<label>Column
				<select bind:value={fill.col}>
					{#each columns.filter((c) => c.type === 'fact' && ['address', 'text', 'number'].includes(c.input)) as c (c.id)}<option value={c.id}>{c.label}</option>{/each}
				</select>
			</label>
			<label>Start at <input type="number" bind:value={fill.start} /></label>
			<label>Step <input type="number" bind:value={fill.step} /></label>
		</div>
		{#if fill.col === 'address'}
			<div class="field"><span class="lbl">Street</span><EntityPicker name="fill_street" kinds={['street']} value={fill.street} placeholder="Keep each row's street" onpick={(p) => fill && (fill.street = p ? { id: p.id, name: p.name } : null)} /></div>
			{#if sidesHere.length === 2}
				<label class="check"><input type="checkbox" bind:checked={fill.sides} /> Odd numbers on one side of the street, even on the other</label>
				{#if fill.sides}
					<label>Odd numbers on the
						<select bind:value={fill.oddSide}>{#each sidesHere as s (s)}<option value={s}>{s} side</option>{/each}</select>
					</label>
				{/if}
			{/if}
		{:else if columns.find((c) => c.id === fill?.col)?.input === 'text'}
			<label>Text <input bind:value={fill.template} /><span class="hint">{'{n}'} is the number</span></label>
		{/if}
		<p class="small muted">First rows: {fillItems().slice(0, 4).map((it) => (typeof it.value === 'object' ? (it.value as { house_number: string }).house_number : it.value)).join(', ')}{targetRows().length > 4 ? '…' : ''}</p>
		<div class="spread">
			<span class="muted small">{mode === 'starting' ? `Starting ${year}` : `Seen in ${year}`} · previewed before anything changes</span>
			<span class="row"><button class="ghost" onclick={() => (fill = null)}>Cancel</button><button class="primary" onclick={previewFill} disabled={!editing}>Preview</button></span>
		</div>
	</div>
{/if}

{#if through !== null && rows[through]}
	<WorkThrough
		row={rows[through]}
		index={through}
		count={rows.length}
		columns={shown}
		{year}
		{api}
		onmove={moveThrough}
		onclose={() => (through = null)}
		onsaved={async (after, label, text) => {
			undoStack = [...undoStack, { after, label }];
			say(text);
			await invalidateAll();
		}}
		onconfirm={confirmOne}
	/>
{/if}

{#if mt}
	<div class="backdrop" role="presentation" onclick={() => (mt = null)}></div>
	<div class="dialog" role="dialog" aria-modal="true" aria-label="Make tenant">
		<h2>Make tenant</h2>
		<p class="muted small">For each of the {sel.size} selected pages, the names that match become years of tenancy: the organization occupies it while it carried that name.</p>
		<label>Names that look like <input bind:value={mt.match} placeholder="Kresge" /></label>
		<div class="field">
			<span class="lbl">The tenant</span>
			<EntityPicker name="mt_org" kinds={['organization', 'person']} value={mt.org} placeholder="An existing organization or person…" onpick={(p) => mt && (mt.org = p ? { id: p.id, name: p.name } : null)} />
			{#if !mt.org}<label class="sub">…or a new organization called <input bind:value={mt.newName} placeholder="S. S. Kresge Co." /></label>{/if}
		</div>
		<div class="fields">
			<label>Dates
				<select bind:value={mt.dates}><option value="names">Each name's own years</option><option value="context">{MODES.find((m) => m.id === ctx.mode)?.label} {year}</option></select>
			</label>
			<label>Cite
				<select bind:value={mt.sources}><option value="names">Each name's own source</option><option value="context">{data.sources.find((s) => s.id === ctx.source_id)?.title ?? 'the open source'}</option></select>
			</label>
			<label>Those name records
				<select bind:value={mt.rename}><option value="keep">Keep them</option><option value="unit">Rename to the unit (or “Storefront”)</option><option value="remove">Remove them</option></select>
			</label>
		</div>
		<label class="check"><input type="checkbox" bind:checked={mt.widen} /> Start (and end) the organization with its tenancies</label>
		<div class="spread">
			<span class="muted small">Previewed before anything changes.</span>
			<span class="row"><button class="ghost" onclick={() => (mt = null)}>Cancel</button><button class="primary" onclick={previewMakeTenant} disabled={!mt.match.trim() || (!mt.org && !mt.newName.trim())}>Preview</button></span>
		</div>
	</div>
{/if}

{#if sug}
	<div class="backdrop" role="presentation" onclick={() => (sug = null)}></div>
	<div class="dialog wide" role="dialog" aria-modal="true" aria-label="Tags from names">
		<h2>Tags from names</h2>
		<p class="muted small">A tag whose name appears in a page's name, dated like that name. Untick any that don't fit.</p>
		<ul class="sug">
			{#each sug.list as s, i (i)}
				<li><label class="check"><input type="checkbox" bind:checked={s.on} /> <strong>{pageName(s.entity)}</strong> → {s.path} <span class="muted small">from “{s.name}”, {s.when}</span></label></li>
			{/each}
		</ul>
		<div class="spread">
			<span class="muted small">{sug.list.filter((s) => s.on).length} of {sug.list.length} ticked</span>
			<span class="row"><button class="ghost" onclick={() => (sug = null)}>Cancel</button><button class="primary" onclick={previewTags} disabled={!sug.list.some((s) => s.on)}>Preview</button></span>
		</div>
	</div>
{/if}

{#if bn}
	<div class="backdrop" role="presentation" onclick={() => (bn = null)}></div>
	<div class="dialog" role="dialog" aria-modal="true" aria-label="Banner on {scope} pages">
		<h2>A banner on {scope} page{targetRows().length === 1 ? '' : 's'}</h2>
		<div class="seg-choice" role="radiogroup" aria-label="Put up or take down">
			<label class="check"><input type="radio" name="bn-mode" checked={!bn.remove} onchange={() => bn && (bn.remove = false)} /> Put up</label>
			<label class="check"><input type="radio" name="bn-mode" checked={bn.remove} onchange={() => bn && (bn.remove = true)} /> Take down</label>
		</div>
		<label>Banner
			<select bind:value={bn.template}>
				{#each data.banners as b (b.id)}<option value={b.id}>{b.icon ?? ''} {b.label}</option>{/each}
				{#if bn.remove}<option value="custom">Their own banners (written for one page)</option>{/if}
			</select>
		</label>
		{#if !bn.remove}
			{@const t = data.banners.find((b) => b.id === bn?.template)}
			{#if t?.description}<p class="hint">{t.description}</p>{/if}
			<label>Note for these pages (optional) <input bind:value={bn.note} placeholder="the 1950s · from the 1925 directory" /></label>
			<p class="hint">Pages that have it already keep it; a note given here replaces theirs.</p>
		{/if}
		<p class="small muted">It's part of the change set: Ctrl+Z, or undoing the set, takes it back.</p>
		<div class="spread">
			<span></span>
			<span class="row"
				><button class="ghost" onclick={() => (bn = null)}>Cancel</button><button class="primary" disabled={bnBusy || !bn.template} onclick={doBanners}
					>{bnBusy ? 'Working…' : bn.remove ? 'Take it down' : 'Put it up'}</button
				></span
			>
		</div>
	</div>
{/if}

{#if del}
	<div class="backdrop" role="presentation" onclick={() => (del = null)}></div>
	<div class="dialog" role="dialog" aria-modal="true" aria-label="Delete pages">
		<h2>Delete {sel.size} page{sel.size === 1 ? '' : 's'}?</h2>
		<p class="small">Their facts, shapes, articles, links and the sources made for them go too. It's kept in the change set: undo it from here, or later from the set's review page.</p>
		{#if rows.some((r) => sel.has(r.id) && r.spaces)}
			<label class="check"><input type="checkbox" bind:checked={del.spaces} /> Also delete the spaces inside them</label>
		{/if}
		<label>Type <strong>{sel.size}</strong> to confirm <input inputmode="numeric" bind:value={del.typed} /></label>
		<div class="spread">
			<span></span>
			<span class="row"><button class="ghost" onclick={() => (del = null)}>Cancel</button><button class="primary danger-bg" disabled={Number(del.typed) !== sel.size || deleting} onclick={doDelete}>{deleting ? 'Deleting…' : `Delete ${sel.size}`}</button></span>
		</div>
	</div>
{/if}

<style>
	.context {
		border: 1px solid var(--line);
		border-radius: var(--radius);
		background: var(--bg-2);
		padding: 10px 12px;
		margin-bottom: 12px;
	}
	.ctx-summary {
		width: 100%;
		justify-content: flex-start;
		flex-wrap: wrap;
		background: none;
		border: 0;
		padding: 0;
		text-align: left;
	}
	.ctx-form[hidden] {
		display: none;
	}
	.context.live {
		border-color: var(--rust);
		box-shadow: inset 3px 0 0 var(--rust);
	}
	.ctx-form {
		display: flex;
		flex-wrap: wrap;
		gap: 8px 12px;
		align-items: flex-end;
	}
	.f {
		display: flex;
		flex-direction: column;
		gap: 3px;
		margin: 0;
	}
	.f > span {
		font-size: 0.74rem;
		color: var(--muted);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}
	.f.year input {
		width: 9ch;
	}
	.f.src {
		flex: 1 1 260px;
		min-width: 220px;
	}
	.f.detail input {
		width: 16ch;
	}
	.f.conf select {
		width: auto;
	}
	.f.actions {
		flex-direction: row;
		gap: 6px;
	}
	.newsrc {
		flex-basis: 100%;
	}
	.pills {
		display: flex;
		gap: 3px;
	}
	.pill {
		display: inline-flex;
		align-items: center;
		padding: 5px 10px;
		border: 1px solid var(--line-2);
		border-radius: 999px;
		font-size: 0.82rem;
		cursor: pointer;
		margin: 0;
		color: var(--ink-2);
	}
	.pill input {
		position: absolute;
		opacity: 0;
		pointer-events: none;
	}
	.pill.on {
		background: var(--rust);
		border-color: var(--rust);
		color: #fff;
	}
	.pill:focus-within {
		outline: 2px solid var(--sky);
	}
	.set-line {
		display: flex;
		flex-wrap: wrap;
		gap: 6px 14px;
		align-items: center;
		margin-top: 8px;
	}
	.set-line form {
		display: inline;
	}
	.switch select {
		width: auto;
		padding: 3px 6px;
		font-size: 0.82rem;
	}
	.linkish {
		background: none;
		border: 0;
		padding: 0;
		color: var(--sky);
		cursor: pointer;
		font: inherit;
	}
	.linkish:hover {
		text-decoration: underline;
	}
	.danger-text {
		color: var(--danger);
	}
	.danger-bg {
		background: var(--danger);
		border-color: var(--danger);
	}
	.filters {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		align-items: center;
	}
	.filters .q input {
		width: 26ch;
	}
	.filters select {
		width: auto;
		max-width: 13rem;
		flex: 0 1 auto;
	}
	.inside {
		width: 220px;
	}
	.grow {
		flex: 1;
	}
	.inline {
		display: inline-flex;
		gap: 6px;
		align-items: center;
		margin: 0;
	}
	.inline select {
		width: auto;
	}
	.cols {
		position: relative;
	}
	.cols summary {
		list-style: none;
	}
	.col-menu {
		position: absolute;
		right: 0;
		top: calc(100% + 4px);
		z-index: 40;
		display: flex;
		gap: 18px;
		background: var(--panel);
		border: 1px solid var(--line-2);
		border-radius: var(--radius);
		padding: 10px 12px;
		max-height: 60vh;
		overflow: auto;
		box-shadow: 0 10px 30px rgba(0, 0, 0, 0.4);
	}
	.view-menu {
		min-width: min(420px, calc(100vw - 32px));
	}
	.col-menu {
		max-width: calc(100vw - 32px);
	}
	.view {
		display: block;
		padding: 3px 0;
		font-size: 0.88rem;
	}
	.view-row {
		display: flex;
		justify-content: space-between;
		gap: 6px;
		align-items: center;
	}
	.view-row .x {
		border: 0;
		background: none;
		color: var(--muted);
		padding: 0 4px;
	}
	.save-view {
		display: grid;
		gap: 4px;
		margin-top: 8px;
		border-top: 1px solid var(--line);
		padding-top: 8px;
	}
	.col-group {
		min-width: 150px;
	}
	.check {
		display: flex;
		gap: 6px;
		align-items: center;
		font-size: 0.88rem;
		margin: 2px 0;
		white-space: nowrap;
	}
	.query {
		margin: 8px 0;
	}
	th .th {
		background: none;
		border: 0;
		padding: 0;
		color: inherit;
		font: inherit;
		letter-spacing: inherit;
		text-transform: inherit;
		cursor: pointer;
	}
	th.grouped {
		color: var(--amber);
	}
	tr.grp td {
		background: var(--bg-2);
		padding: 4px 8px;
	}
	.grp-btn {
		background: none;
		border: 0;
		color: var(--ink);
		display: inline-flex;
		gap: 8px;
		align-items: baseline;
		padding: 2px 4px;
		cursor: pointer;
	}
	.menu-shade {
		position: fixed;
		inset: 0;
		z-index: 59;
	}
	.list-menu {
		position: fixed;
		z-index: 60;
		min-width: 220px;
		max-width: 320px;
		background: var(--panel);
		border: 1px solid var(--line-2);
		border-radius: var(--radius);
		box-shadow: 0 10px 30px rgba(0, 0, 0, 0.5);
		padding: 4px;
		display: grid;
	}
	.list-menu .menu-title {
		font-size: 0.72rem;
		color: var(--muted);
		padding: 4px 8px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.list-menu button {
		display: grid;
		text-align: left;
		background: none;
		border: 0;
		color: var(--ink);
		padding: 5px 8px;
		font-size: 0.88rem;
		border-radius: 3px;
	}
	.list-menu button:hover,
	.list-menu button:focus-visible {
		background: var(--bg-2);
	}
	.list-menu hr {
		border: 0;
		border-top: 1px solid var(--line);
		margin: 3px 0;
	}
	.crumbs-row {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		align-items: center;
		margin: 6px 0;
	}
	.btn.on {
		border-color: var(--amber);
	}
	.vis {
		border: 0;
		padding: 0;
		margin: 0;
		display: flex;
		gap: 10px;
		flex-wrap: wrap;
	}
	.vis legend {
		padding: 0;
		margin-bottom: 2px;
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-top: 8px;
		align-items: center;
	}
	.chip {
		padding: 3px 10px;
		border-radius: 999px;
		font-size: 0.82rem;
		background: var(--panel-2);
	}
	.bulkbar {
		position: sticky;
		top: var(--header-h);
		z-index: 20;
		display: flex;
		flex-wrap: wrap;
		gap: 6px 10px;
		align-items: center;
		padding: 8px 10px;
		margin-top: 10px;
		background: var(--bg);
		border-bottom: 1px solid var(--line);
	}
	.bulkbar.on {
		background: var(--panel);
		border: 1px solid var(--rust);
		border-radius: var(--radius);
	}
	.bulkbar button {
		padding: 5px 10px;
	}
	.menu-btn summary {
		padding: 5px 10px;
	}
	.action-menu {
		display: grid;
		gap: 2px;
		min-width: 300px;
		padding: 6px;
	}
	.action-menu > :global(button),
	.action-menu > a {
		display: grid;
		gap: 1px;
		justify-items: start;
		text-align: left;
		white-space: normal;
		border: 0;
		padding: 6px 8px;
		width: 100%;
	}
	.action-menu > :global(button:hover:not(:disabled)),
	.action-menu > a:hover {
		background: var(--line);
	}
	.action-menu .desc {
		font-size: 0.75rem;
		color: var(--muted);
		font-weight: 400;
	}
	.thumb {
		display: block;
		overflow: hidden;
		width: 72px;
		height: 54px;
		object-fit: cover;
		border-radius: 3px;
	}
	.bn {
		display: inline-block;
		margin: 1px 4px 1px 0;
		padding: 0 6px;
		border-left: 3px solid var(--tone, #6f9bd1);
		border-radius: 2px;
		background: var(--panel-2);
		font-size: 0.78rem;
		white-space: nowrap;
	}
	.bn.tone-content {
		--tone: #f28500;
	}
	.bn.tone-style {
		--tone: #e8c547;
	}
	.bn.tone-warning {
		--tone: #d9534f;
	}
	.bn.tone-success {
		--tone: #7fae6a;
	}
	.bn.tone-info {
		--tone: #968a7a;
	}
	.bn.tone-history {
		--tone: #a67fc4;
	}
	.seg-choice {
		display: flex;
		gap: 16px;
	}
	.grid-wrap {
		position: relative;
		overflow: auto;
		max-height: calc(100vh - 160px);
		border: 1px solid var(--line);
		border-radius: var(--radius);
		outline: none;
	}
	.grid-wrap:focus-visible {
		border-color: var(--sky);
	}
	table {
		border-collapse: separate;
		border-spacing: 0;
		width: max-content;
		min-width: 100%;
		font-size: 0.88rem;
	}
	th {
		position: sticky;
		top: 0;
		z-index: 2;
		background: var(--panel);
		text-align: left;
		font-weight: 600;
		padding: 7px 8px;
		border-bottom: 1px solid var(--line-2);
		white-space: nowrap;
	}
	th .x {
		padding: 0 4px;
		margin-left: 4px;
		border: 0;
		background: none;
		color: var(--muted);
		visibility: hidden;
	}
	th:hover .x {
		visibility: visible;
	}
	th.ro,
	td.ro {
		color: var(--ink-2);
	}
	td {
		padding: 5px 8px;
		border-bottom: 1px solid var(--line);
		vertical-align: top;
		max-width: 340px;
		cursor: default;
	}
	td.focus {
		outline: 2px solid var(--sky);
		outline-offset: -2px;
		background: rgba(143, 179, 201, 0.06);
	}
	.tick {
		width: 28px;
		position: sticky;
		left: 0;
		background: var(--bg);
		z-index: 1;
	}
	th.tick {
		z-index: 3;
		background: var(--panel);
	}
	.pagecol {
		position: sticky;
		left: 28px;
		background: var(--bg);
		z-index: 1;
		min-width: 200px;
		max-width: 280px;
		border-right: 1px solid var(--line);
	}
	th.pagecol {
		z-index: 3;
		background: var(--panel);
	}
	tr.selected td {
		background: rgba(194, 86, 43, 0.1);
	}
	tr.selected td.tick,
	tr.selected td.pagecol {
		background: #2a1d16;
	}
	tr.absent .pagecol a {
		color: var(--muted);
	}
	.meta {
		display: block;
		font-size: 0.74rem;
		color: var(--muted);
	}
	.fact {
		display: block;
	}
	.fact.multi {
		display: inline-block;
		border: 1px solid var(--line-2);
		border-radius: 999px;
		padding: 0 8px;
		margin: 1px 3px 1px 0;
	}
	.cite {
		margin-left: 4px;
		font-size: 0.6rem;
		color: var(--moss);
		vertical-align: 1px;
	}
	.cite.none {
		color: var(--amber);
	}
	.implicit {
		color: var(--muted);
		font-style: italic;
	}
	.empty {
		color: var(--line-2);
	}
	.plain {
		display: block;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.none {
		padding: 30px;
		text-align: center;
	}
	.editor-at {
		position: absolute;
		z-index: 30;
	}
	.pager {
		display: flex;
		gap: 10px;
		align-items: center;
		flex-wrap: wrap;
		margin-top: 8px;
	}
	.toast {
		position: fixed;
		z-index: 70;
		bottom: 18px;
		left: 50%;
		transform: translateX(-50%);
		max-width: min(820px, calc(100vw - 32px));
		display: flex;
		gap: 8px;
		align-items: center;
		flex-wrap: wrap;
		padding: 9px 12px;
		border-radius: var(--radius);
		background: var(--panel);
		border: 1px solid var(--line-2);
		box-shadow: 0 8px 26px rgba(0, 0, 0, 0.5);
		font-size: 0.9rem;
	}
	.toast.ok {
		border-color: var(--moss);
	}
	.toast.error {
		border-color: var(--danger);
	}
	.toast.info {
		border-color: var(--sky);
	}
	.toast button {
		padding: 3px 9px;
	}
	.backdrop {
		position: fixed;
		inset: 0;
		background: rgba(0, 0, 0, 0.5);
		z-index: 60;
	}
	.dialog {
		position: fixed;
		z-index: 61;
		left: 50%;
		top: 10vh;
		transform: translateX(-50%);
		width: min(540px, calc(100vw - 32px));
		background: var(--panel);
		border: 1px solid var(--line-2);
		border-radius: var(--radius);
		padding: 14px 16px;
		display: grid;
		gap: 10px;
	}
	.dialog.wide {
		width: min(720px, calc(100vw - 32px));
		max-height: 80vh;
		overflow: auto;
	}
	.sug {
		list-style: none;
		margin: 0;
		padding: 0;
		max-height: 50vh;
		overflow: auto;
	}
	.sug li {
		padding: 3px 0;
		border-bottom: 1px dashed var(--line);
	}
	.sug .check {
		white-space: normal;
	}
	.sub {
		margin-top: 6px;
	}
	.dialog h2 {
		margin: 0;
		font-size: 1.1rem;
	}
	.lbl {
		display: block;
		font-size: 0.82rem;
		margin-bottom: 4px;
	}
	@media (max-width: 700px) {
		.filters .q input,
		.inside {
			width: 100%;
		}
		.filters .q {
			flex-basis: 100%;
		}
		.grid-wrap {
			max-height: none;
		}
	}
	.subset-note {
		margin: 0 0 6px;
		color: var(--amber);
	}
</style>
