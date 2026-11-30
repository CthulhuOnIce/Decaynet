<script lang="ts">
	import { enhance } from '$app/forms';
	let { data, form } = $props();
	// a made-up password is shown once, after the form that made it
	const made = $derived(form && 'password' in form && form.password ? (form.password as string) : null);
	const rowForm = $derived(form && 'section' in form && form.section === 'row' ? form : null);
	let copied = $state(false);
	async function copy(text: string) {
		try {
			await navigator.clipboard.writeText(text);
			copied = true;
			setTimeout(() => (copied = false), 1500);
		} catch {
			/* select it by hand */
		}
	}
	const keep = () => async ({ update }: { update: (o?: { reset?: boolean }) => Promise<void> }) => update({ reset: false });
</script>

{#snippet shown(pw: string)}
	<div class="made">
		<span class="small">Password (shown only now: pass it on safely):</span>
		<code>{pw}</code>
		<button type="button" class="ghost small" onclick={() => copy(pw)}>{copied ? 'Copied' : 'Copy'}</button>
	</div>
{/snippet}

<svelte:head><title>Users · Admin</title></svelte:head>

<h1>Users</h1>
{#if !data.hasServiceKey}
	<p class="notice small">Set <code>SUPABASE_SERVICE_ROLE_KEY</code> on the server to see email addresses here.</p>
{/if}
{#if form?.error && !(form && 'section' in form && form.section === 'create')}<p class="notice error">{form.error}</p>{/if}
{#if form?.ok && !(form && 'section' in form && form.section === 'create')}<p class="notice ok">{form.ok}</p>{/if}
{#if rowForm && made}{@render shown(made)}{/if}

<details class="card create" open={!!(form && 'section' in form && form.section === 'create' && form.error)}>
	<summary><strong>+ New account</strong> <span class="muted small">for someone who'll sign in with a password you give them</span></summary>
	{#if !data.hasServiceKey}
		<p class="notice small">Making accounts needs <code>SUPABASE_SERVICE_ROLE_KEY</code> set on the server.</p>
	{:else}
		<form method="post" action="?/create" class="stack" use:enhance={keep}>
			{#if form && 'section' in form && form.section === 'create' && form.error}<p class="notice error">{form.error}</p>{/if}
			<div class="fields">
				<div><label for="nu-email">Email</label><input id="nu-email" name="email" type="email" autocomplete="off" required /></div>
				<div><label for="nu-name">Display name</label><input id="nu-name" name="display_name" placeholder="from the email if empty" /></div>
				<div>
					<label for="nu-role">Role</label>
					<select id="nu-role" name="role">
						{#each data.roles as r (r.id)}<option value={r.id} selected={r.id === data.defaultRole}>{r.label}</option>{/each}
					</select>
				</div>
				<div><label for="nu-pw">Password</label><input id="nu-pw" name="password" type="text" minlength="8" autocomplete="new-password" placeholder="empty: make one up" /></div>
			</div>
			<label class="check"><input type="checkbox" name="must_change" checked /> They choose a new password when they first sign in</label>
			<div><button class="primary">Make the account</button></div>
		</form>
	{/if}
</details>
{#if form && 'section' in form && form.section === 'create' && form.ok}
	<div class="notice ok">
		{form.ok} They can sign in now{'must' in form && form.must ? ', and will choose their own password first' : ''}.
		{#if made}{@render shown(made)}{/if}
	</div>
{/if}

<form method="get" class="row filters">
	<input name="q" value={data.q} placeholder="Search display names" style="max-width: 280px" />
	<select name="role" style="max-width: 180px">
		<option value="">all roles</option>
		{#each data.roles as r (r.id)}<option value={r.id} selected={data.role === r.id}>{r.label}</option>{/each}
	</select>
	<button>Filter</button>
</form>

<div class="table-wrap"><table>
	<thead><tr><th>User</th><th>Role</th><th>Status</th><th>Password</th><th>Joined</th></tr></thead>
	<tbody>
		{#each data.users as u (u.id)}
			<tr class:suspended={u.suspended}>
				<td>
					<a href="/u/{u.id}"><strong>{u.display_name}</strong></a>
					{#if data.emails[u.id]}<div class="muted small">{data.emails[u.id]}</div>{/if}
					{#if u.id === data.user?.id}<span class="muted small">(you)</span>{/if}
				</td>
				<td>
					<form method="post" action="?/setRole" use:enhance class="row">
						<input type="hidden" name="id" value={u.id} />
						<select name="role" onchange={(e) => e.currentTarget.form?.requestSubmit()} aria-label="Role for {u.display_name}">
							{#each data.roles as r (r.id)}<option value={r.id} selected={u.role === r.id}>{r.label}</option>{/each}
						</select>
					</form>
				</td>
				<td>
					<form method="post" action="?/suspend" use:enhance class="row">
						<input type="hidden" name="id" value={u.id} />
						<input type="hidden" name="suspended" value={String(!u.suspended)} />
						{#if u.suspended}
							<span class="muted small">Suspended{u.suspended_reason ? `: ${u.suspended_reason}` : ''}</span>
							<button class="ghost">Lift</button>
						{:else}
							<input name="reason" placeholder="reason" style="max-width: 140px" />
							<button class="danger">Suspend</button>
						{/if}
					</form>
				</td>
				<td class="pw">
					{#if data.mustChange[u.id]}
						<form method="post" action="?/mustChange" use:enhance={keep} class="row">
							<input type="hidden" name="id" value={u.id} />
							<input type="hidden" name="on" value="false" />
							<span class="badge">must change</span>
							<button class="ghost small" title="Stop requiring a new password">Don't require</button>
						</form>
					{/if}
					{#if data.hasServiceKey}
						<details>
							<summary class="small">Set password…</summary>
							<form method="post" action="?/setPassword" use:enhance={keep} class="stack setpw">
								<input type="hidden" name="id" value={u.id} />
								<input name="password" type="text" minlength="8" autocomplete="new-password" placeholder="empty: make one up" aria-label="New password for {u.display_name}" />
								<label class="check small"><input type="checkbox" name="must_change" checked /> Must change it at next sign-in</label>
								<div><button class="small">Set password</button></div>
							</form>
							{#if !data.mustChange[u.id]}
								<form method="post" action="?/mustChange" use:enhance={keep}>
									<input type="hidden" name="id" value={u.id} />
									<input type="hidden" name="on" value="true" />
									<button class="ghost small">Or keep it, but require a new one at next sign-in</button>
								</form>
							{/if}
						</details>
					{/if}
				</td>
				<td class="date">{u.created_at.slice(0, 10)}</td>
			</tr>
		{/each}
	</tbody>
</table></div>

<style>
	.create {
		margin-bottom: 14px;
	}
	.create summary {
		cursor: pointer;
	}
	.create form {
		margin-top: 10px;
	}
	.check {
		display: flex;
		gap: 6px;
		align-items: center;
	}
	.check input {
		width: auto;
	}
	.made {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		align-items: center;
		margin: 8px 0;
	}
	.made code {
		font-size: 1rem;
		padding: 2px 8px;
		background: var(--panel-2, rgba(0, 0, 0, 0.2));
		border-radius: 4px;
		user-select: all;
	}
	.badge {
		font-size: 0.75rem;
		padding: 1px 6px;
		border-radius: 8px;
		border: 1px solid var(--line-2);
		white-space: nowrap;
	}
	td.pw {
		min-width: 170px;
	}
	.setpw {
		margin-top: 6px;
		gap: 6px;
	}
	.filters {
		margin-top: 14px;
		margin-bottom: 14px;
	}
	tr.suspended {
		opacity: 0.6;
	}
	select {
		max-width: 170px;
	}
</style>
