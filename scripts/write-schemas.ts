// Writes docs/bundle.schema.json and docs/openapi.json from src/lib/apiSchemas.ts.
// Run with `npm run docs:schemas` (Node 22.18+ runs TypeScript as is) after changing the schemas.
import { writeFileSync } from 'node:fs';
import { BUNDLE_SCHEMA, OPENAPI } from '../src/lib/apiSchemas.ts';

const out = (path: string, data: unknown) => {
	writeFileSync(new URL(`../${path}`, import.meta.url), JSON.stringify(data, null, 2) + '\n');
	console.log(`wrote ${path}`);
};
out('docs/bundle.schema.json', BUNDLE_SCHEMA);
out('docs/openapi.json', OPENAPI);
