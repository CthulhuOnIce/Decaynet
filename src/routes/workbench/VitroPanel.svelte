<script lang="ts">
	// The workbench's Vitro tab: open a photo (from this computer, or a media page), place its camera
	// by point pairs, and see the model of its year over it. Kept only if it's saved to the media
	// page (its Camera (Vitro) fact) or exported as a file.
	import EntityPicker from '$lib/components/EntityPicker.svelte';
	import { page } from '$app/state';
	import VitroPicture from '$lib/components/vitro/VitroPicture.svelte';
	import { captionFor, pictureName, type InShot, type PictureMode } from '$lib/vitro/picture';
	import type { VitroSession } from '$lib/vitro/session.svelte';

	let {
		vitro,
		year,
		center,
		bearing,
		onyear,
		picture
	}: {
		vitro: VitroSession;
		year: number;
		/** the map's middle and heading: where a new photo's camera starts */
		center: () => [number, number];
		bearing: () => number;
		/** set the model's year (the photo's, say) */
		onyear: (y: number) => void;
		/** the view as a picture (for Save as image) */
		picture: (opts: { mode: PictureMode | 'shown'; spaces: boolean; minShare: number }) => Promise<{ base: HTMLCanvasElement; items: InShot[] }>;
	} = $props();
	let saving = $state(false);
	const photoName = $derived(vitro.media?.name ?? vitro.photo?.name.replace(/\.[^.]+$/, '') ?? 'A photo');

	async function openFile(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const f = input.files?.[0];
		input.value = '';
		if (f) await vitro.openFile(f, center(), bearing());
	}
	async function openMedia(slug: string) {
		const y = await vitro.openMedia(slug, center(), bearing());
		if (y) onyear(y);
	}
	async function importFile(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const f = input.files?.[0];
		input.value = '';
		if (f) await vitro.importFile(f);
	}
	const FILTERS = [
		['overlay', 'Map over it'],
		['fade', 'Fade'],
		['swipe', 'Swipe'],
		['difference', 'Difference']
	] as const;
	const num = (v: number, d = 1) => (Math.round(v * 10 ** d) / 10 ** d).toString();
</script>

<section class="card vitro-panel stack" aria-label="Vitro">
	<p class="hint">
		Put a photo where it was taken. The map of the year shown, in 3D (buildings at their heights, with their names), is seen from the
		photo's camera, so you can see what's what; then save the camera to the photo's page. Nothing is uploaded or kept unless you save or export it.
	</p>

	<div class="stack tight">
		<label class="btn ghost filebtn">Open a photo from this computer<input type="file" accept="image/*" onchange={openFile} /></label>
		<div>
			<label for="vitro-media" class="small">…or a media page's photo</label>
			<EntityPicker id="vitro-media" name="vitro_media" kinds={['media']} placeholder="Search media…" onpick={(p) => p?.slug && openMedia(p.slug)} />
		</div>
	</div>
	<!-- what happened: by the buttons once a photo is open (saving is at the bottom) -->
	{#if vitro.message && !vitro.photo}<p class="notice small" role="status">{vitro.message}</p>{/if}

	{#if vitro.photo}
		<div class="small">
			<strong>{vitro.photo.name}</strong>
			{#if vitro.media}· <a href="/e/{vitro.media.slug}" target="_blank" rel="noopener">its page</a>{:else}· from this computer{/if}
		</div>
		<p class="small">
			The map as of <strong>{year}</strong> (the slider below).
			{#if vitro.media?.year && vitro.media.year !== year}<button type="button" class="linkish" onclick={() => onyear(vitro.media!.year!)}>Use the photo's year ({vitro.media.year})</button>{/if}
		</p>

		<div>
			<div class="seg" role="radiogroup" aria-label="How the photo and the map mix">
				{#each FILTERS as [id, label] (id)}
					<button type="button" role="radio" aria-checked={vitro.filter === id} class:on={vitro.filter === id} onclick={() => (vitro.filter = id)}>{label}</button>
				{/each}
			</div>
			{#if vitro.filter === 'fade' || vitro.filter === 'swipe'}
				<label class="small" for="vitro-amount">{vitro.filter === 'fade' ? 'Photo' : 'Swipe'}</label>
				<input id="vitro-amount" type="range" min="0" max="1" step="0.02" bind:value={vitro.amount} />
			{/if}
		</div>

		<div class="stack tight">
			<h3>Place the camera</h3>
			<p class="hint">
				Pair spots in the photo with the same spots on the map. Click a spot in the photo, then the same spot on the map: hover the map
				to see what a click snaps to, by name (<em>Hotel Gary: a corner, at the roof</em>, <em>Busch's: a division</em>,
				<em>Broadway &amp; 5th Avenue</em>). For a <strong>street photo</strong>, use building corners and the divisions between
				storefronts (the blue uprights); for one <strong>from above</strong>, street crossings. One or two pairs turn the camera, three
				move it, four or more set everything.
			</p>
			<p class="hint">
				Know where the photographer stood? <strong>Stand here</strong> and click that spot on the map first: then the pairs only aim the
				camera, and two or three are enough.
			</p>
			<div class="row wrap">
				{#if vitro.picking}
					<span class="small pick-now">
						{vitro.picking === 'photo'
							? 'Click the spot in the photo…'
							: vitro.picking === 'map'
								? '…now the same spot on the map'
								: 'Click on the map where the photographer stood…'}
					</span>
					<button type="button" class="ghost small" onclick={() => vitro.cancelPick()}>Cancel</button>
				{:else}
					<button type="button" class="primary small" onclick={() => vitro.addPair()}>+ Pair</button>
					<button type="button" class="ghost small" onclick={() => vitro.pickStand()}>Stand here…</button>
				{/if}
			</div>
			{#if vitro.pairs.length}
				<ol class="pairs">
					{#each vitro.pairs as p, i (i)}
						<li>
							<span>
								{p.label ?? '(the same spot on the map next)'}
								{#if p.left}
									<em class="bad">Left out: it doesn't fit the others (off {num(p.miss ?? 0, 0)} px). Check it, or remove it.</em>
								{:else if p.miss != null && Number.isFinite(p.miss)}
									<em class:bad={p.miss > 15}>off {num(p.miss, 0)} px</em>
								{/if}
								{#if p.fit != null && !p.left}
									<em title="The map's height for it was only a guess (from its floors, or one storey): this is the height that fits the photo. Type a height to fix it.">· its height works out at ≈ {num(p.fit, 0)} m</em>
								{/if}
							</span>
							{#if p.lon != null}
								<label class="h" title={p.hSigma ? 'How high the spot is above the ground (m): a guess, worked out with the camera' : 'How high the spot is above the ground (m)'}>
									<input type="number" step="0.5" min="0" value={Math.round((p.h ?? 0) * 10) / 10} onchange={(e) => vitro.setPairHeight(i, Math.max(0, Number(e.currentTarget.value) || 0))} aria-label="Height of spot {i + 1} (m)" />{p.hSigma ? ' m?' : ' m'}
								</label>
							{/if}
							<button type="button" class="x" aria-label="Remove pair {i + 1}" onclick={() => vitro.removePair(i)}>×</button>
						</li>
					{/each}
				</ol>
			{/if}
			{#if vitro.error !== null}
				{@const used = vitro.pairs.filter((p) => p.lon != null && !p.left).length}
				<p class="small">
					Off by about <strong>{num(vitro.error, 0)} px</strong> (in a photo 1000 px wide){vitro.error < 8 ? ': a good fit.' : vitro.error < 25 ? '.' : ': check the pairs (each says how far off it is).'}
					{#if used < 3 && !vitro.hold.position}
						<br /><strong>{used === 1 ? 'One pair only turns the camera' : 'Two pairs only turn the camera and set the lens'}</strong>: add {3 - used} more to move it to where the photo was taken, or use <em>Stand here</em>.
					{:else if used < 4 && !vitro.hold.position}
						<br />Three pairs move it along the ground; a fourth sets its height and tilt too.
					{/if}
				</p>
			{/if}
			<div class="holds small">
				Keep as they are:
				<label class="check"><input type="checkbox" bind:checked={vitro.hold.position} /> where it stood</label>
				<label class="check"><input type="checkbox" bind:checked={vitro.hold.height} /> height</label>
				<label class="check"><input type="checkbox" bind:checked={vitro.hold.roll} /> level horizon</label>
				<label class="check"><input type="checkbox" bind:checked={vitro.hold.fov} /> lens</label>
			</div>
			<label class="check small" title="Placed inside a space (a storefront, a hall): only roughly right, but it says which room and which way">
				<input type="checkbox" bind:checked={vitro.indoors} /> Indoors (inside a space): roughly right at best
			</label>
		</div>

		<details class="camera-fields">
			<summary class="small">The camera</summary>
			<div class="grid">
				<label>Height (m)<input type="number" step="0.1" bind:value={vitro.camera.height} /></label>
				<label>Heading °<input type="number" step="0.5" bind:value={vitro.camera.heading} /></label>
				<label>Tilt °<input type="number" step="0.5" bind:value={vitro.camera.pitch} /></label>
				<label>Roll °<input type="number" step="0.5" bind:value={vitro.camera.roll} /></label>
				<label>Lens (field of view) °<input type="number" step="0.5" bind:value={vitro.camera.fov} /></label>
			</div>
			<p class="hint">{num(vitro.camera.lat, 6)}, {num(vitro.camera.lon, 6)}. In the view: drag to look around, wheel for the lens, W A S D to move, R F up and down, Q E roll (Shift: faster). Moves grow with the height.</p>
			<button type="button" class="ghost small" onclick={() => vitro.startAt(center(), bearing())}>Start again from the map's middle</button>
		</details>

		<div class="row wrap">
			{#if vitro.media}<button type="button" class="primary" disabled={vitro.busy} onclick={() => vitro.save()} title="Keep the camera on {vitro.media.name}: its Camera (Vitro) fact, and where it was taken">Save to its page</button>{/if}
			<button type="button" class="ghost" onclick={() => (saving = true)} title="The view as a picture, with a key to the buildings in it">Save as image</button>
			<button type="button" class="ghost" onclick={() => vitro.exportFile()} title="The camera as a file">Export</button>
			<label class="btn ghost filebtn">Import<input type="file" accept=".json,application/json" onchange={importFile} /></label>
		</div>
		{#if vitro.message}<p class="notice small" role="status">{vitro.message}</p>{/if}
		{#if !vitro.media}
			<div class="save-to stack tight">
				<label for="vitro-save-to" class="small"><strong>Save it to a media page</strong>: its camera, and where it was taken</label>
				<EntityPicker id="vitro-save-to" name="vitro_save_to" kinds={['media']} placeholder="The photo's media page…" onpick={(p) => p?.slug && vitro.saveTo(p.slug)} />
				<p class="hint">Not on the site yet? <a href="/media/new?title={encodeURIComponent(photoName)}" target="_blank" rel="noopener">Upload it</a> (in a new tab, so the camera here is kept), then pick it here.</p>
			</div>
		{/if}
	{/if}
	{#if saving && vitro.photo}
		<VitroPicture
			make={picture}
			caption={captionFor({
				name: photoName,
				photoYear: vitro.media?.year ?? null,
				year,
				credit: vitro.media?.credit ?? null,
				siteName: page.data.settings?.site_name ?? 'Decaynet',
				pageUrl: vitro.media ? `${page.url.host}/e/${vitro.media.slug}` : null
			})}
			filename={pictureName(photoName, year)}
			onclose={() => (saving = false)}
		/>
	{/if}
</section>

<style>
	.vitro-panel h3 {
		margin: 4px 0 0;
		font-size: 0.95rem;
	}
	.tight {
		gap: 6px;
	}
	.filebtn {
		position: relative;
		overflow: hidden;
	}
	.filebtn input {
		position: absolute;
		inset: 0;
		opacity: 0;
		cursor: pointer;
	}
	.seg {
		display: flex;
		gap: 2px;
	}
	.seg button {
		flex: 1;
		font-size: 0.78rem;
		padding: 4px 6px;
	}
	.seg button.on {
		background: var(--rust);
		border-color: var(--rust);
		color: #fff;
	}
	.pairs {
		margin: 0;
		padding-left: 22px;
		font-size: 0.8rem;
		display: grid;
		gap: 2px;
	}
	.pairs li {
		display: flex;
		gap: 6px;
		align-items: center;
	}
	.pairs li span {
		flex: 1;
		color: var(--ink-2);
	}
	.pairs em {
		font-style: normal;
		color: var(--muted);
		margin-left: 4px;
	}
	.pairs em.bad {
		color: var(--amber);
	}
	.h {
		display: inline-flex;
		gap: 2px;
		align-items: center;
		font-size: 0.75rem;
		color: var(--muted);
	}
	.h input {
		width: 4.5em;
		padding: 1px 4px;
		font-size: 0.75rem;
	}
	.x {
		background: none;
		border: 0;
		color: var(--muted);
		padding: 0 4px;
		cursor: pointer;
	}
	.pick-now {
		color: var(--amber);
	}
	.holds {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 10px;
		align-items: center;
	}
	.check {
		display: inline-flex;
		gap: 4px;
		align-items: center;
	}
	.check input {
		width: auto;
	}
	.camera-fields .grid {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 6px;
		margin: 6px 0;
	}
	.camera-fields label {
		font-size: 0.75rem;
		display: grid;
		gap: 2px;
	}
	.linkish {
		background: none;
		border: 0;
		padding: 0;
		color: var(--rust-2);
		text-decoration: underline;
		cursor: pointer;
	}
	.wrap {
		flex-wrap: wrap;
		gap: 6px;
	}
</style>
