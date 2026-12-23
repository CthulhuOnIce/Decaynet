<script lang="ts">
	// The workbench: scans lined up on the map and saved as base layers, shapes drawn and saved to
	// pages, bulk edits to a selection, imports, photos placed in 3D. It works on the map page's own
	// map; each step is a window of its own (docs/ui.md), and what a click does is the tool palette's
	// (s.tool). Loaded when an editor first uses it.
	import { env } from '$env/dynamic/public';
	import { invalidateAll } from '$app/navigation';
	import './workbench.css';
	import { onDestroy, onMount, tick, untrack } from 'svelte';
	import type { GeoJSONSource, ImageSource, LineLayerSpecification, Map as MLMap, Marker } from 'maplibre-gl';
	import { JPEG2000_ACCEPT, decodeJpeg2000, isJpeg2000 } from '$lib/jp2';
	import {
		CRS_PRESETS,
		GEO_ACCEPT,
		centreOf,
		crsFromEpsg,
		crsFromText,
		decodeTiff,
		gatherScanSets,
		georefPins,
		guessCrs,
		isTiff,
		worldTransform,
		type Crs,
		type Georef
	} from '$lib/georaster';
	import ScanPinView from '$lib/components/ScanPinView.svelte';
	import {
		apply,
		cornersFor,
		fit,
		fromMerc,
		mercPerMetre,
		metres,
		minPins,
		northTurn,
		placeAt,
		poseOf,
		rigidFit,
		toMerc,
		type Affine,
		type FitKind,
		type XY
	} from '$lib/map/georef';
	import type { CrossingHit, CrossingLookup } from '$lib/map/crossings';
	import { colorFeatures, momentLayers, snapshotLayers, visibleFeatures } from '$lib/map/style';
	import type { Aerial } from '$lib/map/baselayers';
	import Window from '$lib/desktop/Window.svelte';
	import { desk } from '$lib/desktop/desk.svelte';
	import type { MapSession } from '$lib/desktop/session.svelte';
	import { groupOf } from '$lib/desktop/windows';
	import { can } from '$lib/perms';
	import { yearToDate } from '$lib/time';
	import { saveBlob } from '$lib/files';
	import {
		SCALE_UNITS,
		bookName,
		boxAround,
		centroid,
		cropFields,
		isOutline,
		inheritedMarks,
		readAlignment,
		rectOutline,
		stemOf,
		type Alignment,
		type Corners,
		type Outline,
		type Pin,
		type Rect,
		type ScaleBar,
		type ScanGeo,
		type ScanSize,
		type Sheet,
		isRect,
		sameAlignment,
		type SavedAs
	} from '$lib/workbench/alignment';
	import { blankOut, loadImage, pngOf, thumbnail, tracePath } from '$lib/workbench/canvas';
	import { packBook } from '$lib/workbench/bookExport';
	import { browserClient } from '$lib/supabaseBrowser';
	import { keepPreview, layerFile, smallCopy } from '$lib/layers/previews';
	import type { SheetToSave } from '$lib/layers/tiler';
	import SaveToLayer from '$lib/components/layers/SaveToLayer.svelte';
	import { outlineOf, sheetAngle, turned, worldToSheet, type Quad } from '$lib/layers/tilemath';
	import { BulkForm } from '$lib/workbench/bulk.svelte';
	import { addToolLayers, hitAt, hitsIn, hitsInLasso, type Picked } from '$lib/workbench/mapTools';
	import { avg, featureVertices, holder, inRing, mapCoords, moveFn, nudged, outerRings, vertices, type LL, type Move } from '$lib/workbench/shapes';
	import AlignBar from './AlignBar.svelte';
	import BookPanel from './BookPanel.svelte';
	import CrossingForm from './CrossingForm.svelte';
	import Eye from './Eye.svelte';
	import GeoPlace from './GeoPlace.svelte';
	import ImportPanel from './ImportPanel.svelte';
	import ExportShapes from './ExportShapes.svelte';
	import LayerList, { type LayerRow } from './LayerList.svelte';
	import PinAlign from './PinAlign.svelte';
	import SelectionPanel from './SelectionPanel.svelte';
	import SubMaps from './SubMaps.svelte';
	import RedrawShape from './RedrawShape.svelte';
	import SaveShape from './SaveShape.svelte';
	import type { BenchData, BenchForm, DrawMode } from './types';
	import VitroPanel from './VitroPanel.svelte';
	import VitroMap from '$lib/components/vitro/VitroMap.svelte';
	import { VitroSession } from '$lib/vitro/session.svelte';

	let { s, data: pageData, form, aerial }: { s: MapSession; data: Omit<BenchData, 'sources'>; form: BenchForm; /** the base layer on the map */ aerial: Aerial | null } = $props();

	// the page's map, drawn already
	const handle = untrack(() => s.handle!);
	const map: MLMap | undefined = handle.map;
	const maplibre: typeof import('maplibre-gl') | undefined = handle.maplibre;
	const mapEl = handle.map.getContainer();
	/** the shapes on the map, as shown */
	const onMap = () => handle.shown().features;
	const year = $derived(s.year);
	const setYear = (y: number) => (s.year = s.clampYear(y));
	let ready = $state(false);
	let topEl: HTMLDivElement;
	let top: MLMap | undefined;

	// the sources its windows can cite: fetched now, not with the map; again after a save, which can add one
	let sources = $state.raw<BenchData['sources']>([]);
	const data = $derived({ ...pageData, sources } as BenchData);
	async function loadSources() {
		const r = await fetch('/workbench/sources').catch(() => null);
		if (r?.ok) sources = await r.json();
	}
	let saves = $state(0);
	/** Something was saved: the map's shapes again. */
	function saved() {
		saves++;
		handle.reload();
		void loadSources();
	}

	// ---------------------------------------------------------------- what's being done
	const drawing = $derived(groupOf(s.tool) === 'draw');
	const selecting = $derived(groupOf(s.tool) === 'select');
	const narrow = $derived(desk.phone);
	const vitroOpen = $derived(desk.isOpen('wb-vitro'));

	// ---------------------------------------------------------------- session overlay
	// Scans and tile layers are drawing aids for THIS session only. A scan is
	// read straight from the editor's disk (object URL); nothing is uploaded or
	// stored. Alignments can be exported to a small JSON file and re-loaded.
	let opacity = $state(0.7);
	let overlayHidden = $state(false); // flicker (hold F)
	// ---------------------------------------------------------------- Vitro (a photo placed in the 3D model)
	const vitro = new VitroSession();
	let vitroView = $state<VitroMap>();
	/** the year's map, for Vitro's model (what's switched off stays off): all of it, as its camera sees far past the map's view */
	let vitroFc = $state<GeoJSON.FeatureCollection | null>(null);
	const vitroCenter = (): [number, number] => (map ? [map.getCenter().lng, map.getCenter().lat] : [data.settings.map_center_lon, data.settings.map_center_lat]);
	const mapBearing = () => map?.getBearing() ?? 0;
	// opened without a photo: the model from the map's middle
	$effect(() => {
		if (!vitroOpen || !ready) return;
		untrack(() => {
			if (!vitro.photo && vitro.origin[0] === 0) vitro.startAt(vitroCenter(), mapBearing());
		});
	});
	let vitroAsk: AbortController | null = null;
	$effect(() => {
		const asked = `/api/snapshot?at=${yearToDate(year)}&ghosts=1&_=${saves}`;
		const hidden = { kinds: s.hiddenKinds, districtTypes: s.hiddenDistrictTypes };
		const by = s.colorBy;
		if (!vitroOpen) return;
		const t = setTimeout(async () => {
			vitroAsk?.abort();
			const ask = (vitroAsk = new AbortController());
			const res = await fetch(asked, { signal: ask.signal }).catch(() => null);
			const fc = res?.ok ? await res.json().catch(() => null) : null;
			if (fc && !ask.signal.aborted) vitroFc = colorFeatures(visibleFeatures(fc, hidden), by);
		}, 100);
		return () => clearTimeout(t);
	});
	// what a link asked for: a photo to place (?tool=vitro&media=<slug>), a saved layer's sheets (?layer=<id>)
	$effect(() => {
		const { media, layer } = s.asked;
		if (!ready || !(media || layer)) return;
		untrack(async () => {
			s.asked = { media: null, layer: null };
			if (layer) return void openSavedLayer(layer);
			if (!media || vitro.media?.slug === media) return;
			const y = await vitro.openMedia(media, vitroCenter(), mapBearing());
			if (y) setYear(y);
		});
	});
	let scanOff = $state(false);
	let compare = $state<'blend' | 'swipe'>('blend');
	let swipe = $state(0.5);
	/** the sheet on the map; full size is the image's own, when it's shown reduced */
	let scan = $state<{
		name: string;
		/** what's shown: the image, with any parts cut out as sub-maps blanked */
		url: string;
		/** the image as decoded */
		baseUrl: string;
		corners: Corners;
		width: number;
		height: number;
		fullWidth: number;
		fullHeight: number;
	} | null>(null);
	const cutting = $derived(desk.isOpen('wb-cut') && !!scan);
	/** the open sheet has its handles or pins on the map: while its window is open, and nothing's being drawn over it */
	const aligning = $derived(desk.isOpen('wb-align') && !!scan && !drawing && !selecting);
	let tileUrl = $state('');
	let tileInput = $state('');
	/** a phone aligning: the whole panel in place of the compact bar */
	let panelOpen = $state(false);
	let depictsYear = $state(''); // year the scan shows; pre-fills traced shapes
	let markers: Marker[] = [];
	let scanError = $state<string | null>(null);
	let scanBusy = $state<string | null>(null);
	/** set when a big JPEG 2000 sheet was decoded at a reduced resolution to fit the browser */
	let scanNote = $state<string | null>(null);
	// a georeferenced scan (GeoTIFF, or a world file): where it says it is, and in which coordinate system
	let scanGeo = $state<ScanGeo | null>(null);
	let crsText = $state('');
	let crsPaste = $state(false);

	// Two ways to align a scan: drag its four corners, or match pins (control
	// points) on the scan to the same spots on the map and fit the sheet to them.
	let alignMode = $state<'corners' | 'pins'>('corners');
	let pins = $state<Pin[]>([]);
	let pinSeq = $state(0);
	type FitChoice = 'auto' | FitKind | 'rigid';
	let fitChoice = $state<FitChoice>('auto');
	let pinMarkers: Marker[] = [];

	const activeSource = $derived.by(() => {
		if (scan) return { kind: 'image' as const, url: scan.url, corners: scan.corners };
		if (tileUrl) return { kind: 'xyz' as const, url: tileUrl };
		return null;
	});

	function addOverlayTo(m: MLMap, before?: string) {
		if (m.getLayer('overlay')) m.removeLayer('overlay');
		if (m.getSource('overlay')) m.removeSource('overlay');
		const src = activeSource;
		if (!src) return;
		if (src.kind === 'image') m.addSource('overlay', { type: 'image', url: src.url, coordinates: src.corners });
		else m.addSource('overlay', { type: 'raster', tiles: [src.url], tileSize: 256 });
		m.addLayer({ id: 'overlay', type: 'raster', source: 'overlay', paint: { 'raster-opacity': opacity, 'raster-fade-duration': 0 } }, before);
		if (m === map) applyOrder();
	}

	function applyOverlay() {
		if (!map || !ready) return;
		if (compare === 'swipe' && top) {
			if (map.getLayer('overlay')) map.removeLayer('overlay');
			if (map.getSource('overlay')) map.removeSource('overlay');
			if (top.isStyleLoaded()) addOverlayTo(top);
			else top.once('load', () => addOverlayTo(top!));
		} else {
			if (top?.getLayer('overlay')) top.removeLayer('overlay');
			if (top?.getSource('overlay')) top.removeSource('overlay');
			addOverlayTo(map, 'snapshot-district-fill');
		}
		applyOpacity();
	}

	function applyOpacity() {
		const m = compare === 'swipe' ? top : map;
		if (m?.getLayer('overlay')) m.setPaintProperty('overlay', 'raster-opacity', overlayHidden || scanOff ? 0 : compare === 'swipe' ? 1 : opacity);
	}

	function ensureTop() {
		if (top || !maplibre || !map) return;
		top = new maplibre.Map({
			container: topEl,
			style: { version: 8, sources: {}, layers: [] },
			center: map.getCenter(),
			zoom: map.getZoom(),
			bearing: map.getBearing(),
			interactive: false,
			attributionControl: false
		});
	}

	function setCorners(c: Corners) {
		if (!scan) return;
		scan.corners = c;
		scanAligned = true;
		(map?.getSource('overlay') as ImageSource | undefined)?.setCoordinates(c);
		(top?.getSource('overlay') as ImageSource | undefined)?.setCoordinates(c);
	}

	function placeMarkers() {
		markers.forEach((m) => m.remove());
		markers = [];
		if (!scan || !aligning || alignMode !== 'corners' || !map || !maplibre) return;
		const mk = (cls: string, title: string) => {
			const el = document.createElement('div');
			el.className = `handle ${cls}`;
			el.title = title;
			return el;
		};
		scan.corners.forEach((c, i) => {
			const m = new maplibre!.Marker({ element: mk('corner', ['top-left', 'top-right', 'bottom-right', 'bottom-left'][i]), draggable: true })
				.setLngLat(c)
				.addTo(map!);
			m.on('drag', () => {
				const ll = m.getLngLat();
				const next = scan!.corners.map((x) => [...x]) as Corners;
				next[i] = [ll.lng, ll.lat];
				setCorners(next);
				markers[4]?.setLngLat(centroid(next));
				markers[5]?.setLngLat(turnHandleAt(next));
			});
			markers.push(m);
		});
		const centre = new maplibre.Marker({ element: mk('move', 'Drag to move the whole sheet'), draggable: true })
			.setLngLat(centroid(scan.corners))
			.addTo(map);
		let last = centre.getLngLat();
		centre.on('dragstart', () => (last = centre.getLngLat()));
		centre.on('drag', () => {
			const ll = centre.getLngLat();
			const dx = ll.lng - last.lng;
			const dy = ll.lat - last.lat;
			last = ll;
			const next = scan!.corners.map(([x, y]) => [x + dx, y + dy]) as Corners;
			setCorners(next);
			next.forEach((c, i) => markers[i].setLngLat(c));
			markers[5]?.setLngLat(turnHandleAt(next));
		});
		markers.push(centre);
		// ⟳ above the top edge: drag it round to turn the sheet about its middle (Shift: 15° steps)
		const turn = new maplibre.Marker({ element: mk('turn', 'Drag to turn the sheet (Shift: in 15° steps)'), draggable: true })
			.setLngLat(turnHandleAt(scan.corners))
			.addTo(map);
		turn.getElement().textContent = '⟳';
		let from: Corners = scan.corners;
		let a0 = 0;
		let angle0 = 0;
		const bearingTo = (ll: { lng: number; lat: number }, q: Corners) => {
			const c = toMerc(centroid(q));
			const p = toMerc([ll.lng, ll.lat]);
			return (Math.atan2(p[1] - c[1], p[0] - c[0]) * 180) / Math.PI;
		};
		turn.on('dragstart', () => {
			from = $state.snapshot(scan!.corners) as Corners;
			a0 = bearingTo(turn.getLngLat(), from);
			angle0 = sheetAngle(from);
		});
		turn.on('drag', () => {
			let d = bearingTo(turn.getLngLat(), from) - a0;
			if (shiftHeld) d = Math.round((angle0 + d) / 15) * 15 - angle0;
			const next = turned(from, d) as Corners;
			setCorners(next);
			next.forEach((c, i) => markers[i].setLngLat(c));
			markers[4]?.setLngLat(centroid(next));
		});
		turn.on('dragend', () => turn.setLngLat(turnHandleAt(scan!.corners)));
		markers.push(turn);
	}

	// ---------------------------------------------------------------- picking a sheet on the map
	// Ctrl-click (⌘-click on a Mac) a placed sheet to open it; while the key is held the sheet under
	// the pointer is outlined and named. On a phone, a long press offers it.
	/** the placed sheet showing at a spot: the top one in the layer order, seen through cut-out holes */
	function sheetAt(ll: [number, number]): Sheet | null {
		for (const r of layerRows) {
			if ((r.kind !== 'sheet' && r.kind !== 'open') || !layerShown(r)) continue;
			const s = book.find((x) => x.id === r.id);
			if (!s) continue;
			const a = s.id === current ? alignmentNow() : s.alignment;
			if (!a || (s.id !== current && !showBook)) continue;
			const p = worldToSheet(ll, a.corners as Quad, a.width, a.height);
			if (!p) continue;
			if (a.masks?.some((m) => inRing(p, m))) continue;
			return s;
		}
		return null;
	}
	/** the sheet a held Ctrl / ⌘ would open, and where the pointer is (for its label) */
	let hoverSheet = $state<{ id: number; name: string; x: number; y: number } | null>(null);
	/** a long press on a phone: the sheet it offers */
	let pressSheet = $state<{ id: number; name: string; x: number; y: number } | null>(null);
	let lastPointer: { x: number; y: number } | null = null;
	const canPick = () => !vitroOpen && book.length > 1;
	/** a plain click with the hand opens a sheet too, while sheets are what's being worked on */
	const plainPick = () => !vitroOpen && s.tool === 'pan' && showBook && book.length > (scan ? 1 : 0) && (aligning || (!scan && desk.isOpen('wb-sheets')));
	/** the sheet a click there opens: not the open one, nor (unless Ctrl is held) one that's over it there */
	function sheetToPick(pt: { x: number; y: number }, held: boolean): Sheet | null {
		if (!map || !(held ? canPick() : plainPick())) return null;
		const ll = map.unproject([pt.x, pt.y]).toArray() as [number, number];
		if (!held && scan && worldToSheet(ll, scan.corners as Quad, scan.width, scan.height)) return null;
		const at = sheetAt(ll);
		return at && at.id !== current ? at : null;
	}
	function hoverAt(pt: { x: number; y: number } | null, held: boolean) {
		const s = pt && sheetToPick(pt, held);
		if (!s && !hoverSheet) return;
		hoverSheet = s ? { id: s.id, name: s.name, x: pt!.x, y: pt!.y } : null;
		const src = map?.getSource('sheet-hover') as GeoJSONSource | undefined;
		if (!src) return;
		const a = hoverSheet ? book.find((b) => b.id === hoverSheet!.id)?.alignment : null;
		src.setData(
			a
				? { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [outlineOf(a.corners as Quad, a.width, a.height)] } }
				: { type: 'FeatureCollection', features: [] }
		);
	}
	function pickSheet(id: number) {
		hoverAt(null, false);
		pressSheet = null;
		openSheet(id);
	}

	/** Shift held down (a marker's drag doesn't say) */
	let shiftHeld = false;

	/** where the turn handle sits: above the middle of the sheet's top edge */
	function turnHandleAt(q: Corners): [number, number] {
		const [tl, tr, , bl] = q.map((c) => toMerc(c));
		const mid = [(tl[0] + tr[0]) / 2, (tl[1] + tr[1]) / 2];
		// "up" the sheet: from the bottom-left corner towards the top-left, a sixth of its height on
		const up = [tl[0] - bl[0], tl[1] - bl[1]];
		return fromMerc([mid[0] + up[0] / 6, mid[1] + up[1] / 6]);
	}

	/** turn the open sheet by `deg` degrees clockwise, about its middle */
	function turnSheet(deg: number) {
		if (!scan) return;
		setCorners(turned($state.snapshot(scan.corners) as Corners, deg) as Corners);
		placeMarkers();
	}
	/** the open sheet's turn (clockwise, -180 to 180), and typing one in */
	const sheetTurn = $derived(scan ? sheetAngle(scan.corners as Corners) : 0);
	function setTurn(v: string) {
		const want = Number(v.replace(',', '.'));
		if (!Number.isFinite(want) || !scan) return;
		turnSheet(want - sheetTurn);
	}

	/** Rotate / scale the sheet about its centre (fine adjustments). */
	function transform(rotateDeg: number, scale: number) {
		if (!scan) return;
		if (rotateDeg) return turnSheet(rotateDeg);
		// on the ground, not on screen: the map may be tilted
		const at = scan.corners.map((c) => maplibre!.MercatorCoordinate.fromLngLat(c as [number, number]));
		const mx = at.reduce((t, p) => t + p.x, 0) / 4;
		const my = at.reduce((t, p) => t + p.y, 0) / 4;
		const next = at.map((p) => {
			const r = new maplibre!.MercatorCoordinate(mx + (p.x - mx) * scale, my + (p.y - my) * scale).toLngLat();
			return [r.lng, r.lat];
		}) as Corners;
		setCorners(next);
		placeMarkers();
	}

	// ---------------------------------------------------------------- the book: several sheets, one at a time
	// Open a whole Sanborn volume (or any set of sheets): each is aligned in turn, and the ones done
	// stay on the map, small, to line the next one up against. Export writes them all out as world
	// files (Web Mercator), alignment files and an index of the sheets: for QGIS, or for picking the
	// book up here again. Like a single scan, nothing leaves the browser.
	let book = $state<Sheet[]>([]);
	let sheetSeq = 0;
	/** the sheet that's `scan` */
	let current = $state<number | null>(null);
	/** the open sheet has been placed (pins, corners, georeferencing), not just dropped in the view */
	let scanAligned = $state(false);
	let showBook = $state(true);
	let bookImages = $state(true);
	let bookBusy = $state<string | null>(null);
	let bookNote = $state<string | null>(null);
	const alignedCount = $derived(book.filter((s) => (s.id === current ? scanAligned : s.aligned)).length);

	async function openScan(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const picked = [...(input.files ?? [])];
		// so choosing the same file again opens it again
		input.value = '';
		await openFiles(picked);
	}

	/** A saved base layer's sheets (/workbench?layer=…): its kept scans, with their alignments, as a book. */
	let savedLayer = $state('');
	/** the saved base layer these sheets were opened from, or saved to: changes can be saved back to it */
	let origin = $state<{ id: string; title: string } | null>(null);
	/** the small copies still being fetched or made, to say so */
	let previewing = $state<{ done: number; of: number } | null>(null);
	/** A scan, fetched if it's still on the server. */
	async function scanFile(sheet: Sheet): Promise<File> {
		if (sheet.file) return sheet.file;
		if (!sheet.saved?.original_path) throw new Error('its scan wasn\'t kept');
		return new File([await layerFile(env.PUBLIC_SUPABASE_URL ?? '', sheet.saved.original_path)], sheet.name);
	}
	/**
	 * All its sheets go on the map at once as small copies, where they were placed: click one to open it
	 * at full size and adjust it. The scans themselves are only fetched as they're opened.
	 */
	async function openSavedLayer(id: string) {
		if (book.length && !closeBook()) return;
		scanError = null;
		scanBusy = 'Fetching the saved sheets…';
		try {
			const r = await fetch(`/api/layers?layer=${encodeURIComponent(id)}`);
			if (!r.ok) throw new Error('That layer is gone.');
			const j = (await r.json()) as {
				layer: { title: string; from_year: number | null };
				sheets: { name: string; alignment: Record<string, unknown> | null; max_zoom: number; original_path: string | null; original_bytes: number | null; preview: string | null }[];
			};
			const kept = j.sheets.filter((s) => s.original_path && readAlignment(s.alignment));
			if (!kept.length) throw new Error(`“${j.layer.title}” has no kept scans to open (they weren't kept when it was saved).`);
			const small = new Map<number, string>();
			const added = kept.map((k): Sheet => {
				const alignment = readAlignment(k.alignment)!;
				const raw = k.alignment!;
				const sheet: Sheet = {
					id: ++sheetSeq,
					name: k.name,
					file: null,
					saved: { layer: id, alignment, max_zoom: k.max_zoom, original_path: k.original_path, original_bytes: k.original_bytes },
					world: null,
					prj: null,
					alignment,
					geo: null,
					thumb: null,
					aligned: true,
					parent: null,
					crop: isRect(raw.crop) ? raw.crop : null,
					cropOutline: isOutline(raw.crop_outline) ? raw.crop_outline : null
				};
				if (k.preview) small.set(sheet.id, k.preview);
				return sheet;
			});
			for (const [i, k] of kept.entries()) if (typeof k.alignment!.crop_of === 'string') added[i].parent = added.find((b) => b.name === k.alignment!.crop_of)?.id ?? null;
			book.push(...added);
			addLayerKeys(added.map((a) => sheetKey(a.id)));
			savedLayer = id;
			origin = { id, title: j.layer.title };
			if (j.layer.from_year) {
				depictsYear = String(j.layer.from_year);
				setYear(j.layer.from_year);
			}
			const xs = added.flatMap((a) => a.alignment!.corners.map((c) => c[0]));
			const ys = added.flatMap((a) => a.alignment!.corners.map((c) => c[1]));
			s.work('wb-sheets');
			await tick();
			map?.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: clearOf('wb-sheets'), duration: 0 });
			const missing = j.sheets.length - kept.length;
			bookNote = missing ? `${missing} more sheet${missing === 1 ? ' has' : 's have'} no scan kept, so ${missing === 1 ? "it isn't" : "they aren't"} here.` : null;
			// only one: that's the one to work on
			if (added.length === 1) {
				scanBusy = null;
				await openSheet(added[0].id);
			} else void previewPlaced(added, small);
		} catch (err) {
			scanError = `Couldn't open the saved layer: ${(err as Error).message}`;
		} finally {
			scanBusy = null;
		}
	}
	/** The room to leave round what's brought into view, so a window isn't over it: a phone's covers the
	 *  bottom (with the tools above it), a computer's usually one side. */
	function clearOf(id: string) {
		const pad = { top: 40, bottom: 40, left: 40, right: 40 };
		const win = focus ? null : document.getElementById(`win-${id}`)?.getBoundingClientRect();
		if (!win) return pad;
		const at = mapEl.getBoundingClientRect();
		if (narrow) {
			const under = at.bottom - win.top + 70;
			if (under < at.height - 120) pad.bottom = under;
		} else if (win.right - at.left < at.width / 2) pad.left = win.right - at.left + 20;
		else if (at.right - win.left < at.width / 2) pad.right = at.right - win.left + 20;
		return pad;
	}
	/** Take every sheet off the map. False: they were kept after all. */
	function closeBook(): boolean {
		const lost = origin ? changes.length : alignedCount;
		if (lost && !confirm(origin ? `Close “${origin.title}”? ${lost} changed sheet${lost === 1 ? " isn't" : "s aren't"} saved.` : `Take the ${book.length} sheets off the map? Their alignment is lost unless you saved it.`)) return false;
		closeScan();
		for (const b of book) if (b.thumb) URL.revokeObjectURL(b.thumb);
		book = [];
		hiddenSheets = [];
		origin = null;
		savedLayer = '';
		bookNote = null;
		desk.close('wb-align');
		return true;
	}

	// ---- saving changes back to the layer the sheets came from
	const asSaved = (b: Sheet, a: Alignment): Alignment => ({ ...a, file: b.name, ...cropFields(b, book) });
	/** the sheets moved, cut or added since */
	const changes = $derived.by((): (SheetToSave & { id: number })[] => {
		if (!origin) return [];
		return book.flatMap((b) => {
			const open = b.id === current;
			const a = open ? alignmentNow() : b.alignment;
			// (one saved in another layer is all new to this one)
			const at = b.saved?.layer === origin!.id ? b.saved : null;
			if (!a || !(open ? scanAligned : b.aligned) || (at && sameAlignment(a, at.alignment))) return [];
			const kept = at?.original_path ? { original_path: at.original_path, original_bytes: at.original_bytes } : undefined;
			return [{ id: b.id, name: b.name, file: b.file, load: () => scanFile(b), alignment: asSaved(b, a), top: at?.max_zoom ?? undefined, kept }];
		});
	});
	const changedIds = $derived(new Set(changes.map((c) => c.id)));
	/** a sheet is on the server, as this: that's what it's compared with from here on */
	function sheetSaved(name: string, as: SavedAs) {
		const b = book.find((x) => x.name === name);
		if (b && origin?.id === as.layer) b.saved = as;
	}
	/** a layer the sheets were saved to as a whole becomes the one their changes go to */
	function savedTo(layer: string, title: string) {
		origin = { id: layer, title };
	}
	// the saved layers there are to open
	let savedLayers = $state<{ id: string; title: string; from_year: number | null }[] | null>(null);
	$effect(() => {
		if (!desk.isOpen('wb-sheets') || book.length || !can('manage_layers')) return;
		void browserClient()
			.from('base_layers')
			.select('id, title, from_year')
			.eq('source_type', 'stored')
			.order('sort')
			.then(({ data }) => (savedLayers = data));
	});

	async function openFiles(picked: File[]) {
		if (!picked.length || !map) return;
		scanError = null;
		bookNote = null;
		try {
			// zips, images picked with their world files and .prj, a book's export
			if (picked.length > 1 || /\.zip$/i.test(picked[0].name)) scanBusy = 'Unpacking…';
			const { sets, note } = await gatherScanSets(picked).finally(() => (scanBusy = null));
			const added: Sheet[] = sets.map((s) => ({
				id: ++sheetSeq,
				name: s.image.name,
				file: s.image,
				saved: null,
				world: s.world,
				prj: s.prj,
				alignment: readAlignment(s.alignment),
				geo: null,
				thumb: null,
				aligned: false,
				parent: null,
				// a sub-map from an exported book: where it was cut from (its parent is linked below)
				crop: Array.isArray(s.alignment?.crop) && s.alignment.crop.length === 4 ? (s.alignment.crop as Rect) : null,
				cropOutline: isOutline(s.alignment?.crop_outline) ? s.alignment.crop_outline : null
			}));
			for (const a of added) a.aligned = !!a.alignment?.aligned;
			const fresh = added.filter((a) => !book.some((b) => b.name === a.name));
			book.push(...fresh);
			for (const [i, a] of fresh.entries()) {
				const of = sets.find((x) => x.image.name === a.name)?.alignment?.crop_of;
				if (typeof of === 'string') fresh[i].parent = book.find((b) => b.name === of)?.id ?? null;
			}
			addLayerKeys(fresh.map((a) => sheetKey(a.id)));
			void previewPlaced(fresh);
			const notes = [note, fresh.length < added.length ? `${added.length - fresh.length} already in the book.` : null].filter(Boolean).join(' ') || null;
			if (!scan && fresh.length) await openSheet(fresh[0].id, notes);
			else bookNote = [fresh.length ? `${fresh.length} sheet${fresh.length === 1 ? '' : 's'} added to the book.` : null, notes].filter(Boolean).join(' ');
		} catch (err) {
			scanError = `Couldn't open that: ${(err as Error).message}`;
		}
	}

	/**
	 * Make a sheet of the book the one on the map: decoded, and placed where it was left, or by its
	 * alignment file, or by its georeferencing, or in the middle of the view.
	 */
	let opening = false;
	async function openSheet(id: number, note: string | null = null) {
		const sheet = book.find((s) => s.id === id);
		if (!sheet || !map || id === current || opening) return;
		opening = true;
		if (scan) await stashSheet();
		scanError = null;
		scanNote = null;
		scanGeo = null;
		crsPaste = false;
		try {
			if (!sheet.file) scanBusy = `Fetching ${sheet.name}…`;
			const file = await scanFile(sheet).finally(() => (scanBusy = null));
			const notes: string[] = note ? [note] : [];
			let image: Blob = file;
			let full: { fullWidth: number; fullHeight: number } | null = null;
			let geo: Georef | null = null;
			if (await isTiff(file)) {
				// TIFF / GeoTIFF: decoded here, in a worker, with its georeferencing
				scanBusy = `Reading ${file.name}…`;
				const t = await decodeTiff(file).finally(() => (scanBusy = null));
				image = t.blob;
				full = t;
				if (t.width < t.fullWidth)
					notes.push(`Shown at ${t.width.toLocaleString()} × ${t.height.toLocaleString()} px (the image is ${t.fullWidth.toLocaleString()} × ${t.fullHeight.toLocaleString()}): as much as this browser can draw.`);
				if (t.geo) geo = { transform: t.geo.transform, epsg: t.geo.epsg, prj: sheet.prj, citation: t.geo.citation, from: 'GeoTIFF' };
			} else if (await isJpeg2000(file)) {
				// JPEG 2000 (the Library of Congress's Sanborn sheets): decoded here, in a worker
				scanBusy = `Decoding ${file.name}…`;
				const t = await decodeJpeg2000(file).finally(() => (scanBusy = null));
				image = t.blob;
				full = t;
				if (t.width < t.fullWidth)
					notes.push(`Shown at ${t.width.toLocaleString()} × ${t.height.toLocaleString()} px (the sheet is ${t.fullWidth.toLocaleString()} × ${t.fullHeight.toLocaleString()}): as much as this browser can draw. Alignment files still match it on any device.`);
			}
			if (!geo && sheet.world) geo = { transform: worldTransform(sheet.world), epsg: null, prj: sheet.prj, citation: null, from: 'world file' };
			const url = URL.createObjectURL(image);
			const img = new Image();
			img.src = url;
			await img.decode();
			// Start at ~60% of the view, preserving the scan's aspect ratio on screen
			const { clientWidth: W, clientHeight: H } = map.getContainer();
			const w = Math.min(W * 0.6, (H * 0.6 * img.width) / img.height);
			const h = (w * img.height) / img.width;
			// (as seen from straight above: the map may still be tilted, and is laid flat once a scan is open)
			const mid = maplibre!.MercatorCoordinate.fromLngLat(map.getCenter());
			const px = 1 / (512 * 2 ** map.getZoom());
			const turn = (map.getBearing() * Math.PI) / 180;
			const ll = (x: number, y: number): [number, number] => {
				const p = new maplibre!.MercatorCoordinate(mid.x + (x * Math.cos(turn) - y * Math.sin(turn)) * px, mid.y + (x * Math.sin(turn) + y * Math.cos(turn)) * px).toLngLat();
				return [p.lng, p.lat];
			};
			let corners: Corners = [ll(-w / 2, -h / 2), ll(w / 2, -h / 2), ll(w / 2, h / 2), ll(-w / 2, h / 2)];
			// a sub-map not placed yet: in the middle of the view, at its parent sheet's scale and turn
			const par = sheet.parent != null ? book.find((x) => x.id === sheet.parent)?.alignment : null;
			if (!sheet.alignment && par?.aligned && sheet.crop) {
				const f = fit([[0, 0], [par.width, 0], [par.width, par.height], [0, par.height]], par.corners.map((c) => toMerc(c)), 'affine');
				if (f) {
					const pose = poseOf(f.m);
					const k = (sheet.crop[2] / img.width) * (par.width / par.full_width);
					const c = map.getCenter();
					corners = cornersFor({ m: placeAt([img.width / 2, img.height / 2], toMerc([c.lng, c.lat]), pose.s * k, pose.th) }, img.width, img.height) as Corners;
				}
			}
			tileUrl = '';
			// it opens to be lined up (or cut from, going through a book doing that)
			if (!cutting) s.work('wb-align');
			panelOpen = false;
			resetAlignment();
			current = id;
			scan = {
				name: file.name,
				url,
				baseUrl: url,
				width: img.width,
				height: img.height,
				fullWidth: full?.fullWidth ?? img.width,
				fullHeight: full?.fullHeight ?? img.height,
				corners
			};
			scanAligned = false;
			if (sheet.alignment) {
				// where it was left (or its alignment file); its georeferencing choices come back too
				applyAlignment(sheet.alignment);
				if (sheet.geo) scanGeo = sheet.geo;
				if (sheet.alignment.pins.length) alignMode = 'pins';
			} else if (geo) placeGeo(geo, { width: img.width, height: img.height, fullWidth: scan.fullWidth, fullHeight: scan.fullHeight });
			// an inset opened for the first time: its sheet's scale bar and north arrow come with it
			if (!sheet.alignment && copyParentMarks(true)) notes.push(parentMarksNote());
			scanNote = notes.join(' ') || null;
			if (!depictsYear || !sheet.alignment?.depicts) {
				const y = file.name.match(/(1[89]\d\d|20\d\d)/);
				if (y && !sheet.alignment?.depicts) {
					depictsYear = y[1];
					setYear(Number(y[1]));
				}
			}
		} catch (err) {
			scanError = `Couldn't open ${sheet.name}: ${(err as Error).message}`;
			// a sheet that can't be read is no use in the book
			if (!sheet.alignment && !sheet.thumb) book = book.filter((s) => s.id !== id);
		} finally {
			opening = false;
		}
	}

	/**
	 * Sheets that come placed (a saved layer, a book opened again) show on the map before they're
	 * opened, as small copies. `small`: the ones there are on the server. The rest are made here from
	 * the scans, a few at a time, and kept on the server for the next time if that's where the scan is.
	 */
	async function previewPlaced(sheets: Sheet[], small = new Map<number, string>()) {
		const todo = sheets.filter((x) => x.alignment?.aligned && !x.thumb);
		if (!todo.length) return;
		const base = env.PUBLIC_SUPABASE_URL ?? '';
		const run = (previewing = { done: 0, of: todo.length });
		let next = 0;
		const work = async () => {
			while (next < todo.length) {
				const { id } = todo[next++];
				// (out of the book meanwhile, or open already)
				const x = book.find((b) => b.id === id);
				try {
					if (!x || x.thumb || x.id === current) continue;
					const at = small.get(id);
					let copy = at ? await layerFile(base, at).catch(() => null) : null;
					if (!copy) {
						copy = await smallCopy(await scanFile(x));
						if (x.saved?.original_path && can('manage_layers')) void keepPreview(x.saved.original_path, copy);
					}
					const t = await thumbnail(copy, x.alignment!.masks ?? [], x.alignment!.width);
					const live = book.find((b) => b.id === id);
					if (live && !live.thumb && live.id !== current) live.thumb = t;
					else URL.revokeObjectURL(t);
				} catch {
					// not readable here: its outline shows, and why is said when it's opened
				} finally {
					run.done++;
					if (previewing) previewing = { ...run };
				}
			}
		};
		await Promise.all(Array.from({ length: small.size ? 6 : 2 }, work));
		previewing = null;
	}

	/** Put the open sheet back in the book: where it is now, and a small copy to show on the map. */
	async function stashSheet() {
		if (!scan) return;
		const sheet = book.find((s) => s.id === current);
		if (sheet) {
			sheet.alignment = alignmentNow();
			sheet.aligned = scanAligned;
			sheet.geo = scanGeo ? $state.snapshot(scanGeo) : null;
			const old = sheet.thumb;
			sheet.thumb = await thumbnail(scan.url).catch(() => null);
			if (old) URL.revokeObjectURL(old);
		}
		closeScan();
	}


	/** The next sheet still to align (after this one, round to the start), else simply the next. */
	function nextSheet() {
		const i = book.findIndex((s) => s.id === current);
		const after = [...book.slice(i + 1), ...book.slice(0, Math.max(0, i))];
		const next = after.find((s) => !s.aligned) ?? after[0];
		if (next) openSheet(next.id);
	}
	const nextUp = $derived.by(() => {
		const i = book.findIndex((s) => s.id === current);
		const after = [...book.slice(i + 1), ...book.slice(0, Math.max(0, i))];
		return after.find((s) => !s.aligned) ?? null;
	});

	function removeSheet(id: number) {
		const s = book.find((x) => x.id === id);
		if (!s) return;
		if (s.aligned && !confirm(`Take ${s.name} out of the book? Its alignment is lost unless you exported the book.`)) return;
		if (s.thumb) URL.revokeObjectURL(s.thumb);
		book = book.filter((x) => x.id !== id);
	}

	// the other sheets on the map, under the open one
	let bookOnMap = new Map<number, string>();
	function drawBook() {
		if (!map || !ready) return;
		const want = showBook && !vitroOpen ? book.filter((s) => s.thumb && s.alignment && s.aligned && s.id !== current) : [];
		for (const [id] of bookOnMap) {
			if (want.some((s) => s.id === id)) continue;
			if (map.getLayer(`book-${id}`)) map.removeLayer(`book-${id}`);
			if (map.getSource(`book-${id}`)) map.removeSource(`book-${id}`);
			bookOnMap.delete(id);
		}
		for (const s of want) {
			const src = map.getSource(`book-${s.id}`) as ImageSource | undefined;
			const coordinates = $state.snapshot(s.alignment!.corners) as Corners;
			if (src && bookOnMap.get(s.id) === s.thumb) src.setCoordinates(coordinates);
			else if (src) src.updateImage({ url: s.thumb!, coordinates });
			else {
				map.addSource(`book-${s.id}`, { type: 'image', url: s.thumb!, coordinates });
				map.addLayer(
					{ id: `book-${s.id}`, type: 'raster', source: `book-${s.id}`, paint: { 'raster-opacity': 0.55, 'raster-fade-duration': 0 } },
					map.getLayer('overlay') ? 'overlay' : 'snapshot-district-fill'
				);
			}
			bookOnMap.set(s.id, s.thumb!);
			map.setLayoutProperty(`book-${s.id}`, 'visibility', hiddenSheets.includes(s.id) ? 'none' : 'visible');
		}
		applyOrder();
	}

	/** The placed sheets whose pictures aren't here yet, as outlines. */
	function drawOutlines() {
		if (!map || !ready) return;
		const bare = showBook && !vitroOpen ? book.filter((b) => !b.thumb && b.aligned && b.alignment && b.id !== current && !hiddenSheets.includes(b.id)) : [];
		(map.getSource('book-lines') as GeoJSONSource | undefined)?.setData({
			type: 'FeatureCollection',
			features: bare.map((b) => ({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [outlineOf(b.alignment!.corners as Quad, b.alignment!.width, b.alignment!.height)] } }))
		});
	}

	/** The open sheet's alignment, as saved in alignment files and the book's export. */
	function alignmentNow(): Alignment | null {
		if (!scan) return null;
		return {
			decaynet_alignment: 1,
			file: scan.name,
			width: scan.width,
			height: scan.height,
			full_width: scan.fullWidth,
			full_height: scan.fullHeight,
			depicts: depictsYear || null,
			corners: $state.snapshot(scan.corners) as Corners,
			pins: pairs.map((p) => ({ image: [...p.img!] as XY, map: [...p.map!] as XY, ...(p.label ? { label: p.label } : {}) })),
			scale_bar: scaleBar.pts.length === 2 ? { image: $state.snapshot(scaleBar.pts) as [XY, XY], length: scaleBar.length, unit: scaleBar.unit } : null,
			north_arrow: north.length === 2 ? ($state.snapshot(north) as [XY, XY]) : null,
			aligned: scanAligned,
			...cropFields(book.find((s) => s.id === current), book),
			...(masks.length ? { masks: $state.snapshot(masks) as Outline[] } : {})
		};
	}

	/** Put the open sheet where an alignment says, with its pins, scale bar and north arrow. */
	function applyAlignment(a: Alignment, fly = true) {
		if (!scan) return;
		// pins are in the scan's pixels: a sheet opened at another resolution (a big JPEG 2000 on
		// another device) scales them to this one
		const sx = a.width > 0 ? scan.width / a.width : 1;
		const sy = a.height > 0 ? scan.height / a.height : 1;
		const px = (p: XY): XY => [p[0] * sx, p[1] * sy];
		resetAlignment();
		setCorners(a.corners);
		if (a.depicts) {
			depictsYear = a.depicts;
			if (/^\d{4}$/.test(a.depicts)) setYear(Number(a.depicts));
		}
		pins = a.pins.map((p, i) => ({ id: i + 1, img: px(p.image), map: p.map, label: p.label }));
		pinSeq = pins.length;
		if (a.scale_bar) scaleBar = { pts: a.scale_bar.image.map(px), length: a.scale_bar.length, unit: a.scale_bar.unit };
		if (a.north_arrow) north = a.north_arrow.map(px);
		if (a.masks?.length) masks = a.masks.map((o) => o.map(px));
		if (a.masks?.length) renderMasks();
		scanAligned = a.aligned;
		placeMarkers();
		if (fly) {
			const xs = a.corners.map((c) => c[0]);
			const ys = a.corners.map((c) => c[1]);
			map?.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: clearOf('wb-align'), duration: 0 });
		}
	}

	/** The whole book as a zip (see packBook): world files, alignment files, an index and, if asked, the scans. */
	async function exportBook() {
		if (!book.length || bookBusy) return;
		bookBusy = 'Packing…';
		try {
			const blob = await packBook(
				book.map((s) => ({
					name: s.name,
					scan: () => scanFile(s),
					alignment: s.id === current ? alignmentNow() : s.alignment,
					aligned: s.id === current ? scanAligned : s.aligned,
					world: s.world,
					prj: s.prj,
					crop: cropFields(s, book),
					isSub: s.parent != null || !!s.crop
				})),
				bookImages,
				(msg) => (bookBusy = msg)
			);
			saveBlob(blob, `${bookName(book.map((s) => s.name))}.zip`, 10_000);
			bookNote = `Exported ${book.length} sheet${book.length === 1 ? '' : 's'} (${alignedCount} placed).`;
		} catch (err) {
			scanError = `Couldn't export the book: ${(err as Error).message}`;
		} finally {
			bookBusy = null;
		}
	}

	// ---------------------------------------------------------------- sub-maps
	// A Sanborn sheet often carries an inset: a block from somewhere else, at its own scale and
	// turn. Cut it out (a box on the scan) and it becomes a sheet of its own in the book, aligned on
	// its own; on the sheet it came from it's blanked out, so it doesn't cover the wrong place.
	let masks = $state<Outline[]>([]);
	let cropDraft = $state<Outline | null>(null);
	/** cut out with a box, or a lasso (an inset that isn't a rectangle: a box and a triangle, say) */
	let cutShape = $state<'box' | 'lasso'>('box');
	let cropName = $state('');
	let cropBlank = $state(true);
	let cropBusy = $state(false);
	/** the sub-map just cut out, to offer "Align it now" */
	let lastSub = $state<number | null>(null);
	let maskSeq = 0;


	/** Show the open sheet with its cut-out parts blanked. */
	async function renderMasks() {
		const s = scan;
		if (!s) return;
		const base = s.baseUrl;
		const my = ++maskSeq;
		if (!masks.length) {
			if (s.url !== base) {
				URL.revokeObjectURL(s.url);
				s.url = base;
			}
			return;
		}
		const img = await loadImage(base);
		const c = document.createElement('canvas');
		c.width = s.width;
		c.height = s.height;
		const g = c.getContext('2d')!;
		g.drawImage(img, 0, 0, s.width, s.height);
		blankOut(g, masks);
		const blob = await pngOf(c);
		// another sheet opened, or the masks changed again, meanwhile
		if (my !== maskSeq || scan?.baseUrl !== base) return;
		if (scan.url !== base) URL.revokeObjectURL(scan.url);
		scan.url = URL.createObjectURL(blob);
	}

	function startCrop() {
		cropDraft = null;
		lastSub = null;
		scanTarget = scanTarget === 'crop' ? 'pin' : 'crop';
	}
	/** a box or lasso drawn on the scan: a sub-map */
	const scanDrawn = (o: Outline) => cutDrawn(o);

	function cutDrawn(o: Outline) {
		if (scanTarget !== 'crop' || !scan) return;
		cropDraft = o;
		scanTarget = 'pin';
		const stem = stemOf(scan.name);
		let n = book.filter((s) => s.parent === current).length + 1;
		while (book.some((s) => s.name === `${stem}-inset-${n}.png`)) n++;
		cropName = `${stem}-inset-${n}`;
	}
	/** Cut the box out of the open sheet as a sheet of its own, just after it in the book. */
	async function makeSubMap() {
		if (!scan || !cropDraft || current == null || cropBusy) return;
		cropBusy = true;
		try {
			const outline = $state.snapshot(cropDraft) as Outline;
			const [x, y, w, h] = boxAround(outline, scan.width, scan.height);
			const img = await loadImage(scan.baseUrl);
			const c = document.createElement('canvas');
			c.width = w;
			c.height = h;
			const g = c.getContext('2d')!;
			// only what's inside the outline; the rest of the box is see-through
			tracePath(g, outline, 1, -x, -y);
			g.clip();
			g.drawImage(img, x, y, w, h, 0, 0, w, h);
			const blob = await pngOf(c);
			let name = (cropName.trim() || `${stemOf(scan.name)}-inset`).replace(/[\\/:*?"<>|]+/g, '-').replace(/\.png$/i, '');
			if (book.some((s) => s.name === `${name}.png`)) {
				let k = 2;
				while (book.some((s) => s.name === `${name}-${k}.png`)) k++;
				name = `${name}-${k}`;
			}
			name += '.png';
			const kx = scan.fullWidth / scan.width;
			const ky = scan.fullHeight / scan.height;
			const parent = current;
			const sub: Sheet = {
				id: ++sheetSeq,
				name,
				file: new File([blob], name, { type: 'image/png' }),
				saved: null,
				world: null,
				prj: null,
				alignment: null,
				geo: null,
				thumb: null,
				aligned: false,
				parent,
				crop: [Math.round(x * kx), Math.round(y * ky), Math.round(w * kx), Math.round(h * ky)],
				cropOutline: outline.map(([u, v]) => [Math.round(u * kx * 10) / 10, Math.round(v * ky * 10) / 10] as XY)
			};
			// after the sheet and the sub-maps already cut from it; on the map, just above it
			let at = book.findIndex((s) => s.id === parent);
			while (at + 1 < book.length && book[at + 1].parent === parent) at++;
			book.splice(at + 1, 0, sub);
			addLayerKeys([sheetKey(sub.id)], sheetKey(parent), 'above');
			if (cropBlank) {
				masks = [...masks, outline];
				await renderMasks();
			}
			cropDraft = null;
			lastSub = sub.id;
			bookNote = `${name} is a sheet of its own now, after this one in the book.`;
		} catch (err) {
			scanError = `Couldn't cut that out: ${(err as Error).message}`;
		} finally {
			cropBusy = false;
		}
	}
	/**
	 * An inset's scale bar and north arrow, copied from the sheet it was cut out of (an inset seldom
	 * has its own; without them it can't be sized or turned). `quiet`: on first opening it (a
	 * note says so); otherwise from the button, replacing any it has.
	 */
	function copyParentMarks(quiet = false): boolean {
		const sheet = book.find((s) => s.id === current);
		const par = sheet?.parent != null ? book.find((b) => b.id === sheet.parent)?.alignment : null;
		if (!scan || !sheet?.crop || !par) return false;
		const m = inheritedMarks(par, sheet.crop, scan.width, scan.height);
		if (!m.scale_bar && !m.north_arrow) {
			if (!quiet) scanNote = 'The sheet this was cut from has no scale bar or north arrow marked yet.';
			return false;
		}
		if (m.scale_bar) scaleBar = { pts: m.scale_bar.image.map((p) => [...p] as XY), length: m.scale_bar.length, unit: m.scale_bar.unit };
		if (m.north_arrow) north = m.north_arrow.map((p) => [...p] as XY);
		// a sheet that's placed already gave the inset its scale and turn; otherwise these do
		if (!par.aligned && !pairs.length) {
			applyScale();
			applyNorth();
		}
		if (!quiet) scanNote = parentMarksNote();
		return true;
	}
	const parentMarksNote = () => {
		const of = book.find((b) => b.id === book.find((s) => s.id === current)?.parent)?.name ?? 'its sheet';
		return `Scale bar and north arrow copied from ${of} (under Match pins). If this inset has its own scale, mark it again.`;
	};
	/** the open sheet is an inset whose sheet has a scale bar or north arrow to copy */
	const canCopyMarks = $derived.by(() => {
		const sheet = book.find((s) => s.id === current);
		const par = sheet?.parent != null ? book.find((b) => b.id === sheet.parent)?.alignment : null;
		return !!(sheet?.crop && par && (par.scale_bar || par.north_arrow));
	});

	/** Show a blanked part of the sheet again (its sub-map stays in the book). */
	function unmask(i: number) {
		masks = masks.filter((_, k) => k !== i);
		renderMasks();
	}

	// ---------------------------------------------------------------- layer order
	// What's drawn over what: the existing shapes and each sheet of the book (the open one among
	// them, so it keeps its place), top first. The base map is always underneath, and the tools
	// (tracing, imports) always on top.
	let layerOrder = $state<string[]>(['shapes']);
	let hiddenSheets = $state<number[]>([]);
	const sheetKey = (id: number) => `sheet-${id}`;
	const layerRows = $derived.by((): LayerRow[] => {
		const rows = new Map<string, LayerRow>([['shapes', { key: 'shapes', label: 'Existing shapes', kind: 'shapes' }]]);
		if (tileUrl) rows.set('tiles', { key: 'tiles', label: 'Tile layer', kind: 'tiles' });
		for (const s of book)
			if (s.id === current || (s.alignment && s.aligned)) rows.set(sheetKey(s.id), { key: sheetKey(s.id), label: s.name, kind: s.id === current ? 'open' : 'sheet', id: s.id });
		const keys = [...layerOrder.filter((k) => rows.has(k)), ...[...rows.keys()].filter((k) => !layerOrder.includes(k))];
		return keys.map((k) => rows.get(k)!);
	});
	/** New sheets go just under `near` (the shapes), or just above it (a sub-map over its sheet). */
	function addLayerKeys(keys: string[], near = 'shapes', where: 'below' | 'above' = 'below') {
		const rest = layerOrder.filter((k) => !keys.includes(k));
		let i = rest.indexOf(near);
		if (i < 0) i = where === 'below' ? -1 : 0;
		const at = where === 'below' ? i + 1 : i;
		layerOrder = [...rest.slice(0, at), ...keys, ...rest.slice(at)];
	}
	/** Put the shown rows in a new order (keeping keys for sheets not shown now at the end). */
	function setRows(keys: string[]) {
		layerOrder = [...keys, ...layerOrder.filter((k) => !keys.includes(k))];
	}
	const layerShown = (r: LayerRow) =>
		r.kind === 'shapes' ? s.showShapes : r.kind === 'open' || r.kind === 'tiles' ? !scanOff : !hiddenSheets.includes(r.id!);
	function toggleLayer(r: LayerRow) {
		if (r.kind === 'shapes') s.showShapes = !s.showShapes;
		else if (r.kind === 'open' || r.kind === 'tiles') scanOff = !scanOff;
		else hiddenSheets = hiddenSheets.includes(r.id!) ? hiddenSheets.filter((x) => x !== r.id) : [...hiddenSheets, r.id!];
	}
	function layerIdsOf(key: string): string[] {
		if (key === 'shapes') return snapshotLayers('snapshot').map((l) => l.id);
		if (key === 'tiles') return ['overlay'];
		const id = Number(key.slice(6));
		return [id === current ? 'overlay' : `book-${id}`];
	}
	/** Stack the map's layers in the order of the list (each moved just under the tools' layers). */
	function applyOrder() {
		if (!map || !ready || !map.getLayer('import-fill')) return;
		// the bottom row first; each row's own layers keep their order (the shapes' are drawn bottom
		// up: districts, then buildings, then labels), so the last one moved ends up on top
		const rows = layerRows.map((r) => layerIdsOf(r.key).filter((id) => map!.getLayer(id)));
		for (const ids of rows.reverse()) for (const id of ids) map.moveLayer(id, 'import-fill');
		// the events' dots stay over them all
		for (const { id } of momentLayers('moments')) if (map.getLayer(id)) map.moveLayer(id, 'import-fill');
	}

	/** A georeferenced scan: work out its coordinate system (named, from its .prj, or guessed), then place it. */
	function placeGeo(geo: Georef, size: ScanSize) {
		let crs: Crs | null = null;
		let guessed = false;
		let problem: string | null = null;
		if (geo.epsg) {
			crs = crsFromEpsg(geo.epsg);
			if (!crs) problem = `It's in EPSG:${geo.epsg}${geo.citation ? ` (${geo.citation})` : ''}, which isn't built in. Paste its definition below (epsg.io/${geo.epsg} has it as PROJ.4 or WKT).`;
		}
		if (!crs && !problem && geo.prj) {
			crs = crsFromText(geo.prj);
			if (!crs) problem = 'Its .prj file couldn’t be read. Pick the coordinate system, or paste one below.';
		}
		if (!crs && !problem) {
			const c = map!.getCenter();
			crs = guessCrs(centreOf(geo.transform, size.fullWidth, size.fullHeight), [c.lng, c.lat]);
			guessed = !!crs;
			if (!crs) problem = `Its ${geo.from} doesn't say which coordinate system it's in, and none of the built-in ones put it near here. Pick one, or paste its definition.`;
		}
		scanGeo = { geo, size, crs, guessed, problem };
		if (crs) applyCrs(crs);
	}

	/** Place the scan by its georeferencing in this coordinate system: four corner pins, fitted like any others. */
	function applyCrs(crs: Crs) {
		if (!scanGeo || !scan || !map) return;
		const placed = georefPins(scanGeo.geo.transform, crs, scanGeo.size);
		if (!placed) {
			scanGeo = { ...scanGeo, crs, problem: `Those coordinates don't land on Earth in ${crs.label}: pick another coordinate system.` };
			return;
		}
		scanGeo = { ...scanGeo, crs, problem: null };
		clearPins();
		pins = placed.map((p, i) => ({ id: i + 1, img: p.img, map: p.map }));
		pinSeq = pins.length;
		fitChoice = 'affine';
		alignMode = 'pins';
		// placed already: nothing to line up
		desk.close('wb-align');
		const lngs = placed.map((p) => p.map[0]);
		const lats = placed.map((p) => p.map[1]);
		map.fitBounds(
			[
				[Math.min(...lngs), Math.min(...lats)],
				[Math.max(...lngs), Math.max(...lats)]
			],
			{ padding: 60, duration: 600, maxZoom: 19 }
		);
	}

	function chooseCrs(id: string) {
		if (!scanGeo) return;
		if (id === '') {
			crsPaste = true;
			return;
		}
		const c = CRS_PRESETS.find((x) => x.id === id) ?? (scanGeo.crs?.id === id ? scanGeo.crs : null);
		if (!c) return;
		crsPaste = false;
		scanGeo = { ...scanGeo, guessed: false };
		applyCrs(c);
	}

	function pasteCrs() {
		if (!scanGeo) return;
		const c = crsFromText(crsText, 'Pasted');
		if (!c) {
			scanGeo = { ...scanGeo, problem: 'That isn’t a coordinate system proj4 can read: paste an EPSG code Decaynet knows, a PROJ.4 string (+proj=…) or WKT.' };
			return;
		}
		crsPaste = false;
		crsText = '';
		scanGeo = { ...scanGeo, guessed: false };
		applyCrs(c);
	}

	/** "Remove scan": confirm when an alignment would be lost; in a book, the next sheet opens. */
	function removeScan() {
		const work = !!scan && (pins.length > 0 || scanAligned);
		if (work && !confirm(`Remove ${book.length > 1 ? `${scan!.name} from the book` : 'the scan from the map'}? Its alignment is lost unless you saved it.`)) return;
		const id = current;
		const next = nextUp;
		closeScan();
		const gone = book.find((s) => s.id === id);
		if (gone?.thumb) URL.revokeObjectURL(gone.thumb);
		book = book.filter((s) => s.id !== id);
		if (next && book.some((s) => s.id === next.id)) openSheet(next.id);
		else if (book.length) openSheet(book[0].id);
		tileUrl = '';
	}

	function closeScan() {
		if (scan) {
			URL.revokeObjectURL(scan.url);
			if (scan.baseUrl !== scan.url) URL.revokeObjectURL(scan.baseUrl);
		}
		scan = null;
		current = null;
		scanNote = null;
		scanGeo = null;
		markers.forEach((m) => m.remove());
		markers = [];
		turnMarker?.remove();
		turnMarker = null;
		resetAlignment();
	}

	// ---------------------------------------------------------------- pin alignment
	const pinning = $derived(aligning && alignMode === 'pins');
	const pairs = $derived(pins.filter((p) => p.img && p.map));

	// The sheet's scale bar and north arrow, drawn on the scan: with them one pin is enough (a street
	// corner you can name), and two pins are fitted at the bar's scale.
	let scaleBar = $state<ScaleBar>({ pts: [], length: null, unit: 'ft' });
	let north = $state<XY[]>([]);
	/** what a click on the scan does */
	let scanTarget = $state<'pin' | 'scale' | 'north' | 'crop'>('pin');
	let scaleInput = $state<HTMLInputElement | null>(null);
	/** One pin: the sheet turns (radians, clockwise) and, without a scale bar, scales about it. */
	let turnTh = $state(0);
	let oneScale = $state<number | null>(null);
	const metresPerPx = $derived.by(() => {
		if (scaleBar.pts.length !== 2 || !scaleBar.length || scaleBar.length <= 0) return null;
		const d = Math.hypot(scaleBar.pts[1][0] - scaleBar.pts[0][0], scaleBar.pts[1][1] - scaleBar.pts[0][1]);
		return d > 0 ? (scaleBar.length * SCALE_UNITS[scaleBar.unit]) / d : null;
	});
	const northTh = $derived(north.length === 2 ? northTurn(north[0], north[1]) : null);
	/** where on Earth the sheet is (for metres → Mercator) */
	const sheetLat = $derived(pairs[0]?.map?.[1] ?? (scan ? centroid(scan.corners)[1] : 0));

	type PinFitKind = FitKind | 'rigid' | 'one';
	const needPins = (k: PinFitKind) => (k === 'one' ? 1 : k === 'rigid' ? 2 : minPins(k));
	const fitKind = $derived.by((): PinFitKind => {
		if (fitChoice === 'rigid') return metresPerPx ? 'rigid' : 'similarity';
		if (fitChoice !== 'auto') return fitChoice;
		if (pairs.length >= 3) return 'affine';
		if (pairs.length === 2) return metresPerPx ? 'rigid' : 'similarity';
		return 'one';
	});
	const pinFit = $derived.by((): { kind: PinFitKind; m: Affine } | null => {
		const k = fitKind;
		if (pairs.length < needPins(k)) return null;
		if (k === 'one') {
			const p = pairs[0];
			const s = metresPerPx ? metresPerPx * mercPerMetre(p.map![1]) : oneScale;
			return s ? { kind: k, m: placeAt(p.img!, toMerc(p.map!), s, turnTh) } : null;
		}
		if (k === 'rigid') {
			const m = rigidFit(
				pairs.map((p) => p.img!),
				pairs.map((p) => toMerc(p.map!)),
				metresPerPx! * mercPerMetre(sheetLat)
			);
			return m ? { kind: k, m } : null;
		}
		return fit(
			pairs.map((p) => p.img!),
			pairs.map((p) => toMerc(p.map!)),
			k
		);
	});
	/**
	 * How far (metres) each pin's scan spot lands from its map spot under the current fit.
	 * Only meaningful once there are more pins than the fit needs (otherwise every pin is matched exactly).
	 */
	const residuals = $derived(
		new Map<number, number>(
			pinFit && pairs.length > needPins(pinFit.kind) ? pairs.map((p) => [p.id, metres(fromMerc(apply(pinFit.m, p.img!)), p.map!)]) : []
		)
	);
	const rms = $derived(residuals.size ? Math.sqrt([...residuals.values()].reduce((s, r) => s + r * r, 0) / residuals.size) : null);
	/** with 2+ pins and a north arrow: how far the pins' turn is from the arrow's (a check on both) */
	const northOff = $derived.by(() => {
		if (!pinFit || pinFit.kind === 'one' || northTh == null) return null;
		const d = ((((poseOf(pinFit.m).th - northTh) * 180) / Math.PI + 540) % 360) - 180;
		return Math.abs(d) >= 2 ? d : null;
	});
	const waitingImg = $derived(pins.find((p) => !p.img)?.id ?? null);
	const waitingMap = $derived(pins.find((p) => !p.map)?.id ?? null);
	/** Where the next tap goes while pinning: a pin's scan spot, or its map spot. */
	const pinStep = $derived.by((): { where: 'scan' | 'map'; id: number } => {
		if (waitingMap != null && pins.find((p) => p.id === waitingMap)?.img) return { where: 'map', id: waitingMap };
		if (waitingImg != null) return { where: 'scan', id: waitingImg };
		return { where: 'scan', id: pinSeq + 1 };
	});

	/** the scale bar and north arrow, drawn on the scan pane */
	const scanLines = $derived([
		...(scaleBar.pts.length ? [{ id: 'scale', kind: 'scale', label: metresPerPx ? `${scaleBar.length} ${scaleBar.unit}` : 'scale', pts: scaleBar.pts }] : []),
		...(north.length ? [{ id: 'north', kind: 'north', label: 'N', pts: north }] : [])
	]);
	const scanTip = $derived(
		scanTarget === 'scale'
			? scaleBar.pts.length === 1
				? 'Now the other end of the scale bar'
				: 'Click one end of the scale bar'
			: scanTarget === 'north'
				? north.length === 1
					? 'Now the head of the north arrow'
					: 'Click the tail of the north arrow'
				: scanTarget === 'crop'
					? cutShape === 'lasso'
						? 'Click its corners, or drag round it; click the first corner to close'
						: 'Drag a box round the part to cut out'
					: null
	);
	const scanBoxes = $derived([
		...masks.map((pts) => ({ pts, kind: 'mask' })),
		...(cropDraft ? [{ pts: cropDraft, kind: 'draft' }] : [])
	]);
	/** A click on the scan: a pin's spot, or a point of the scale bar or north arrow being drawn. */
	function scanClick(img: XY) {
		if (scanTarget === 'scale') {
			scaleBar.pts = scaleBar.pts.length >= 2 ? [img] : [...scaleBar.pts, img];
			if (scaleBar.pts.length === 2) {
				scanTarget = 'pin';
				panelOpen = true;
				tick().then(() => scaleInput?.focus());
				applyScale();
			}
			return;
		}
		if (scanTarget === 'north') {
			north = north.length >= 2 ? [img] : [...north, img];
			if (north.length === 2) {
				scanTarget = 'pin';
				applyNorth();
			}
			return;
		}
		addImgPin(img);
	}
	/** The sheet's move-turn-scale now (from its corners). */
	function sheetPose(): { s: number; th: number } | null {
		if (!scan) return null;
		const box: XY[] = [[0, 0], [scan.width, 0], [scan.width, scan.height], [0, scan.height]];
		const f = fit(box, scan.corners.map((c) => toMerc(c)), 'affine');
		return f ? poseOf(f.m) : null;
	}
	/** Turn and/or scale the sheet about its middle (before there are pins to do it about). */
	function reposeSheet(s: number | null, th: number | null) {
		if (!scan) return;
		const now = sheetPose();
		if (!now) return;
		const mid: XY = [scan.width / 2, scan.height / 2];
		const m = placeAt(mid, toMerc(centroid(scan.corners)), s ?? now.s, th ?? now.th);
		setCorners(cornersFor({ m }, scan.width, scan.height));
		placeMarkers();
	}
	/** The scale bar was drawn or its length changed: with no pins yet, size the sheet by it. */
	function applyScale() {
		if (metresPerPx && !pairs.length) reposeSheet(metresPerPx * mercPerMetre(sheetLat), null);
	}
	/** The north arrow was drawn: turn the sheet so it points north (about the pin, if there's one). */
	function applyNorth() {
		if (northTh == null) return;
		if (pinFit?.kind === 'one') turnTh = northTh;
		else if (!pairs.length) reposeSheet(null, northTh);
	}
	/** ⟲ ⟳ and Flip with one pin: turn the sheet about it. */
	function turnBy(deg: number) {
		turnTh += (deg * Math.PI) / 180;
	}
	function scaleBy(k: number) {
		if (oneScale) oneScale *= k;
	}
	function clearScaleBar() {
		scaleBar = { pts: [], length: null, unit: scaleBar.unit };
		if (scanTarget === 'scale') scanTarget = 'pin';
	}
	function clearNorth() {
		north = [];
		if (scanTarget === 'north') scanTarget = 'pin';
	}

	function addImgPin(img: XY) {
		const p = pins.find((x) => !x.img);
		if (p) p.img = img;
		else pins.push({ id: ++pinSeq, img, map: null });
	}
	function addMapPin(ll: XY) {
		const p = pins.find((x) => !x.map);
		if (p) {
			p.map = ll;
			p.label = undefined;
		} else pins.push({ id: ++pinSeq, img: null, map: ll });
	}
	function moveImgPin(id: number, img: XY) {
		const p = pins.find((x) => x.id === id);
		if (p) p.img = img;
	}
	function removePin(id: number) {
		pins = pins.filter((p) => p.id !== id);
		if (!pins.length) pinSeq = 0;
		if (crossPin === id) crossPin = null;
	}
	function clearPins() {
		pins = [];
		pinSeq = 0;
		oneScale = null;
		crossPin = null;
		clearCrossing();
	}
	/** A fresh sheet: no pins, scale bar or north arrow. */
	function resetAlignment() {
		clearPins();
		scaleBar = { pts: [], length: null, unit: scaleBar.unit };
		north = [];
		scanTarget = 'pin';
		turnTh = 0;
		fitChoice = 'auto';
		crossProblem = null;
		masks = [];
		cropDraft = null;
	}

	// ---------------------------------------------------------------- pin a street corner by name
	// "Broadway & 5th Ave": the wiki's own streets first (in the sheet's year, by any name they had),
	// then today's streets from OpenStreetMap for the ones not mapped here.
	let crossQ = $state('');
	let crossBusy = $state(false);
	let crossHits = $state<CrossingHit[]>([]);
	let crossProblem = $state<string | null>(null);
	/** what the last lookup made of each street, and how close they come if they don't meet */
	let crossSides = $state<CrossingLookup['sides']>(null);
	let crossNearest = $state<CrossingLookup['nearest']>(null);
	let crossLines = $state<GeoJSON.FeatureCollection | null>(null);
	/** the pin the lookup placed (choosing another of the hits moves it) */
	let crossPin = $state<number | null>(null);
	async function findCrossing(osm = false) {
		const q = crossQ.trim();
		if (!q || !map || crossBusy) return;
		crossBusy = true;
		crossProblem = null;
		try {
			const c = map.getCenter();
			const params = new URLSearchParams({ q, near: `${c.lng.toFixed(6)},${c.lat.toFixed(6)}` });
			if (/^\d{4}$/.test(depictsYear)) params.set('at', depictsYear);
			if (osm) params.set('osm', '1');
			const r = await fetch(`/api/crossing?${params}`);
			if (!r.ok) throw new Error(r.status === 401 ? 'Sign in again to look up street corners.' : `The lookup failed (${r.status}).`);
			const j = (await r.json()) as CrossingLookup;
			crossHits = j.hits;
			crossProblem = j.problem ?? null;
			crossSides = j.sides;
			crossNearest = j.nearest;
			crossLines = j.lines?.features.length ? j.lines : null;
			if (j.hits.length) useCrossing((osm && j.hits.find((h) => h.from !== 'wiki')) || j.hits[0], osm);
			else if (crossLines) {
				// nothing to pin: show what it did find, to click the corner by hand
				const pts = crossLines.features.flatMap((f) => (f.geometry as GeoJSON.MultiLineString).coordinates.flat());
				if (pts.length)
					map.fitBounds(
						[
							[Math.min(...pts.map((q) => q[0])), Math.min(...pts.map((q) => q[1]))],
							[Math.max(...pts.map((q) => q[0])), Math.max(...pts.map((q) => q[1]))]
						],
						{ padding: 60, maxZoom: 17, duration: 600 }
					);
			}
		} catch (err) {
			crossProblem = (err as Error).message;
		} finally {
			crossBusy = false;
		}
	}
	/** Put the lookup's pin on a hit (or the closest point): the pin waiting for its map spot, else a new one. */
	function useCrossing(h: { lon: number; lat: number; a: string; b: string }, keep = true) {
		if (!map) return;
		if (!(keep && crossPin != null && pins.some((x) => x.id === crossPin))) {
			const waiting = pins.find((x) => x.img && !x.map) ?? pins.find((x) => !x.map);
			if (waiting) crossPin = waiting.id;
			else {
				crossPin = ++pinSeq;
				pins.push({ id: crossPin, img: null, map: null });
			}
		}
		const p = pins.find((x) => x.id === crossPin);
		if (!p) return;
		p.map = [h.lon, h.lat];
		p.label = `${h.a} & ${h.b}`;
		placePins();
		map.flyTo({ center: [h.lon, h.lat], zoom: Math.max(map.getZoom(), 17), duration: 600 });
	}
	/** A suggested name in place of the one typed for that street, and look again. */
	function trySuggestion(i: 0 | 1, name: string) {
		const st = crossSides?.map((x) => x.typed) ?? [];
		st[i] = name;
		crossQ = `${st[0]} & ${st[1]}`;
		crossPin = null;
		findCrossing();
	}
	function clearCrossing() {
		crossHits = [];
		crossProblem = null;
		crossSides = null;
		crossNearest = null;
		crossLines = null;
	}
	// the streets the lookup found, on the map (a: amber, b: blue; today's dashed)
	function drawCrossLines() {
		if (!map || !ready) return;
		const fc = crossLines && pinning ? $state.snapshot(crossLines) : { type: 'FeatureCollection' as const, features: [] };
		const src = map.getSource('cross-lines') as GeoJSONSource | undefined;
		if (src) src.setData(fc);
		else {
			map.addSource('cross-lines', { type: 'geojson', data: fc });
			const paint: LineLayerSpecification['paint'] = { 'line-color': ['match', ['get', 'side'], 'a', '#f0a030', '#5fd0e8'], 'line-width': 4, 'line-opacity': 0.85 };
			map.addLayer({ id: 'cross-lines-wiki', type: 'line', source: 'cross-lines', filter: ['==', ['get', 'from'], 'wiki'], paint });
			map.addLayer({ id: 'cross-lines-osm', type: 'line', source: 'cross-lines', filter: ['==', ['get', 'from'], 'osm'], paint: { ...paint, 'line-dasharray': [2, 1] } });
		}
	}

	function placePins() {
		pinMarkers.forEach((m) => m.remove());
		pinMarkers = [];
		if (!pinning || !map || !maplibre) return;
		for (const p of pins) {
			if (!p.map) continue;
			const el = document.createElement('div');
			el.className = `handle pin${p.img ? '' : ' half'}`;
			el.textContent = String(p.id);
			el.title = `Pin ${p.id}${p.label ? ` (${p.label})` : ''}: drag to adjust`;
			const id = p.id;
			const m = new maplibre.Marker({ element: el, draggable: true }).setLngLat(p.map).addTo(map);
			m.on('drag', () => {
				const ll = m.getLngLat();
				const q = pins.find((x) => x.id === id);
				if (q) q.map = [+ll.lng.toFixed(7), +ll.lat.toFixed(7)];
			});
			pinMarkers.push(m);
		}
	}

	// One pin: a ⟳ handle on the map turns the sheet about it
	let turnMarker: Marker | null = null;
	let turnDragging = false;
	function placeTurnHandle() {
		if (turnDragging) return;
		turnMarker?.remove();
		turnMarker = null;
		const f = pinFit;
		if (!pinning || !f || f.kind !== 'one' || !map || !maplibre || !scan) return;
		const p = pairs[0];
		const pm = toMerc(p.map!);
		// "up" the sheet from the pin, a third of the sheet away
		const at = apply(f.m, [p.img![0], p.img![1] - 0.33 * Math.hypot(scan.width, scan.height)]);
		const el = document.createElement('div');
		el.className = 'handle turn';
		el.textContent = '⟳';
		el.title = `Drag to turn the sheet about pin ${p.id}`;
		const m = new maplibre.Marker({ element: el, draggable: true }).setLngLat(fromMerc(at)).addTo(map);
		const a0 = Math.atan2(at[1] - pm[1], at[0] - pm[0]);
		const th0 = turnTh;
		m.on('dragstart', () => (turnDragging = true));
		m.on('drag', () => {
			const ll = m.getLngLat();
			const q = toMerc([ll.lng, ll.lat]);
			turnTh = th0 + Math.atan2(q[1] - pm[1], q[0] - pm[0]) - a0;
		});
		m.on('dragend', () => {
			turnDragging = false;
			placeTurnHandle();
		});
		turnMarker = m;
	}

	/** Save the alignment to a small file so the same scan can be re-aligned instantly next time. */
	function exportAlignment() {
		const a = alignmentNow();
		if (!a || !scan) return;
		const blob = new Blob([JSON.stringify(a, null, 2)], { type: 'application/json' });
		const link = document.createElement('a');
		link.href = URL.createObjectURL(blob);
		link.download = `${stemOf(scan.name)}.alignment.json`;
		link.click();
		URL.revokeObjectURL(link.href);
	}

	async function importAlignment(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file || !scan) return;
		try {
			const j = JSON.parse(await file.text());
			const a = readAlignment(j && typeof j === 'object' ? (j.decaynet_book && Array.isArray(j.sheets) ? (j.sheets.find((s: { file?: string }) => s?.file === scan!.name) ?? null) : j) : null);
			if (!a) throw new Error('No corners for this scan in that file.');
			applyAlignment(a);
		} catch (err) {
			scanError = (err as Error).message;
		}
	}

	function useTiles() {
		const u = tileInput.trim();
		if (!/^https:\/\/.+\{z\}.+\{x\}.+\{y\}/.test(u)) {
			scanError = 'Tile URLs look like https://…/{z}/{x}/{y}.png';
			return;
		}
		closeScan();
		scanError = null;
		tileUrl = u;
	}

	// ---------------------------------------------------------------- drawing (trace + area)
	/** what's being drawn: the last drawing tool picked (it stays when another tool is, to look around) */
	let drawMode = $state<DrawMode>('polygon');
	$effect(() => {
		const t = s.tool;
		if (groupOf(t) !== 'draw') return;
		untrack(() => {
			// a shape being redrawn stays what it is
			if (redraw) s.tool = drawMode;
			else drawMode = t as DrawMode;
		});
	});
	let pts = $state<[number, number][]>([]);
	const effectiveMode = $derived(drawMode);
	const geometry = $derived.by((): GeoJSON.Geometry | null => {
		if (effectiveMode === 'point') return pts.length ? { type: 'Point', coordinates: pts[pts.length - 1] } : null;
		if (effectiveMode === 'line') return pts.length >= 2 ? { type: 'LineString', coordinates: pts } : null;
		return pts.length >= 3 ? { type: 'Polygon', coordinates: [[...pts, pts[0]]] } : null;
	});

	// ---------------------------------------------------------------- export (no page needed)
	// Drawn shapes can be downloaded or copied as GeoJSON instead of being saved to a page.
	let traceName = $state('');
	let traceKind = $state('building');
	let traceRole = $state('footprint');
	let kept = $state<GeoJSON.Feature[]>([]);
	function drawKept() {
		if (!map || !ready) return;
		(map.getSource('kept') as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: $state.snapshot(kept) as GeoJSON.Feature[] });
	}

	function snapshotVertices(): [number, number][] {
		// hidden shapes aren't snapped to (you hid them to draw something different)
		if (!s.showShapes) return [];
		const out: [number, number][] = [];
		const walk = (c: unknown): void => {
			if (Array.isArray(c) && typeof c[0] === 'number') out.push([c[0] as number, c[1] as number]);
			else if (Array.isArray(c)) c.forEach(walk);
		};
		for (const f of onMap()) if (f.geometry && 'coordinates' in f.geometry) walk(f.geometry.coordinates);
		return out;
	}

	// a kind or district type switched off: out of the selection too
	$effect(() => {
		const kinds = s.hiddenKinds;
		const types = s.hiddenDistrictTypes;
		untrack(() => {
			const off = (x: Picked) => kinds.includes(x.kind) || (x.kind === 'district' && types.length > 0 && !onMap().some((f) => String(f.properties?.id) === x.id));
			if (selected.some(off)) selected = selected.filter((x) => !off(x));
		});
	});

	function drawDraft() {
		if (!map || !ready) return;
		const feats: GeoJSON.Feature[] = pts.map((c) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: c }, properties: {} }));
		if (geometry && geometry.type !== 'Point') feats.unshift({ type: 'Feature', geometry, properties: {} });
		(map.getSource('draft') as GeoJSONSource).setData({ type: 'FeatureCollection', features: feats });
	}

	// How strongly the shape being drawn shows over the scan
	let shapeFill = $state(0.25);
	let shapeLine = $state(1);
	function applyShapeOpacity() {
		if (!map || !ready) return;
		map.setPaintProperty('draft-fill', 'fill-opacity', shapeFill);
		map.setPaintProperty('draft-line', 'line-opacity', shapeLine);
		map.setPaintProperty('draft-pt', 'circle-opacity', shapeLine);
		map.setPaintProperty('draft-pt', 'circle-stroke-opacity', shapeLine);
	}

	// Drag handle that moves the whole shape being drawn
	let shapeHandle: Marker | undefined;
	let movingShape = false;
	const ptsCentre = (p: [number, number][]): [number, number] => [p.reduce((a, c) => a + c[0], 0) / p.length, p.reduce((a, c) => a + c[1], 0) / p.length];
	function syncShapeHandle() {
		if (!map || !maplibre || !ready) return;
		if (!drawing || !pts.length) {
			shapeHandle?.remove();
			shapeHandle = undefined;
			return;
		}
		if (shapeHandle) {
			if (!movingShape) shapeHandle.setLngLat(ptsCentre(pts));
			return;
		}
		const el = document.createElement('div');
		el.className = 'handle move';
		el.title = 'Drag to move the whole shape';
		const h = new maplibre.Marker({ element: el, draggable: true }).setLngLat(ptsCentre(pts)).addTo(map);
		let start = h.getLngLat();
		let startPts = pts;
		h.on('dragstart', () => {
			movingShape = true;
			start = h.getLngLat();
			startPts = pts;
		});
		h.on('drag', () => {
			const ll = h.getLngLat();
			const dx = ll.lng - start.lng;
			const dy = ll.lat - start.lat;
			pts = startPts.map(([x, y]) => [+(x + dx).toFixed(7), +(y + dy).toFixed(7)]);
		});
		h.on('dragend', () => {
			movingShape = false;
			h.setLngLat(ptsCentre(pts));
		});
		shapeHandle = h;
	}

	// ---------------------------------------------------------------- area preview

	// ---------------------------------------------------------------- bulk selection
	// Shift-click a building to select it (Shift-drag selects a box); on a phone, the map's
	// Select button turns taps into selection. The selected pages can then be marked gone by a
	// year, or still standing in one, in one go.
	let selected = $state<Picked[]>([]);
	const boxMode = $derived(s.tool === 'box');
	let box = $state<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
	// a freehand area: everything whose middle is inside it (a highway corridor, a cleared block)
	const lassoMode = $derived(s.tool === 'lasso');
	let lasso = $state<{ x: number; y: number }[] | null>(null);
	/** the bulk form: what the selection gets, the year, the source it's cited to */
	const bulk = new BulkForm();
	const bulkYear = $derived(bulk.yearInput ?? (/^\d{4}$/.test(depictsYear) ? depictsYear : String(year)));

	/** Click/tap: toggle the building under the pointer. */
	function pickAt(x: number, y: number) {
		if (moving || !map) return;
		// hidden shapes can't be picked: the first pick shows them again
		if (!s.showShapes) return void (s.showShapes = true);
		const hit = hitAt(map, x, y);
		if (!hit) return;
		bulk.result = null;
		if (!selected.length) s.work('wb-select');
		selected = selected.some((x) => x.id === hit.id) ? selected.filter((x) => x.id !== hit.id) : [...selected, hit];
	}
	/** Add what's found (a box's or a lasso's worth) to the selection. */
	function addPicked(hits: Picked[]) {
		const have = new Set(selected.map((x) => x.id));
		bulk.result = null;
		if (!selected.length && hits.length) s.work('wb-select');
		selected = [...selected, ...hits.filter((h) => !have.has(h.id))];
	}
	/** Box: add everything inside it. */
	function pickBox(b: { x0: number; y0: number; x1: number; y1: number }) {
		if (moving || !map) return;
		addPicked(hitsIn(map, [Math.min(b.x0, b.x1), Math.min(b.y0, b.y1)], [Math.max(b.x0, b.x1), Math.max(b.y0, b.y1)]));
	}
	/** Lasso: add everything whose middle (as drawn now) is inside the outline. */
	function pickLasso(poly: { x: number; y: number }[]) {
		if (moving || !map || poly.length < 3) return;
		addPicked(hitsInLasso(map, poly));
	}
	function stopSelecting() {
		if (selecting) s.tool = 'pan';
	}
	/** After a bulk action: show what happened, reload the map, start a fresh selection. */
	function afterBulk() {
		bulk.busy = true;
		return async ({ result, update }: { result: { type: string; data?: Record<string, unknown> }; update: (o?: { reset?: boolean }) => Promise<void> }) => {
			await update({ reset: false });
			bulk.busy = false;
			if (result.type === 'success' && result.data?.bulk) {
				bulk.result = result.data.bulk as typeof bulk.result;
				const skippedIds = new Set(bulk.result!.skipped.map((x) => x.id));
				// keep the ones that were skipped selected, so they can be looked at
				selected = selected.filter((x) => skippedIds.has(x.id));
				// the year and note stay: the next buildings missing from the same aerial get the same
				saved();
			}
		};
	}
	let highlighted: string[] = [];
	function highlight(ids: string[]) {
		if (!map || !ready) return;
		for (const id of highlighted) map.setFeatureState({ source: 'snapshot', id }, { selected: false });
		for (const id of ids) map.setFeatureState({ source: 'snapshot', id }, { selected: true });
		highlighted = ids;
	}

	// ---------------------------------------------------------------- move & turn the selection
	// For a sheet that was aligned a little off: the selected shapes (as shown in this year), and
	// the storefronts and suites inside them, shift and turn to where they belong. They're changed
	// in place, not given a new version: they were always there. (Redraw makes a new version.)
	let moving = $state<Move | null>(null);
	let moveSpaces = $state(true);
	let moveBusy = $state(false);
	let moveResult = $state<{ shapes: number; pages: number; spaces: number } | null>(null);
	/** The selected shapes on the map, and (to preview what the server moves with them) the spaces inside them. */
	function movingFeatures(): GeoJSON.Feature[] {
		const ids = new Set(selected.map((x) => x.id));
		const own = onMap().filter((f) => ids.has(String(f.properties?.id)));
		if (!moveSpaces) return own;
		const rings = own.flatMap((f) => (f.geometry ? outerRings(f.geometry) : []));
		const spaces = onMap().filter((f) => {
			if (ids.has(String(f.properties?.id)) || f.properties?.kind !== 'space' || !f.geometry) return false;
			const v = vertices(f.geometry);
			return v.length > 0 && rings.some((r) => inRing(avg(v), r));
		});
		return [...own, ...spaces];
	}
	function startMove() {
		const v = featureVertices(movingFeatures());
		if (!v.length) return;
		const c = avg(v);
		moveResult = null;
		bulk.result = null;
		moving = { from: c, to: c, angle: 0 };
	}
	/** Nudge by metres (arrow keys) or turn by degrees (counter-clockwise positive). */
	function nudge(east: number, north: number) {
		if (moving) moving.to = nudged(moving, east, north);
	}
	function turn(deg: number) {
		if (moving) moving.angle = Math.round((moving.angle + deg) * 100) / 100;
	}
	function drawMoving() {
		if (!map || !ready) return;
		const src = map.getSource('moving') as GeoJSONSource | undefined;
		if (!src) return;
		if (!moving) return src.setData({ type: 'FeatureCollection', features: [] });
		const f = moveFn(moving);
		src.setData({
			type: 'FeatureCollection',
			features: movingFeatures().map((x) => ({ type: 'Feature', properties: {}, geometry: { ...x.geometry, coordinates: mapCoords((x.geometry as GeoJSON.Point).coordinates, f) } as GeoJSON.Geometry }))
		});
	}
	let moveHandle: Marker | undefined;
	let draggingMove = false;
	function syncMoveHandle() {
		if (!map || !maplibre || !ready) return;
		if (!moving) {
			moveHandle?.remove();
			moveHandle = undefined;
			return;
		}
		if (moveHandle) {
			if (!draggingMove) moveHandle.setLngLat(moving.to);
			return;
		}
		const el = document.createElement('div');
		el.className = 'handle move big';
		el.title = 'Drag to move the selected shapes';
		const h = new maplibre.Marker({ element: el, draggable: true }).setLngLat(moving.to).addTo(map);
		h.on('dragstart', () => (draggingMove = true));
		h.on('drag', () => {
			const ll = h.getLngLat();
			if (moving) moving.to = [ll.lng, ll.lat];
		});
		h.on('dragend', () => (draggingMove = false));
		moveHandle = h;
	}
	function afterMove() {
		moveBusy = true;
		return async ({ result, update }: { result: { type: string; data?: Record<string, unknown> }; update: (o?: { reset?: boolean }) => Promise<void> }) => {
			await update({ reset: false });
			moveBusy = false;
			if (result.type === 'success' && result.data?.moved) {
				moveResult = result.data.moved as typeof moveResult;
				moving = null;
				saved();
			}
		};
	}

	// ---------------------------------------------------------------- redraw from a year
	// One selected page: its shape as shown goes into Trace to be reshaped; saving ends the old
	// shape at the year and starts this one (a renovation, or a better map from then on).
	let redraw = $state<{ id: string; name: string; slug: string } | null>(null);
	let redrawAt = $state('');
	let redrawBusy = $state(false);
	let pickedCorner = $state<number | null>(null);
	function startRedraw() {
		const x = selected[0];
		if (!x) return;
		const feats = onMap().filter((f) => String(f.properties?.id) === x.id && f.geometry);
		const g =
			feats.find((f) => /Polygon/.test(f.geometry!.type))?.geometry ??
			feats.find((f) => /LineString/.test(f.geometry!.type))?.geometry ??
			feats[0]?.geometry;
		let start: LL[] = [];
		if (g?.type === 'Polygon' || g?.type === 'MultiPolygon') {
			drawMode = 'polygon';
			// a several-part outline starts from its biggest part
			const ring = outerRings(g).sort((a, b) => b.length - a.length)[0] ?? [];
			start = ring.slice(0, -1);
		} else if (g?.type === 'LineString' || g?.type === 'MultiLineString') {
			drawMode = 'line';
			start = g.type === 'LineString' ? (g.coordinates as LL[]) : ((g.coordinates[0] ?? []) as LL[]);
		} else if (g?.type === 'Point') {
			drawMode = 'point';
			start = [g.coordinates as LL];
		}
		redraw = { id: x.id, name: x.name, slug: x.slug };
		redrawAt = bulkYear;
		pickedCorner = null;
		selected = [];
		bulk.result = null;
		pts = start.map(([a, b]) => [a, b]);
		s.use(drawMode);
		desk.close('wb-select');
		s.work('wb-redraw');
	}
	function removeCorner() {
		if (pickedCorner == null) return;
		const min = effectiveMode === 'polygon' ? 3 : effectiveMode === 'line' ? 2 : 1;
		if (pts.length <= min) return;
		pts = pts.filter((_, i) => i !== pickedCorner);
		pickedCorner = null;
	}
	function cancelRedraw() {
		redraw = null;
		pickedCorner = null;
		pts = [];
		desk.close('wb-redraw');
		if (drawing) s.tool = 'pan';
	}
	/** A click while redrawing adds a corner on the nearest side, not at the end. */
	function insertCorner(c: LL, at: { x: number; y: number }) {
		if (!map || effectiveMode === 'point' || pts.length < 2) return void (pts = effectiveMode === 'point' ? [c] : [...pts, c]);
		const scr = pts.map((p) => map!.project(p));
		const n = effectiveMode === 'polygon' ? scr.length : scr.length - 1;
		let best = Infinity;
		let after = pts.length - 1;
		for (let i = 0; i < n; i++) {
			const a = scr[i];
			const b = scr[(i + 1) % scr.length];
			const [dx, dy] = [b.x - a.x, b.y - a.y];
			const t = Math.max(0, Math.min(1, ((at.x - a.x) * dx + (at.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
			const d = Math.hypot(a.x + t * dx - at.x, a.y + t * dy - at.y);
			if (d < best) {
				best = d;
				after = i;
			}
		}
		pts = [...pts.slice(0, after + 1), c, ...pts.slice(after + 1)];
		pickedCorner = after + 1;
	}
	// a handle on each corner while redrawing: drag to reshape, tap to pick (then Remove corner)
	let cornerMarkers: Marker[] = [];
	let draggingCorner = -1;
	function syncCornerHandles() {
		if (!map || !maplibre || !ready) return;
		const want = redraw ? pts.length : 0;
		if (cornerMarkers.length !== want) {
			cornerMarkers.forEach((m) => m.remove());
			cornerMarkers = [];
			for (let i = 0; i < want; i++) {
				const el = document.createElement('div');
				el.className = 'handle corner-pt';
				el.title = 'Drag to move this corner; tap to pick it';
				// a click right after a drag is the end of the drag, not a pick
				let draggedAt = 0;
				el.addEventListener('click', (ev) => {
					ev.stopPropagation();
					if (Date.now() - draggedAt > 300) pickedCorner = pickedCorner === i ? null : i;
				});
				const mk = new maplibre.Marker({ element: el, draggable: true }).setLngLat(pts[i]).addTo(map);
				mk.on('dragstart', () => (draggingCorner = i));
				mk.on('drag', () => {
					const ll = mk.getLngLat();
					pts[i] = [+ll.lng.toFixed(7), +ll.lat.toFixed(7)];
				});
				mk.on('dragend', () => ((draggingCorner = -1), (draggedAt = Date.now())));
				cornerMarkers.push(mk);
			}
		} else cornerMarkers.forEach((m, i) => i !== draggingCorner && m.setLngLat(pts[i]));
		cornerMarkers.forEach((m, i) => m.getElement().classList.toggle('picked', i === pickedCorner));
	}
	function afterRedraw() {
		savedFrom = 'redraw';
		redrawBusy = true;
		return async ({ result, update }: { result: { type: string; data?: Record<string, unknown> }; update: (o?: { reset?: boolean }) => Promise<void> }) => {
			await update({ reset: false });
			redrawBusy = false;
			if (result.type === 'success' && result.data?.redrawn) {
				const name = redraw?.name;
				cancelRedraw();
				if (name) desk.say(`${name} has its new shape from ${redrawAt}.`);
				saved();
			}
		};
	}

	// ---------------------------------------------------------------- import
	/** A GeoJSON file to import, previewed on the map (null: take the preview off). */
	function previewImport(json: GeoJSON.FeatureCollection | null) {
		const src = map?.getSource('import') as GeoJSONSource | undefined;
		src?.setData(json ?? { type: 'FeatureCollection', features: [] });
		if (!json || !map) return;
		const xs: number[] = [];
		const ys: number[] = [];
		for (const [x, y] of featureVertices(json.features)) {
			xs.push(x);
			ys.push(y);
		}
		if (xs.length) map.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: 40, maxZoom: 17 });
	}

	// ---------------------------------------------------------------- map lifecycle
	let resizeObs: ResizeObserver | undefined;
	const gone = new AbortController();
	onMount(() => {
		void loadSources();
		const mm = handle.map;
		// for the browser tests: the map, to check what's drawn over what (dev server only)
		if (import.meta.env.DEV) (window as unknown as { __wbMap?: MLMap }).__wbMap = mm;
		if (import.meta.env.DEV) (window as unknown as { __vitro?: VitroSession }).__vitro = vitro;
		// The map gives up room to the scan and the bar while a phone aligns, so follow its size
		let lastW = 0;
		let lastH = 0;
		let lastLayout = '';
		resizeObs = new ResizeObserver(() => {
			const w = mapEl.clientWidth;
			const h = mapEl.clientHeight;
			const layout = `${focus}|${pinning}`;
			top?.resize();
			// Only the bottom bar grew or shrank (same layout, same width): resizing keeps the centre,
			// which would shift everything on screen by half the change; keep it where it was
			if (focus && lastH && layout === lastLayout && w === lastW && h !== lastH) {
				mm.resize();
				mm.panBy([0, -(lastH - h) / 2], { duration: 0 });
			}
			lastW = w;
			lastH = h;
			lastLayout = layout;
		});
		resizeObs.observe(mapEl);
		// Shift-drag selects a box of buildings here (instead of zooming to it); so does a drag in Box mode
		mm.boxZoom.disable();
		const box0 = (e: PointerEvent) => {
			if (!(e.shiftKey || boxMode || lassoMode) || e.button !== 0) return;
			if ((e.target as HTMLElement).closest('.maplibregl-marker, .maplibregl-ctrl')) return;
			const r = mapEl.getBoundingClientRect();
			mm.dragPan.disable();
			if (lassoMode || (e.shiftKey && e.altKey)) {
				// Lasso: a freehand outline
				lasso = [{ x: e.clientX - r.left, y: e.clientY - r.top }];
				const moveLasso = (ev: PointerEvent) => {
					if (!lasso) return;
					const q = { x: ev.clientX - r.left, y: ev.clientY - r.top };
					const last = lasso[lasso.length - 1];
					if (Math.hypot(q.x - last.x, q.y - last.y) > 3) lasso = [...lasso, q];
				};
				const endLasso = () => {
					window.removeEventListener('pointermove', moveLasso);
					window.removeEventListener('pointerup', endLasso);
					window.removeEventListener('pointercancel', endLasso);
					mm.dragPan.enable();
					const l = lasso;
					lasso = null;
					if (l && l.length > 3) pickLasso(l);
				};
				window.addEventListener('pointermove', moveLasso);
				window.addEventListener('pointerup', endLasso);
				window.addEventListener('pointercancel', endLasso);
				return;
			}
			box = { x0: e.clientX - r.left, y0: e.clientY - r.top, x1: e.clientX - r.left, y1: e.clientY - r.top };
			const moveBox = (ev: PointerEvent) => {
				if (box) box = { ...box, x1: ev.clientX - r.left, y1: ev.clientY - r.top };
			};
			const endBox = () => {
				window.removeEventListener('pointermove', moveBox);
				window.removeEventListener('pointerup', endBox);
				window.removeEventListener('pointercancel', endBox);
				mm.dragPan.enable();
				const b = box;
				box = null;
				// a box, not a click (the click handler takes those)
				if (b && Math.hypot(b.x1 - b.x0, b.y1 - b.y0) > 6) pickBox(b);
			};
			window.addEventListener('pointermove', moveBox);
			window.addEventListener('pointerup', endBox);
			window.addEventListener('pointercancel', endBox);
		};
		mapEl.addEventListener('pointerdown', box0, { capture: true, signal: gone.signal });
		// a long press on a placed sheet (on a touch screen) offers to open it
		let press: { t: ReturnType<typeof setTimeout>; x: number; y: number } | null = null;
		const unpress = () => {
			if (press) clearTimeout(press.t);
			press = null;
		};
		const onpress = (e: PointerEvent) => {
			unpress();
			if (e.pointerType !== 'touch' || !canPick()) return;
			const r = mapEl.getBoundingClientRect();
			const pt = { x: e.clientX - r.left, y: e.clientY - r.top };
			press = {
				x: e.clientX,
				y: e.clientY,
				t: setTimeout(() => {
					press = null;
					const s = map ? sheetAt(map.unproject([pt.x, pt.y]).toArray() as [number, number]) : null;
					pressSheet = s && s.id !== current ? { id: s.id, name: s.name, ...pt } : null;
				}, 550)
			};
		};
		const on = { signal: gone.signal };
		mapEl.addEventListener('pointerdown', onpress, on);
		mapEl.addEventListener('pointermove', (e) => press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10 && unpress(), on);
		mapEl.addEventListener('pointerup', unpress, on);
		mapEl.addEventListener('pointercancel', unpress, on);
		addToolLayers(mm);
		mm.addSource('book-lines', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
		mm.addLayer({ id: 'book-lines', type: 'line', source: 'book-lines', paint: { 'line-color': '#e8dcc0', 'line-width': 1, 'line-opacity': 0.6 } });
		mm.addSource('sheet-hover', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
		mm.addLayer({ id: 'sheet-hover', type: 'line', source: 'sheet-hover', paint: { 'line-color': '#5fd0c4', 'line-width': 3, 'line-dasharray': [2, 1] } });
		mm.on('mousemove', (e) => {
			lastPointer = e.point;
			hoverAt(e.point, e.originalEvent.ctrlKey || e.originalEvent.metaKey);
		});
		mm.on('mouseout', () => hoverAt(null, false));
		// clicks that are the workbench's whatever the tool: Shift adds to the selection, Ctrl opens a sheet
		s.claims = (e) => {
			if (e.shiftKey || ((e.ctrlKey || e.metaKey) && canPick())) return true;
			const r = mapEl.getBoundingClientRect();
			return !!sheetToPick({ x: e.clientX - r.x, y: e.clientY - r.y }, false);
		};
		mm.on('click', (e) => {
			pressSheet = null;
			// Ctrl-click (⌘-click) a placed sheet: open it
			if ((e.originalEvent.ctrlKey || e.originalEvent.metaKey) && canPick()) {
				const sh = sheetAt([e.lngLat.lng, e.lngLat.lat]);
				if (sh && sh.id !== current) pickSheet(sh.id);
				if (sh) return;
			}
			// clicking a handle isn't a click on the map
			if ((e.originalEvent.target as HTMLElement | null)?.closest('.maplibregl-marker')) return;
			const sh = e.originalEvent.shiftKey ? null : sheetToPick(e.point, false);
			if (sh) return pickSheet(sh.id);
			// Shift-click (or the Select tool) picks buildings for bulk edits
			if (e.originalEvent.shiftKey || selecting) return pickAt(e.point.x, e.point.y);
			const pin = s.tool === 'pin' && pinning;
			if (!drawing && !pin) return;
			let c: [number, number] = [+e.lngLat.lng.toFixed(7), +e.lngLat.lat.toFixed(7)];
			let best = 10;
			for (const v of [...snapshotVertices(), ...pts]) {
				const p = mm.project(v);
				const d = Math.hypot(p.x - e.point.x, p.y - e.point.y);
				if (d < best) {
					best = d;
					c = v;
				}
			}
			if (pin) addMapPin(c);
			else if (redraw) insertCorner(c, e.point);
			else pts = effectiveMode === 'point' ? [c] : [...pts, c];
		});
		mm.on('move', () => top?.jumpTo({ center: mm.getCenter(), zoom: mm.getZoom(), bearing: mm.getBearing(), pitch: mm.getPitch() }));
		ready = true;
	});

	onDestroy(() => {
		gone.abort();
		vitroAsk?.abort();
		s.claims = null;
		s.arrows = s.focused = s.flat = false;
		s.inset = { top: 0, bottom: 0 };
		resizeObs?.disconnect();
		for (const m of [...markers, ...pinMarkers, ...cornerMarkers, shapeHandle, moveHandle, turnMarker]) m?.remove();
		if (scan) URL.revokeObjectURL(scan.url);
		top?.remove();
	});

	// ---- what the map page needs to know
	/** a phone aligning: the scan, the map and a compact bar, nothing else */
	const focus = $derived(narrow && aligning && !panelOpen);
	let barH = $state(0);
	$effect(() => {
		s.focused = focus;
		s.inset = focus ? { top: pinning ? Math.round((desk.area.h - barH) / 2) : 0, bottom: barH } : { top: 0, bottom: 0 };
	});
	// corners are placed on a flat map, and a scan compared on one: 3D comes back when it's done (or from its button)
	const wantsFlat = $derived(drawing || !!activeSource || pts.length > 0 || !!moving);
	$effect(() => {
		s.flat = wantsFlat;
	});
	$effect(() => {
		s.arrows = !!moving;
	});
	$effect(() => {
		if (drawing || pinning) handle.map.doubleClickZoom.disable();
		else handle.map.doubleClickZoom.enable();
	});
	// pinning has a tool of its own, picked for you; the hand is there to look around in between
	$effect(() => {
		const on = pinning;
		untrack(() => {
			if (on && s.tool === 'pan') s.tool = 'pin';
			else if (!on && s.tool === 'pin') s.tool = 'pan';
		});
	});
	// the scan beside the map while it's pinned or cut from (a phone has it above the map instead)
	const scanBeside = $derived(!narrow && (pinning || cutting));
	$effect(() => {
		if (scanBeside) untrack(() => desk.open('wb-scan', true));
		else untrack(() => desk.isOpen('wb-scan') && desk.close('wb-scan'));
	});
	function closeScanWindow() {
		if (cutting) desk.close('wb-cut');
		if (pinning) alignMode = 'corners';
	}
	// a save window opened with nothing drawn: you'll want to draw
	const saveOpen = $derived(desk.isOpen('wb-new') || desk.isOpen('wb-existing'));
	$effect(() => {
		if (saveOpen) untrack(() => s.tool === 'pan' && !pts.length && s.use(drawMode));
	});

	$effect(() => {
		void [activeSource?.url, compare];
		if (!ready) return;
		if (compare === 'swipe') ensureTop();
		untrack(applyOverlay);
	});
	$effect(() => {
		void [opacity, overlayHidden, scanOff];
		untrack(applyOpacity);
	});
	$effect(() => {
		void [scan?.url, aligning, alignMode, ready];
		untrack(placeMarkers);
	});
	// Rebuild map pins when pins are added, removed or completed (not while one is dragged)
	$effect(() => {
		void [pinning, ready, pins.map((p) => `${p.id}:${p.map ? 1 : 0}:${p.img ? 1 : 0}`).join()];
		untrack(placePins);
	});
	// Re-fit the sheet whenever the matched pins change (or, with one pin, its turn and scale)
	$effect(() => {
		const f = pinFit;
		if (!f) return;
		untrack(() => scan && setCorners(cornersFor(f, scan.width, scan.height)));
	});
	// The first pin: the sheet jumps to it, keeping its size and turn (until a scale bar, north arrow,
	// ⟲ ⟳ or a second pin say otherwise)
	$effect(() => {
		if (pairs.length !== 1 || fitKind !== 'one') {
			// back to one pin later: start again from where the sheet is then
			untrack(() => (oneScale = null));
			return;
		}
		untrack(() => {
			if (oneScale != null) return;
			const p = sheetPose();
			if (!p) return;
			oneScale = p.s;
			turnTh = p.th;
		});
	});
	$effect(() => {
		void [pinning, ready, pinFit];
		untrack(placeTurnHandle);
	});
	// the book's other sheets on the map
	$effect(() => {
		void [ready, showBook, current, vitroOpen, hiddenSheets.join(), book.map((s) => `${s.id}:${s.thumb}:${s.aligned}:${s.alignment?.corners.flat().join()}`).join('|')];
		untrack(drawBook);
		untrack(drawOutlines);
	});
	// the streets a lookup found
	$effect(() => {
		void [ready, pinning, crossLines];
		untrack(drawCrossLines);
	});
	// the layer list reordered
	$effect(() => {
		void [ready, layerRows.map((r) => r.key).join()];
		untrack(applyOrder);
	});
	// done cutting out: a click on the scan is a pin again
	$effect(() => {
		if (!cutting) untrack(() => scanTarget === 'crop' && (scanTarget = 'pin'));
	});
	/** the book's placed sheets, to save as a base layer */
	const bookSheetsToSave = $derived(
		desk.isOpen('wb-layer-new') || desk.isOpen('wb-layer-add')
			? book.flatMap((s) => {
					const a = s.id === current ? alignmentNow() : s.alignment;
					const placed = s.id === current ? scanAligned : s.aligned;
					return a && placed ? [{ name: s.name, file: s.file, load: () => scanFile(s), alignment: asSaved(s, a) }] : [];
				})
			: []
	);
	$effect(() => {
		void [geometry, pts.length];
		untrack(drawDraft);
	});
	$effect(() => {
		void [kept.length, ready];
		untrack(drawKept);
	});
	$effect(() => {
		void [pts, drawing, ready];
		untrack(syncShapeHandle);
	});
	$effect(() => {
		void [shapeFill, shapeLine, ready];
		untrack(applyShapeOpacity);
	});
	$effect(() => {
		void [moving?.to, moving?.angle, moving?.from, moveSpaces, ready];
		untrack(() => {
			drawMoving();
			syncMoveHandle();
		});
	});
	// moving is about the selection: clearing it (or leaving select) stops
	$effect(() => {
		if (!selected.length) untrack(() => (moving = null));
	});
	$effect(() => {
		void [pts, redraw, pickedCorner, ready];
		untrack(syncCornerHandles);
	});
	const highlightIds = $derived(selected.map((x) => x.id));
	$effect(() => {
		const ids = highlightIds;
		// (again when the year's shapes have come)
		void s.busy;
		untrack(() => highlight(ids));
	});
	$effect(() => {
		map.getCanvas().style.cursor = hoverSheet ? 'pointer' : drawing || s.tool === 'pin' || boxMode || lassoMode ? 'crosshair' : selecting ? 'pointer' : '';
	});

	function onkey(e: KeyboardEvent) {
		shiftHeld = e.shiftKey;
		// Vitro has its own keys (moving the camera)
		if (vitroOpen) return;
		if ((e.key === 'Control' || e.key === 'Meta') && !e.repeat) hoverAt(lastPointer, true);
		const t = e.target as HTMLElement;
		if (t.closest('input, textarea, select')) return;
		if (e.key === 'f' && !e.repeat) overlayHidden = true;
		if (redraw && pickedCorner != null && (e.key === 'Delete' || e.key === 'Backspace')) {
			e.preventDefault();
			return removeCorner();
		}
		if (drawing && e.key === 'Backspace') {
			e.preventDefault();
			pts = pts.slice(0, -1);
		}
		if (moving && !e.metaKey && !e.ctrlKey) {
			const step = e.shiftKey ? 2 : 0.25;
			const k = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
			if (k) {
				e.preventDefault();
				return nudge(k[0], k[1]);
			}
			if (e.key === '[' || e.key === ']') return turn((e.key === '[' ? 1 : -1) * (e.shiftKey ? 1 : 0.2));
			if (e.key === 'Escape') return void (moving = null);
		}
		// [ and ]: turn the open sheet (Shift: 1° at a time) while it's placed by its corners
		if (!moving && aligning && (alignMode === 'corners' || !pairs.length) && (e.key === '[' || e.key === ']') && !e.metaKey && !e.ctrlKey) {
			e.preventDefault();
			return turnSheet((e.key === '[' ? -1 : 1) * (e.shiftKey ? 1 : 0.2));
		}
		if (drawing && !redraw && e.key === 'Escape') pts = [];
		else if (e.key === 'Escape' && (selected.length || selecting) && !(e.target as HTMLElement).closest('input, select, textarea')) {
			selected = [];
			stopSelecting();
		}
		if (s.tool === 'pin' && e.key === 'Backspace' && pins.length) {
			e.preventDefault();
			removePin(pins[pins.length - 1].id);
		}
	}
	function onkeyup(e: KeyboardEvent) {
		shiftHeld = e.shiftKey;
		if (e.key === 'Control' || e.key === 'Meta') hoverAt(null, false);
		if (vitroOpen) return;
		if (e.key === 'f') overlayHidden = false;
	}

	// Swipe handle
	let dragging = false;
	function swipeMove(e: PointerEvent) {
		if (!dragging || !mapEl) return;
		const r = mapEl.getBoundingClientRect();
		swipe = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
	}
	/** the swipe handle from the keyboard: ← → (Shift for bigger steps), Home, End */
	function swipeKey(e: KeyboardEvent) {
		const step = e.shiftKey ? 0.1 : 0.02;
		if (e.key === 'ArrowLeft') swipe = Math.max(0, swipe - step);
		else if (e.key === 'ArrowRight') swipe = Math.min(1, swipe + step);
		else if (e.key === 'Home') swipe = 0;
		else if (e.key === 'End') swipe = 1;
		else return;
		e.preventDefault();
		e.stopPropagation();
	}

	/** 'Save to a base layer' with a layer open: into another one instead */
	let elsewhere = $state(false);
	// the maps list it, and fetch its new tiles
	const layerSaved = () => void invalidateAll();
	/** which window's save the message is about */
	let savedFrom = $state<'new' | 'existing' | 'import' | 'redraw'>('new');
	function after(from: typeof savedFrom) {
		savedFrom = from;
		return async ({ result, update }: { result: { type: string }; update: (o?: { reset?: boolean }) => Promise<void> }) => {
			await update({ reset: false });
			if (result.type !== 'success') return;
			saved();
			if (from === 'import') return;
			// the next one: a new shape, a new name, everything else as it was
			pts = [];
			traceName = '';
		};
	}
	const scanYear = $derived(/^\d{4}$/.test(depictsYear) ? depictsYear : String(year));
	const spatialKinds = $derived(data.vocab.kinds.filter((k) => !['person', 'organization', 'event', 'media'].includes(k.id)));
	const bookTitle = $derived(book.length ? bookName(book.map((x) => x.name)).replace(/[-_]+/g, ' ') : '');
	function startAligning() {
		// a drawing or selecting tool would keep the handles away
		if (drawing || selecting) s.tool = 'pan';
		panelOpen = false;
		s.work('wb-align');
	}
	function finishAligning() {
		scanAligned = true;
		desk.close('wb-align');
	}
</script>

<svelte:window onkeydown={onkey} onkeyup={onkeyup} onpointermove={swipeMove} onpointerup={() => (dragging = false)} />

<!-- over the map: what's being drawn, compared or picked -->
<div class="wb over" style:top="{s.inset.top}px" style:bottom="{s.inset.bottom}px" class:await={pinning && pinStep.where === 'map' && scanTarget === 'pin'}>
	<div class="top" bind:this={topEl} class:hidden={compare !== 'swipe' || !activeSource || scanOff} style:clip-path="inset(0 {100 - swipe * 100}% 0 0)"></div>
	{#if compare === 'swipe' && activeSource}
		<div
			class="swipe"
			style:left="{swipe * 100}%"
			onpointerdown={() => (dragging = true)}
			onkeydown={swipeKey}
			role="slider"
			aria-valuemin={0}
			aria-valuemax={100}
			aria-valuenow={Math.round(swipe * 100)}
			aria-valuetext="{Math.round(swipe * 100)}% of the map shows the scan"
			aria-label="Swipe position"
			tabindex="0"
		>
			<span aria-hidden="true">⇔</span>
		</div>
	{/if}
	{#if hoverSheet}
		<div class="sheet-tip" style:left="{hoverSheet.x + 14}px" style:top="{hoverSheet.y + 14}px" aria-hidden="true">Click to open <strong>{hoverSheet.name}</strong></div>
	{/if}
	{#if pressSheet}
		<button class="sheet-press" style:left="{pressSheet.x}px" style:top="{pressSheet.y}px" onclick={() => pickSheet(pressSheet!.id)}>Open {pressSheet.name}</button>
	{/if}
	{#if lasso && lasso.length > 1}
		<svg class="select-lasso" aria-hidden="true"><polygon points={lasso.map((q) => `${q.x},${q.y}`).join(' ')} /></svg>
	{/if}
	{#if box}
		<div
			class="select-box"
			style:left="{Math.min(box.x0, box.x1)}px"
			style:top="{Math.min(box.y0, box.y1)}px"
			style:width="{Math.abs(box.x1 - box.x0)}px"
			style:height="{Math.abs(box.y1 - box.y0)}px"
		></div>
	{/if}
</div>

{#if vitroOpen}
	<!-- above the year slider, so none of the photo is under it -->
	<div class="vitro-stage">
		<VitroMap
			bind:this={vitroView}
			fc={vitroFc}
			settings={data.settings}
			aerial={{ a: aerial, opacity: s.base.opacity }}
			bind:camera={vitro.camera}
			origin={vitro.origin}
			photo={vitro.photo}
			storeyM={(data.settings.storey_height_ft ?? 12) * 0.3048}
			bind:filter={vitro.filter}
			bind:amount={vitro.amount}
			navigable
			picking={vitro.picking}
			pairs={vitro.pairs}
			onphotoclick={(u, v) => vitro.photoClick(u, v)}
			onmapclick={(spot) => vitro.mapClick(spot)}
		/>
	</div>
{/if}

{#if focus}
	<!-- a phone, aligning: the scan (pinning), the map, and a compact bar -->
	{#if pinning}<div class="wb scan-above" style:height="{s.inset.top}px">{@render scanPane()}</div>{/if}
	<div class="wb bar-below" bind:clientHeight={barH}>
		<AlignBar
			bind:alignMode
			bind:opacity
			step={pinStep}
			{scanTarget}
			{scanTip}
			showCrossing={pinStep.where === 'map' || crossHits.length > 0}
			fitKind={pinFit?.kind ?? null}
			{metresPerPx}
			pairsCount={pairs.length}
			{rms}
			more={Math.max(0, needPins(fitKind) - pairs.length)}
			pinCount={pins.length}
			onfinish={finishAligning}
			ontransform={transform}
			onturn={turnBy}
			onundopin={() => removePin(pins[pins.length - 1].id)}
			onclearpins={clearPins}
			onmore={() => (panelOpen = true)}
		>
			{#snippet crossing()}{@render crossingForm('xq-bar')}{/snippet}
		</AlignBar>
	</div>
{:else}
	<!-- beside the tools: what you're in the middle of, and its next steps -->
	{#if !(narrow && desk.tall)}
		<div class="wb doing-row" style:bottom="calc(var(--dock) + {desk.sheetH + (narrow ? 64 : 10)}px)">{@render doing()}</div>
	{/if}

	<Window id="wb-sheets">
		<div class="wb">
			{#if scanError}<p class="notice error small" role="alert">{scanError}</p>{/if}
			{#if scanBusy}<p class="notice small" role="status">{scanBusy} Big sheets take a few seconds.</p>{/if}
			{#if origin}
				<div class="scan-card origin">
					<strong class="scan-name">{origin.title}</strong>
					{#if previewing}<p class="hint" role="status">Putting its sheets on the map: {previewing.done} of {previewing.of}</p>{/if}
					{#if !scan}<p class="hint">Click a sheet on the map, or in the list, to open and adjust it.</p>{/if}
					<div class="row next">
						{#if can('manage_layers')}
							<button class:primary={changes.length > 0} disabled={!changes.length} onclick={() => ((elsewhere = false), s.work('wb-layer-add'))}>
								{changes.length ? `Save ${changes.length} changed sheet${changes.length === 1 ? '' : 's'}…` : 'No changes to save'}
							</button>
						{/if}
						<button class="ghost" onclick={closeBook}>Close</button>
					</div>
				</div>
			{/if}
			{#if scan || tileUrl}
				<div class="scan-card">
					<strong class="scan-name">{scan ? scan.name : 'Tile layer'}</strong>
					{#if !origin}<span class="hint">In this browser only, until you save it as a base layer.</span>{/if}
					{#if scan && scanNote}<p class="hint">{scanNote}</p>{/if}
					{#if scan && scanGeo}<GeoPlace geo={scanGeo} pasting={crsPaste} bind:text={crsText} onchoose={chooseCrs} onpaste={pasteCrs} />{/if}
					<div class="row next">
						{#if scan}
							<button class:primary={!scanAligned} onclick={() => startAligning()}>{scanAligned ? 'Adjust…' : 'Align…'}</button>
							<button onclick={() => s.work('wb-cut')} title="Cut out a block shown somewhere else, as a sheet of its own">Cut out…</button>
						{/if}
						<button onclick={() => s.work('wb-order')} title="How strongly it shows, swiping, and what's over what">Layer order…</button>
						{#if scan && !origin && can('manage_layers')}<button class:primary={scanAligned} onclick={() => s.work('wb-layer-new')}>Save…</button>{/if}
						{#if scan && book.length > 1}
							<button class="ghost" onclick={nextSheet} title="Keep this one where it is and open the next sheet">{nextUp ? 'Next sheet →' : 'Next sheet'}</button>
						{/if}
						<button class="ghost danger-btn" onclick={removeScan} title="Take the scan off the map">Remove</button>
					</div>
					<div class="field year">
						<label for="dy">It shows the year</label>
						<input id="dy" bind:value={depictsYear} placeholder="1925" inputmode="numeric" oninput={() => /^\d{4}$/.test(depictsYear) && setYear(Number(depictsYear))} />
					</div>
				</div>
			{:else if !book.length}
				<p>
					Open a scanned map (a Sanborn sheet, a plat, an aerial), line it up, then draw from it or save it as a base layer for everyone. Pick several for a
					whole volume.
				</p>
				<label class="lbl" for="scan-file">Scans</label>
				<input id="scan-file" type="file" multiple accept="image/png,image/jpeg,image/webp,image/gif,{JPEG2000_ACCEPT},{GEO_ACCEPT}" onchange={openScan} disabled={!!scanBusy} />
				{#if savedLayers?.length}
					<label class="lbl" for="saved-layer">Or adjust a saved base layer</label>
					<select id="saved-layer" disabled={!!scanBusy} onchange={(e) => e.currentTarget.value && openSavedLayer(e.currentTarget.value)}>
						<option value="">Choose one…</option>
						{#each savedLayers as l (l.id)}<option value={l.id}>{l.title}{l.from_year ? ` (${l.from_year})` : ''}</option>{/each}
					</select>
				{/if}
				<details class="fold">
					<summary>Which files work</summary>
					<p class="hint">PNG, JPEG, WebP, GIF, and JPEG 2000 (<code>.jp2</code>, as the Library of Congress serves its Sanborn sheets), or a zip of them.</p>
					<p class="hint">
						Georeferenced already: a GeoTIFF, or an image picked together with its world file (<code>.tfw</code>, <code>.jgw</code>, <code>.j2w</code>…) and
						<code>.prj</code>, lands in place by itself. A book exported here opens again as it was. ECW and MrSID have to be converted to GeoTIFF first.
					</p>
				</details>
				<details class="fold">
					<summary>Use a tile layer instead</summary>
					<p class="hint">From Map Warper, Allmaps or similar: paste its XYZ address. To add it for everyone, use Admin › Base layers.</p>
					<div class="row tiles">
						<input aria-label="Tile address" bind:value={tileInput} placeholder={'https://…/{z}/{x}/{y}.png'} />
						<button onclick={useTiles}>Use</button>
					</div>
				</details>
			{/if}
			{#if book.length}
				<BookPanel {book} {current} {scanAligned} {alignedCount} {scanBusy} {bookBusy} {bookNote} changed={changedIds} bind:showBook bind:bookImages onadd={openScan} onopen={openSheet} onremove={removeSheet} onexport={exportBook} />
			{/if}
			{#if scan}
				<details class="fold">
					<summary>Alignment file for this sheet</summary>
					<p class="hint">Where it is, as a small file to load again another day. The scan itself never leaves your computer.</p>
					<div class="row">
						<button class="ghost" onclick={exportAlignment}>Save</button>
						<label class="btn ghost filebtn">Load<input type="file" accept=".json,application/json" onchange={importAlignment} /></label>
					</div>
				</details>
			{/if}
		</div>
	</Window>

	<Window id="wb-align" title={scan ? `Align ${scan.name}` : 'Align'}>
		<div class="wb">
			{#if !scan}
				{@render needScan()}
			{:else}
				{#if narrow}<button class="primary wide" onclick={() => (panelOpen = false)}>Back to full-screen aligning</button>{/if}
				<div class="seg" role="radiogroup" aria-label="Align by">
					<button role="radio" aria-checked={alignMode === 'corners'} class:on={alignMode === 'corners'} onclick={() => (alignMode = 'corners')} title="Drag the sheet's corners into place">Drag corners</button>
					<button role="radio" aria-checked={alignMode === 'pins'} class:on={alignMode === 'pins'} onclick={() => (alignMode = 'pins')} title="Pin matching spots on the scan and the map">Match pins</button>
				</div>
				<div class="field">
					<label for="op">Scan opacity {Math.round(opacity * 100)}%</label>
					<input id="op" type="range" min="0" max="1" step="0.05" bind:value={opacity} disabled={compare === 'swipe'} />
				</div>
				{#if alignMode === 'corners'}
					<p class="hint">
						Drag the <span class="sw corner"></span> corners onto matching intersections, <span class="sw move"></span> to move the sheet, and
						<span class="sw turn">⟳</span> to turn it (Shift: 15° at a time).
					</p>
					{@render turnRow()}
					<div class="row nudges">
						<button title="Shrink" aria-label="Shrink 2%" onclick={() => transform(0, 0.98)}>− 2%</button>
						<button title="Grow" aria-label="Grow 2%" onclick={() => transform(0, 1.02)}>+ 2%</button>
					</div>
				{:else}
					{#if !pairs.length}{@render turnRow()}{/if}
					{#if canCopyMarks}
						<button class="ghost small-btn copy-marks" onclick={() => copyParentMarks()} title="This inset's scale bar and north arrow, from the sheet it was cut out of">
							Copy the scale bar and north arrow from the main sheet
						</button>
					{/if}
			<PinAlign
				{pins}
				{pinSeq}
				pairsCount={pairs.length}
				firstPairId={pairs[0]?.id}
				{residuals}
				{rms}
				fit={pinFit}
				{fitKind}
				{needPins}
				{metresPerPx}
				{northOff}
				{waitingImg}
				{waitingMap}
				scanSize={scan}
				bind:scanTarget
				bind:scaleBar
				bind:north
				bind:fitChoice
				bind:scaleInput
				onremovepin={removePin}
				onclearpins={clearPins}
				onturn={turnBy}
				onscale={scaleBy}
				onapplyscale={applyScale}
				onclearscale={clearScaleBar}
				onclearnorth={clearNorth}
			>
				{#snippet crossing()}{@render crossingForm('xq')}{/snippet}
			</PinAlign>
				{/if}
				<div class="row">
					{#if origin && changes.length && can('manage_layers')}
						<button class="primary" onclick={() => ((elsewhere = false), s.work('wb-layer-add'))}>Save changes…</button>
						<button onclick={finishAligning}>Done</button>
					{:else}<button class="primary" onclick={finishAligning}>Done</button>{/if}
					{#if nextUp}<button onclick={nextSheet}>Next sheet →</button>{/if}
				</div>
			{/if}
		</div>
	</Window>

	<Window id="wb-scan" title={scan?.name ?? 'Scan'} flush onclose={closeScanWindow}>
		<div class="wb scan-window">{@render scanPane()}</div>
	</Window>

	<Window id="wb-cut">
		<div class="wb">
			{#if !scan}
				{@render needScan()}
			{:else}
				{#if narrow}<div class="scan-in">{@render scanPane()}</div>{/if}
				<SubMaps
					cutting={scanTarget === 'crop'}
					bind:draft={cropDraft}
					bind:shape={cutShape}
					bind:name={cropName}
					bind:blank={cropBlank}
					busy={cropBusy}
					{lastSub}
					{book}
					{masks}
					scanSize={scan}
					onstart={startCrop}
					onmake={makeSubMap}
					onopen={(id) => {
						desk.close('wb-cut');
						void openSheet(id);
					}}
					onunmask={unmask}
				/>
			{/if}
		</div>
	</Window>

	<Window id="wb-order">
		<div class="wb">
			{#if activeSource}
				<label class="check"><input type="checkbox" checked={!scanOff} onchange={(e) => (scanOff = !e.currentTarget.checked)} /> Show the scan</label>
				<div class="field">
					<label for="vop">Opacity {compare === 'swipe' ? '(swiping)' : `${Math.round(opacity * 100)}%`}</label>
					<input id="vop" type="range" min="0" max="1" step="0.05" bind:value={opacity} disabled={compare === 'swipe' || scanOff} />
				</div>
				<div class="seg" role="radiogroup" aria-label="Compare the scan by">
					<button role="radio" aria-checked={compare === 'blend'} class:on={compare === 'blend'} onclick={() => (compare = 'blend')}>Blend</button>
					<button role="radio" aria-checked={compare === 'swipe'} class:on={compare === 'swipe'} onclick={() => (compare = 'swipe')}>Swipe</button>
				</div>
				{#if !narrow}<p class="hint">Hold <kbd>F</kbd> to flicker the scan off, <kbd>H</kbd> for the shapes.</p>{/if}
			{/if}
			{#if layerRows.length > 1}<LayerList rows={layerRows} shown={layerShown} ontoggle={toggleLayer} onorder={setRows} />{/if}
			{#if !activeSource && layerRows.length < 2}{@render needScan()}{/if}
			<details class="fold">
				<summary>How drawn shapes look</summary>
				<label for="tsf">Fill {Math.round(shapeFill * 100)}%</label>
				<input id="tsf" type="range" min="0" max="1" step="0.05" bind:value={shapeFill} />
				<label for="tsl">Outline {Math.round(shapeLine * 100)}%</label>
				<input id="tsl" type="range" min="0.1" max="1" step="0.05" bind:value={shapeLine} />
			</details>
		</div>
	</Window>

	{#if can('manage_layers')}
		<Window id="wb-layer-new">
			<div class="wb">
				{@render placed()}
				<SaveToLayer mode="new" sheets={bookSheetsToSave} title={bookTitle} year={depictsYear} onmade={savedTo} onsaved={sheetSaved} ondone={layerSaved} />
			</div>
		</Window>
		<Window id="wb-layer-add" title={origin && !elsewhere ? `Save changes to ${origin.title}` : 'Save to a base layer'}>
			<div class="wb">
				{#if origin && !elsewhere}
					{#if changes.length}
						<ul class="changes">{#each changes as c (c.id)}<li><button class="link" onclick={() => openSheet(c.id)}>{c.name}</button> <span class="muted small">{c.kept ? 'changed' : 'new'}</span></li>{/each}</ul>
					{/if}
					<SaveToLayer mode="changes" target={origin.id} sheets={changes} onsaved={sheetSaved} ondone={layerSaved} />
					<button class="link small" onclick={() => (elsewhere = true)}>Save all of it to another layer…</button>
				{:else}
					{@render placed()}
					<SaveToLayer mode="add" bind:target={savedLayer} sheets={bookSheetsToSave} ondone={layerSaved} />
					{#if origin}<button class="link small" onclick={() => (elsewhere = false)}>← Save changes to {origin.title}</button>{/if}
				{/if}
			</div>
		</Window>
	{/if}

	{#each ['new', 'existing'] as const as mode (mode)}
		<Window id="wb-{mode}">
			<div class="wb">
				{@render said('trace', mode)}
				<SaveShape
					{mode}
					{data}
					year={scanYear}
					{spatialKinds}
					{geometry}
					afterSave={() => after(mode)}
					findHome={(g) => holder(g, onMap())}
					bind:traceName
					bind:traceKind
					bind:traceRole
				/>
			</div>
		</Window>
	{/each}

	<Window id="wb-export">
		<div class="wb"><ExportShapes {geometry} year={scanYear} scanName={scan?.name ?? null} bind:traceName {traceKind} {traceRole} bind:kept bind:pts /></div>
	</Window>

	<Window id="wb-redraw" title={redraw ? `Redraw ${redraw.name}` : 'Redraw'} onclose={cancelRedraw}>
		<div class="wb">
			{@render said('trace', 'redraw')}
			{#if redraw}
				<RedrawShape {data} {narrow} {geometry} {redraw} busy={redrawBusy} {pickedCorner} afterSave={afterRedraw} oncancel={cancelRedraw} onremovecorner={removeCorner} bind:at={redrawAt} />
			{/if}
		</div>
	</Window>

	<Window id="wb-select">
		<div class="wb selection">
			<SelectionPanel
				{data}
				{form}
				{bulk}
				{bulkYear}
				{year}
				{narrow}
				{selecting}
				bind:selected
				bind:moving
				bind:moveSpaces
				{moveBusy}
				{moveResult}
				{afterBulk}
				{afterMove}
				onstartmove={startMove}
				onstartredraw={startRedraw}
				onturn={turn}
				onstop={() => {
					stopSelecting();
					desk.close('wb-select');
				}}
			/>
		</div>
	</Window>

	<Window id="wb-import">
		<div class="wb">
			{@render said('import')}
			<ImportPanel {data} {spatialKinds} afterImport={() => after('import')} onpreview={previewImport} />
		</div>
	</Window>

	<Window id="wb-vitro">
		<div class="wb"><VitroPanel {vitro} {year} center={vitroCenter} bearing={mapBearing} onyear={setYear} picture={(o) => vitroView!.picture(o)} /></div>
	</Window>
{/if}

{#snippet doing()}
	{#if redraw}
		<div class="doing">
			<span>Redrawing {redraw.name}</span>
			{#if pickedCorner != null}<button onclick={removeCorner}>Remove corner</button>{/if}
			{#if !desk.isOpen('wb-redraw') || narrow}<button class="primary" onclick={() => s.work('wb-redraw')}>Save…</button>{/if}
			<button onclick={cancelRedraw}>Cancel</button>
		</div>
	{:else if (drawing || pts.length) && !selecting}
		<div class="doing">
			<span aria-live="polite">
				{#if effectiveMode === 'point'}{pts.length ? 'Point placed' : `${narrow ? 'Tap' : 'Click'} the spot`}
				{:else if pts.length}{pts.length} corner{pts.length === 1 ? '' : 's'}
				{:else}{narrow ? 'Tap' : 'Click'} {effectiveMode === 'line' ? 'along the line' : 'the corners'}{/if}
			</span>
			{#if pts.length}
				<button onclick={() => (pts = pts.slice(0, -1))} title="Take the last corner back (Backspace)">Undo</button>
				<button onclick={() => (pts = [])} title="Start it again (Esc)">Clear</button>
			{/if}
			{#if can('edit_content')}
				{#if !desk.isTop('wb-new')}<button class:primary={!!geometry} onclick={() => s.work('wb-new')}>Save as new…</button>{/if}
				{#if !desk.isTop('wb-existing')}<button onclick={() => s.work('wb-existing')}>Save to existing…</button>{/if}
			{/if}
			{#if geometry && !desk.isTop('wb-export')}<button onclick={() => s.work('wb-export')}>Export…</button>{/if}
		</div>
	{:else if selecting || selected.length}
		<div class="doing">
			<span aria-live="polite"
				>{selected.length
					? `${selected.length} selected`
					: boxMode
						? 'Drag a box round them'
						: lassoMode
							? 'Draw round them'
							: `${narrow ? 'Tap' : 'Click'} shapes to select them`}</span
			>
			{#if selected.length}
				{#if !desk.isTop('wb-select')}<button class="primary" onclick={() => s.work('wb-select')}>Edit…</button>{/if}
				<button onclick={() => ((selected = []), (bulk.result = null))}>Clear</button>
			{/if}
		</div>
	{:else if pinning}
		<div class="doing">
			<span aria-live="polite">
				{#if scanTarget !== 'pin'}{scanTip}{:else if pinStep.where === 'map'}Pin {pinStep.id}: now the same spot on the map{:else}Pin {pinStep.id}: click a spot on the scan{/if}
			</span>
			{#if pins.length}<button onclick={() => removePin(pins[pins.length - 1].id)}>Undo</button>{/if}
			<button onclick={finishAligning}>Done</button>
		</div>
	{:else if origin && changes.length && can('manage_layers') && !desk.isTop('wb-layer-add')}
		<div class="doing">
			<span aria-live="polite">{changes.length} sheet{changes.length === 1 ? '' : 's'} changed</span>
			<button class="primary" onclick={() => ((elsewhere = false), s.work('wb-layer-add'))}>Save changes…</button>
		</div>
	{/if}
{/snippet}

{#snippet scanPane()}
	{#if scan}
		<div class="scanpane" class:await={pinStep.where === 'scan' || scanTarget !== 'pin'}>
			<ScanPinView
				url={scan.url}
				width={scan.width}
				height={scan.height}
				pins={pinning ? pins : []}
				waiting={waitingImg != null && !(waitingMap != null && pins.find((p) => p.id === waitingMap)?.img) ? waitingImg : null}
				lines={scanLines}
				tip={scanTip}
				boxing={scanTarget === 'crop' && cutShape === 'box'}
				lassoing={scanTarget === 'crop' && cutShape === 'lasso'}
				boxes={scanBoxes}
				onbox={(b) => scanDrawn(rectOutline(b))}
				onlasso={scanDrawn}
				onpin={(p) => pinning && scanClick(p)}
				onmove={moveImgPin}
			/>
		</div>
	{/if}
{/snippet}

{#snippet needScan()}
	<p class="hint">No scan is open. <button class="link" onclick={() => s.work('wb-sheets')}>Open one…</button></p>
{/snippet}

{#snippet placed()}
	{#if book.length}
		<p class="hint">{bookSheetsToSave.length} of {book.length} sheet{book.length === 1 ? ' is' : 's are'} placed. Everyone gets the layer under the map, and on each building's page.</p>
	{:else}{@render needScan()}{/if}
{/snippet}

<!-- what the last save said -->
{#snippet said(tool: string, from?: string)}
	{#if form && form.tool === tool && (!from || savedFrom === from)}
		<div aria-live="polite">
			{#if 'error' in form && form.error}<p class="notice error small">{form.error}</p>{/if}
			{#if 'ok' in form && form.ok}<p class="notice ok small">{form.ok} {#if 'slug' in form && form.slug}<a href="/e/{form.slug}">Open its page</a>{/if}</p>{/if}
		</div>
	{/if}
{/snippet}

{#snippet crossingForm(id: string)}
	<CrossingForm
		{id}
		label={pinStep.where === 'map' ? `Pin ${pinStep.id} is the corner of…` : 'Pin a street corner by name'}
		bind:q={crossQ}
		busy={crossBusy}
		problem={crossProblem}
		sides={crossSides}
		nearest={crossNearest}
		lines={crossLines}
		hits={crossHits}
		pinId={crossPin}
		pinAt={pins.find((p) => p.id === crossPin)?.map}
		{depictsYear}
		onfind={findCrossing}
		onuse={useCrossing}
		onsuggest={trySuggestion}
	/>
{/snippet}

{#snippet turnRow()}
	<div class="turn-rows" role="group" aria-label="Turn the sheet">
		<div class="turn-row">
			<label class="turn-box" title="The sheet's turn, in degrees clockwise: type one in">
				Turned
				<input type="text" inputmode="decimal" value={sheetTurn.toFixed(1)} onchange={(e) => setTurn(e.currentTarget.value)} onkeydown={(e) => e.key === 'Enter' && setTurn(e.currentTarget.value)} />°
			</label>
			<button title="Square it up: no turn (north up)" disabled={Math.abs(sheetTurn) < 0.05} onclick={() => setTurn('0')}>0°</button>
			<button title="Turn it right round (180°)" onclick={() => turnSheet(180)}>Flip</button>
		</div>
		<div class="turn-row">
			<button title="A quarter turn anticlockwise" aria-label="Turn 90° anticlockwise" onclick={() => turnSheet(-90)}>⟲ 90°</button>
			<button title="Turn anticlockwise 1° (Shift+[)" aria-label="Turn 1° anticlockwise" onclick={() => turnSheet(-1)}>⟲ 1°</button>
			<button title="Turn anticlockwise a little ([)" aria-label="Turn 0.2° anticlockwise" onclick={() => turnSheet(-0.2)}>⟲ .2°</button>
			<button title="Turn clockwise a little (])" aria-label="Turn 0.2° clockwise" onclick={() => turnSheet(0.2)}>⟳ .2°</button>
			<button title="Turn clockwise 1° (Shift+])" aria-label="Turn 1° clockwise" onclick={() => turnSheet(1)}>⟳ 1°</button>
			<button title="A quarter turn clockwise" aria-label="Turn 90° clockwise" onclick={() => turnSheet(90)}>⟳ 90°</button>
		</div>
	</div>
{/snippet}

<style>
	.over {
		position: absolute;
		left: 0;
		right: 0;
		z-index: 2;
		pointer-events: none;
	}
	.over > :global(.swipe),
	.over > :global(.sheet-press) {
		pointer-events: auto;
	}
	.top {
		position: absolute;
		inset: 0;
		pointer-events: none;
	}
	.top.hidden {
		display: none;
	}
	.swipe {
		position: absolute;
		top: 0;
		bottom: 0;
		width: 4px;
		margin-left: -2px;
		background: var(--amber);
		cursor: ew-resize;
		z-index: 3;
		touch-action: none;
	}
	.swipe:focus-visible {
		outline: 2px solid #fff;
		outline-offset: 2px;
	}
	.swipe span {
		position: absolute;
		top: 45%;
		left: -14px;
		width: 32px;
		height: 32px;
		display: grid;
		place-items: center;
		background: var(--amber);
		color: #17130f;
		border-radius: 50%;
		font-weight: 700;
	}
	/* where the next pin tap goes */
	.scanpane.await::after,
	.over.await::after {
		content: '';
		position: absolute;
		inset: 0;
		box-shadow: inset 0 0 0 3px var(--wb-red);
		pointer-events: none;
		z-index: 2;
	}
	.scanpane {
		position: relative;
		width: 100%;
		height: 100%;
		overflow: hidden;
	}
	.scan-window {
		flex: 1;
		min-height: 0;
	}
	.scan-in {
		height: 42dvh;
		margin: -10px -12px 10px;
	}
	.scan-above {
		position: absolute;
		top: 0;
		left: 0;
		right: 0;
		z-index: 6;
		border-bottom: 2px solid var(--amber);
		background: var(--bg);
	}
	.bar-below {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		z-index: 6;
		max-height: 60%;
		overflow-y: auto;
	}
	.vitro-stage {
		position: absolute;
		inset: 0 0 var(--dock);
		z-index: 4;
	}
	.doing-row {
		position: absolute;
		left: 62px;
		right: 12px;
		z-index: 6;
		display: flex;
		pointer-events: none;
	}
	.doing {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px;
		padding: 4px 4px 4px 12px;
		background: var(--bg-2);
		border: 1px solid var(--line-2);
		border-radius: 8px;
		box-shadow: 0 4px 14px rgba(0, 0, 0, 0.35);
		font-size: 0.84rem;
		pointer-events: auto;
	}
	.doing span {
		margin-right: 6px;
	}
	.doing button {
		padding: 4px 10px;
		font-size: 0.82rem;
	}
	.sheet-tip,
	.sheet-press {
		position: absolute;
		z-index: 5;
		max-width: 260px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: 0.8rem;
		border-radius: 6px;
		box-shadow: 0 2px 10px rgba(0, 0, 0, 0.4);
	}
	.sheet-tip {
		pointer-events: none;
		padding: 4px 8px;
		background: #17130f;
		color: #f4ecd8;
		border: 1px solid #5fd0c4;
	}
	.sheet-press {
		transform: translate(-50%, calc(-100% - 14px));
		padding: 8px 12px;
		background: #5fd0c4;
		color: #17130f;
		font-weight: 600;
		border: 0;
	}
	.copy-marks {
		margin: 2px 0 8px;
		text-align: left;
		white-space: normal;
		max-width: 100%;
		height: auto;
	}
	.turn-rows {
		margin: 6px 0;
	}
	.turn-row {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		align-items: center;
		margin: 0 0 4px;
	}
	.turn-row button {
		padding: 4px 7px;
		font-size: 0.82rem;
	}
	.turn-box {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		font-size: 0.85rem;
	}
	.turn-box input {
		width: 4.2em;
		text-align: right;
		padding: 3px 5px;
	}
	.lbl {
		margin-top: 10px;
	}
	.scan-card {
		display: grid;
		gap: 6px;
		margin-bottom: 10px;
	}
	.scan-card .hint {
		margin: 0;
	}
	.scan-name {
		overflow-wrap: anywhere;
	}
	.origin {
		padding-bottom: 10px;
		border-bottom: 1px solid var(--line);
	}
	.changes {
		margin: 0 0 10px;
		padding: 0;
		list-style: none;
		max-height: 9em;
		overflow-y: auto;
	}
	.next {
		gap: 6px;
	}
	.next button {
		padding: 5px 10px;
		font-size: 0.82rem;
	}
	.year {
		margin: 4px 0 0;
	}
	.year input {
		max-width: 8em;
	}
	.tiles {
		flex-wrap: nowrap;
	}
	.wide {
		width: 100%;
		justify-content: center;
		margin-bottom: 10px;
	}
	.danger-btn {
		color: var(--danger);
	}
	.selection {
		display: grid;
		gap: 8px;
	}
	.select-lasso {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		pointer-events: none;
		z-index: 3;
	}
	.select-lasso polygon {
		fill: rgba(95, 208, 196, 0.15);
		stroke: #5fd0c4;
		stroke-width: 2;
		stroke-dasharray: 5 3;
	}
	.select-box {
		position: absolute;
		z-index: 4;
		border: 2px dashed #f2c14e;
		background: rgba(242, 193, 78, 0.12);
		pointer-events: none;
	}
	@media (max-width: 760px) {
		.doing-row {
			left: 12px;
		}
		.doing button {
			min-height: 36px;
		}
	}
</style>
