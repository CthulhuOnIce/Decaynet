<script lang="ts">
	import { enhance } from '$app/forms';

	let { data, form } = $props();
</script>

<svelte:head><title>Choose a password · {data.settings.site_name}</title></svelte:head>

<div class="page narrow stack">
	<h1>{data.required ? 'Choose a new password' : 'Change your password'}</h1>
	{#if data.required}
		<p>An administrator set the password for <strong>{data.email}</strong>. Choose your own before you carry on: until you do, you can read the site but not change anything.</p>
	{/if}
	<form method="post" class="card stack" use:enhance>
		{#if form?.error}<p class="notice error">{form.error}</p>{/if}
		<input type="hidden" name="next" value={data.next} />
		<div class="fields">
			<div><label for="pw">New password</label><input id="pw" name="password" type="password" minlength="8" autocomplete="new-password" required /></div>
			<div><label for="pw2">Confirm</label><input id="pw2" name="confirm" type="password" minlength="8" autocomplete="new-password" required /></div>
		</div>
		<div><button class="primary">Save password</button></div>
	</form>
	{#if data.required}
		<form method="post" action="/logout"><button class="ghost">Not you? Sign out</button></form>
	{/if}
</div>
