<script lang="ts">
	import { enhance } from '$app/forms';
	import ViewPicker from '$lib/components/ViewPicker.svelte';

	let { data, form } = $props();
	const s = $derived(data.settings);
	const msg = (k: string) => (form?.section === k ? form : null);
	let captcha = $state('none');
	let lon = $state(0);
	let lat = $state(20);
	let zoom = $state(2);
	let bounds = $state('');
	// aerial photo layers added here (undefined: the database is from before them)
	type Row = { label: string; from: string; to: string; url: string; layer: string; attribution: string };
	let aerialRows = $state<Row[] | null>(null);
	const blankRow = (): Row => ({ label: '', from: '', to: '', url: '', layer: '', attribution: '' });
	$effect.pre(() => {
		aerialRows =
			s.aerial_layers === undefined
				? null
				: s.aerial_layers.map((a) => ({ label: a.label, from: String(a.from ?? ''), to: a.to && a.to !== a.from ? String(a.to) : '', url: a.url, layer: a.layer ?? '', attribution: a.attribution ?? '' }));
	});
	$effect.pre(() => {
		captcha = s.tips_captcha_provider;
		lon = s.map_center_lon;
		lat = s.map_center_lat;
		zoom = s.map_zoom;
		bounds = s.map_bounds?.join(',') ?? '';
	});
</script>

<svelte:head><title>Site settings · Admin</title></svelte:head>

{#snippet status(k: string)}
	{@const m = msg(k)}
	{#if m && 'error' in m && m.error}<p class="notice error">{m.error}</p>{/if}
	{#if m && 'ok' in m && m.ok}<p class="notice ok">{m.ok}</p>{/if}
{/snippet}

<h1>Site settings</h1>
<p class="muted">Changes apply immediately for every visitor. Last saved {new Date(s.updated_at).toLocaleString()}.</p>
{@render status('settings')}

<form method="post" action="?/save" class="stack" use:enhance={() => async ({ update }) => update({ reset: false })}>
	<section class="card">
		<h2>Identity</h2>
		<div class="fields">
			<div><label for="sn">Site name</label><input id="sn" name="site_name" value={s.site_name} required /></div>
			<div><label for="tl">Tagline</label><input id="tl" name="tagline" value={s.tagline} /></div>
			<div><label for="rn">Region</label><input id="rn" name="region_name" value={s.region_name} /></div>
		</div>
		<div class="field">
			<label for="src">Source code URL</label>
			<input id="src" name="source_code_url" type="url" value={s.source_code_url} required />
			<p class="hint">
				Decaynet is AGPL-3.0: visitors must be able to get the source of the version you run. If you change the code,
				point this at your fork.
			</p>
		</div>
		<div class="field">
			<label for="ab">About (Markdown, shown at /about)</label>
			<textarea id="ab" name="about" rows="4" style="min-height: 90px">{s.about}</textarea>
		</div>
	</section>

	<section class="card">
		<h2>Region & map</h2>
		<p class="hint">
			Decaynet works for any place: a neighborhood, a city like Detroit, a whole country, or the world. Find your area, then
			set the default view and (optionally) stop the map from panning away from it.
		</p>
		<ViewPicker bind:lon bind:lat bind:zoom bind:bounds />
		<div class="fields">
			<div><label for="lon">Center longitude</label><input id="lon" name="map_center_lon" type="number" step="any" bind:value={lon} /></div>
			<div><label for="lat">Center latitude</label><input id="lat" name="map_center_lat" type="number" step="any" bind:value={lat} /></div>
			<div><label for="z">Zoom</label><input id="z" name="map_zoom" type="number" step="0.1" min="0" max="20" bind:value={zoom} /></div>
			<div style="grid-column: span 2"><label for="mb">Pan limit (west,south,east,north)</label><input id="mb" name="map_bounds" bind:value={bounds} placeholder="none: whole world" /></div>
		</div>
		<div class="fields">
			<div><label for="dy">Default year</label><input id="dy" name="default_year" type="number" value={s.default_year} /></div>
			<div><label for="my">Earliest year on slider</label><input id="my" name="min_year" type="number" value={s.min_year} /></div>
			<div>
				<label for="sh">Storey height (ft)</label>
				<input id="sh" name="storey_height_ft" type="number" step="0.5" min="6" max="40" value={s.storey_height_ft ?? 12} />
				<small class="muted">For 3D buildings with Floors but no Height.</small>
			</div>
			<div>
				<label for="gf">The ground floor is</label>
				<select id="gf" name="ground_floor">
					<option value="1" selected={(s.ground_floor ?? 1) !== 0}>Floor 1 (as in the US)</option>
					<option value="0" selected={s.ground_floor === 0}>Floor 0 (as in the UK, Europe)</option>
				</select>
				<small class="muted">How spaces' Floor is read in 3D: with Floor 1, a space on floor 0 is a basement.</small>
			</div>
			<div>
				<label for="un">Units</label>
				<select id="un" name="units">
					<option value="metric" selected={s.units === 'metric'}>Metric (m, km)</option>
					<option value="imperial" selected={s.units === 'imperial'}>Imperial (ft, mi)</option>
				</select>
			</div>
			<div>
				<label for="af">Address format</label>
				<select id="af" name="address_format">
					<option value="number_street" selected={s.address_format === 'number_street'}>123 Main Street</option>
					<option value="street_number" selected={s.address_format === 'street_number'}>Hauptstraße 123</option>
				</select>
			</div>
			<div>
				<label for="cl">Content language</label>
				<input id="cl" name="content_language" value={s.content_language} pattern="[a-z]{'{2,3}'}(-[A-Za-z]{'{2,4}'})?" />
				<p class="hint">ISO code (en, de, fr, pl…). Used for Wikidata/OHM imports and place search.</p>
			</div>
		</div>
		<div class="fields">
			<div style="grid-column: span 2">
				<label for="bu">Modern basemap tiles (XYZ)</label>
				<input id="bu" name="basemap_url" value={s.basemap_url} required />
				<p class="hint">Use your own or a paid tile provider in production; the public OSM server is for light use.</p>
			</div>
			<div>
				<label for="bm">Basemap behaviour</label>
				<select id="bm" name="basemap_mode">
					<option value="fade" selected={s.basemap_mode === 'fade'}>Fade as you go back in time</option>
					<option value="always" selected={s.basemap_mode === 'always'}>Always visible</option>
					<option value="hidden" selected={s.basemap_mode === 'hidden'}>Hidden (historical data only)</option>
				</select>
			</div>
		</div>
		<div class="field"><label for="ba">Basemap attribution (HTML)</label><input id="ba" name="basemap_attribution" value={s.basemap_attribution} /></div>
		{#if aerialRows}
			<fieldset class="aerials">
				<legend>Aerial photo layers</legend>
				<p class="hint">
					Offered under <em>Aerial photo</em> on the map and in the workbench, beside the built-in ones (Indiana's statewide orthophotos where the map is in Indiana, and the USGS imagery). Use a
					georeferenced service: an XYZ tile address (<code>…/&#123;z&#125;/&#123;x&#125;/&#123;y&#125;.png</code>), a WMS (with its layer name), or an ArcGIS
					<code>…/MapServer</code> or <code>…/ImageServer</code> address (for a MapServer, the layer number of the year to show).
				</p>
				<input type="hidden" name="aerial_layers" value={JSON.stringify(aerialRows)} />
				{#each aerialRows as r, i (i)}
					<div class="aerial-row">
						<input aria-label="Name" placeholder="Name (Gary 1965)" bind:value={r.label} />
						<input aria-label="Year flown" placeholder="Year" inputmode="numeric" bind:value={r.from} class="yr" />
						<input aria-label="To year (if several)" placeholder="to" inputmode="numeric" bind:value={r.to} class="yr" />
						<input aria-label="Address" placeholder="https://…/MapServer" bind:value={r.url} class="url" />
						<input aria-label="Layer" placeholder="Layer" bind:value={r.layer} class="yr" />
						<input aria-label="Credit (HTML)" placeholder="Credit" bind:value={r.attribution} />
						<button type="button" class="ghost small" aria-label="Remove {r.label || 'this layer'}" onclick={() => (aerialRows = aerialRows!.filter((_, j) => j !== i))}>×</button>
					</div>
				{/each}
				<div><button type="button" class="small" onclick={() => (aerialRows = [...aerialRows!, blankRow()])}>+ Aerial layer</button></div>
			</fieldset>
		{/if}
		<div class="field">
			<label class="check">
				<input type="checkbox" name="unstated_on" checked={s.unstated_color !== null} />
				Highlight buildings with no condition yet in
				<input type="color" name="unstated_color" value={s.unstated_color ?? '#b86bd6'} aria-label="Colour for buildings with no condition" class="swatch-input" />
			</label>
			<p class="hint">Plotted buildings, sites and infrastructure with no condition recorded for the year shown are drawn in this colour, so the gaps stand out. Untick to use their kind's colour.</p>
		</div>
	</section>

	<section class="card">
		<h2>Accounts</h2>
		<label class="check"><input type="checkbox" name="allow_signups" checked={s.allow_signups} /> Allow new sign-ups</label>
		<p class="hint">
			When off, the sign-up form is hidden and anyone who still registers through the API gets the read-only role.
			To block registration entirely, also disable sign-ups in Supabase Auth settings.
		</p>
		<div class="fields">
			<div>
				<label for="dr">Role for new accounts</label>
				<select id="dr" name="default_role">
					{#each data.roles as r (r.id)}<option value={r.id} selected={s.default_role === r.id}>{r.label}</option>{/each}
				</select>
			</div>
		</div>
		<label class="check"><input type="checkbox" name="new_pages_private" checked={s.new_pages_private} /> New pages start private (hidden until published)</label>
		<p class="hint">Applies to pages created by hand, from media uploads, tips, the workbench and imports. Editors can still choose per page.</p>
		<p class="hint"><a href="/admin/roles">Edit what each role can do, including who can see private pages →</a></p>
	</section>

	<section class="card">
		<h2>Pages</h2>
		<fieldset class="choice">
			<legend>Timeline style</legend>
			<label class="check">
				<input type="radio" name="timeline_style" value="table" checked={(s.timeline_style ?? 'table') === 'table'} />
				<span><strong>Table</strong> <span class="hint">Date and details in two columns; long dates and names wrap in place.</span></span>
			</label>
			<label class="check">
				<input type="radio" name="timeline_style" value="bubbles" checked={s.timeline_style === 'bubbles'} />
				<span><strong>Bubbles</strong> <span class="hint">A dot per entry with its date; the details sit in a bubble below it.</span></span>
			</label>
		</fieldset>
		<p class="hint">Used on every page's timeline and in its printable export.</p>
	</section>

	<section class="card">
		<h2>Sources</h2>
		<label class="check"><input type="checkbox" name="archive_sources" checked={s.archive_sources ?? true} /> Save source links, and photos added as links, to the Internet Archive automatically</label>
		<p class="hint">
			Each source's link is saved to the Wayback Machine in the background (a recent existing copy is reused), and the archived copy
			is shown next to the link. This covers library sources and sources made for one page (fact and article citations). Private share links (Google Drive, Dropbox…) are never sent, and archive links typed in by hand are kept.
			{#if !data.hasServiceKey}Without <code>SUPABASE_SERVICE_ROLE_KEY</code> only new sources are archived, right after they're saved; set it to also catch up on older ones and retry failures daily.{/if}
		</p>
	</section>

	<section class="card">
		<h2>Anonymous tips</h2>
		{#if !data.hasServiceKey}
			<p class="notice error small">
				Tips need <code>SUPABASE_SERVICE_ROLE_KEY</code> set on the server: tips are written by the server after captcha and
				rate-limit checks, so guests can't bypass them. The tip form stays closed until it's set.
			</p>
		{/if}
		<label class="check"><input type="checkbox" name="tips_enabled" checked={s.tips_enabled} /> Accept tips at <a href="/tip">/tip</a></label>
		<div class="field">
			<label for="ti">Intro text on the tip page</label>
			<textarea id="ti" name="tips_intro" rows="3" style="min-height: 70px">{s.tips_intro}</textarea>
		</div>
		<div class="fields">
			<div>
				<label class="check"><input type="checkbox" name="tips_allow_images" checked={s.tips_allow_images} /> Allow images</label>
			</div>
			<div><label for="mi">Max images per tip</label><input id="mi" name="tips_max_images" type="number" min="0" max="20" value={s.tips_max_images} /></div>
			<div><label for="mb">Max image size (MB)</label><input id="mb" name="tips_max_image_mb" type="number" min="1" max="50" value={s.tips_max_image_mb} /></div>
			<div><label for="rl">Max tips per IP per hour</label><input id="rl" name="tips_rate_limit_per_hour" type="number" min="0" value={s.tips_rate_limit_per_hour} /></div>
		</div>
		<div class="fields">
			<div>
				<label for="ip">Source IP</label>
				<select id="ip" name="tips_ip_mode">
					<option value="off" selected={s.tips_ip_mode === 'off'}>Don't record (no rate limiting)</option>
					<option value="hash" selected={s.tips_ip_mode === 'hash'}>Salted hash only (rate limiting, no raw IP)</option>
					<option value="full" selected={s.tips_ip_mode === 'full'}>Full IP address (visible to tip reviewers)</option>
				</select>
				<p class="hint">Recording full IPs is personal data in many jurisdictions; say so in your privacy notice.</p>
			</div>
			<div>
				<label for="cp">Captcha</label>
				<select id="cp" name="tips_captcha_provider" bind:value={captcha}>
					<option value="none">None</option>
					<option value="turnstile">Cloudflare Turnstile</option>
					<option value="hcaptcha">hCaptcha</option>
				</select>
			</div>
			{#if captcha !== 'none'}
				<div><label for="ck">Captcha site key (public)</label><input id="ck" name="tips_captcha_site_key" value={s.tips_captcha_site_key ?? ''} /></div>
			{:else}
				<input type="hidden" name="tips_captcha_site_key" value={s.tips_captcha_site_key ?? ''} />
			{/if}
		</div>
	</section>

	<section class="card">
		<h2>Analytics</h2>
		<p class="hint">
			Count visits with Matomo, Google Analytics, or both. Only what the public can read is sent: never editing or admin pages, never
			private pages. Leave a field empty to turn that one off.
		</p>
		<div class="fields">
			<div style="grid-column: span 2">
				<label for="mu">Matomo address</label>
				<input id="mu" name="analytics_matomo_url" value={s.analytics_matomo_url ?? ''} placeholder="https://analytics.example.org/" />
			</div>
			<div>
				<label for="ms">Matomo site id</label>
				<input id="ms" name="analytics_matomo_site_id" inputmode="numeric" value={s.analytics_matomo_site_id ?? ''} placeholder="1" />
			</div>
		</div>
		<label class="check"
			><input type="checkbox" name="analytics_matomo_cookieless" checked={s.analytics_matomo_cookieless ?? true} /> Matomo without cookies (counts visits, not returning visitors;
			usually needs no consent banner)</label
		>
		<div class="field">
			<label for="ga">Google Analytics measurement id</label>
			<input id="ga" name="analytics_ga_id" value={s.analytics_ga_id ?? ''} placeholder="G-XXXXXXXXXX" style="max-width: 16em" />
			<p class="hint">GA4: <em>Admin › Data streams › your web stream</em>. Google Analytics sets cookies; in the EU and UK that needs visitors' consent.</p>
		</div>
		<label class="check"><input type="checkbox" name="analytics_skip_signed_in" checked={s.analytics_skip_signed_in ?? true} /> Don't count people who are signed in (editors, admins)</label>
		<label class="check"><input type="checkbox" name="analytics_respect_dnt" checked={s.analytics_respect_dnt ?? true} /> Don't count browsers that ask not to be tracked (Do Not Track, Global Privacy Control)</label>
		<label class="check"
			><input type="checkbox" name="analytics_ask_consent" checked={s.analytics_ask_consent ?? false} /> Ask visitors first: nothing loads until they say yes (a small banner;
			<em>Analytics choices</em> in the footer lets them change their mind)</label
		>
		<p class="hint">Page views are sent as people move around the site (it doesn't reload), and searches as site searches with their words.</p>
	</section>

	<div><button class="primary">Save settings</button></div>
</form>

<section class="card secrets">
	<h2>Secrets</h2>
	<p class="muted small">Stored in a table only the server can read. Values are never shown again after saving.</p>
	{@render status('secret')}
	<form method="post" action="?/secret" class="row" use:enhance>
		<input type="hidden" name="key" value="tips_captcha_secret" />
		<label for="cs" style="margin: 0">Captcha secret key</label>
		<span class="badge" style:color={data.secrets.tips_captcha_secret ? 'var(--moss)' : 'var(--muted)'}>
			{data.secrets.tips_captcha_secret ? 'set' : 'not set'}
		</span>
		<input id="cs" name="value" type="password" autocomplete="off" placeholder="paste new secret" style="max-width: 300px" />
		<button>Save</button>
		{#if data.secrets.tips_captcha_secret}<button name="clear" value="1" class="danger">Clear</button>{/if}
	</form>
	<form method="post" action="?/secret" class="row" use:enhance style="margin-top: 10px">
		<input type="hidden" name="key" value="ip_hash_salt" />
		<label for="salt" style="margin: 0">IP hash salt</label>
		<span class="badge" style:color={data.secrets.ip_hash_salt ? 'var(--moss)' : 'var(--muted)'}>{data.secrets.ip_hash_salt ? 'set' : 'not set'}</span>
		<input id="salt" name="value" type="password" autocomplete="off" placeholder="rotate: paste a new random string" style="max-width: 300px" />
		<button>Rotate</button>
	</form>
	<form method="post" action="?/secret" class="row" use:enhance style="margin-top: 10px">
		<input type="hidden" name="key" value="geonames_username" />
		<label for="geo" style="margin: 0">GeoNames username</label>
		<span class="badge" style:color={data.secrets.geonames_username ? 'var(--moss)' : 'var(--muted)'}>{data.secrets.geonames_username ? 'set' : 'not set'}</span>
		<input id="geo" name="value" type="password" autocomplete="off" placeholder="free account at geonames.org (enable web services)" style="max-width: 300px" />
		<button>Save</button>
		{#if data.secrets.geonames_username}<button name="clear" value="1" class="danger">Clear</button>{/if}
	</form>
	<p class="muted small">The GeoNames username is used by the <a href="/import">importer</a>. Without it, GeoNames is unavailable.</p>
</section>

<style>
	.swatch-input {
		width: 34px;
		height: 24px;
		padding: 0 2px;
		vertical-align: middle;
		cursor: pointer;
	}
	.choice {
		border: 0;
		padding: 0;
		margin: 0;
		display: grid;
		gap: 6px;
	}
	.choice legend {
		font-weight: 600;
		margin-bottom: 4px;
	}

	h2 {
		margin-top: 0;
	}
	.check {
		display: flex;
		gap: 8px;
		align-items: center;
		font-size: 0.92rem;
		color: var(--ink);
	}
	.secrets {
		margin-top: 24px;
	}
	.aerials {
		border: 1px solid var(--line-2);
		border-radius: var(--radius);
		padding: 10px 12px;
		display: grid;
		gap: 6px;
		margin: 8px 0;
	}
	.aerial-row {
		display: grid;
		grid-template-columns: 1.4fr 70px 70px 2.4fr 70px 1fr auto;
		gap: 6px;
	}
	@media (max-width: 760px) {
		.aerial-row {
			grid-template-columns: 1fr 1fr;
		}
	}
</style>
