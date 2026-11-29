// Lets `node` run the app's TypeScript modules for tests: resolves $lib/…, adds the .ts
// extension SvelteKit imports leave off, and stubs SvelteKit's $env modules.
import { pathToFileURL, fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const withTs = (p) => (existsSync(p) ? p : existsSync(p + '.ts') ? p + '.ts' : existsSync(path.join(p, 'index.ts')) ? path.join(p, 'index.ts') : p);

export async function resolve(spec, context, next) {
	if (spec.startsWith('$env/')) return { url: 'data:text/javascript,export const env = {};', shortCircuit: true };
	if (spec.startsWith('$lib/')) return { url: pathToFileURL(withTs(path.join(root, 'src/lib', spec.slice(5)))).href, shortCircuit: true };
	if ((spec.startsWith('./') || spec.startsWith('../')) && context.parentURL?.startsWith('file:')) {
		const p = withTs(path.resolve(path.dirname(fileURLToPath(context.parentURL)), spec));
		return { url: pathToFileURL(p).href, shortCircuit: true };
	}
	return next(spec, context);
}
