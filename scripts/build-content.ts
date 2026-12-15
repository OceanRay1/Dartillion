/**
 * Lints content and writes the two runtime bundles:
 *   generated/public-catalog.json        prompt text only, safe for browsers
 *   generated/answer-bank.server.json    match index and tiers, server only
 * Usage: npm run content:build [-- --production]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileContent } from '../src/content/compile';
import { GENERATED_DIR, hasErrors, loadAndLint, printIssues } from './_shared';

const production = process.argv.includes('--production');
const { content, issues } = loadAndLint({ production });
printIssues(issues, { quietWarnings: true });
if (hasErrors(issues)) {
  console.error('Build stopped: fix the errors above.');
  process.exit(1);
}

const { catalog, bank } = compileContent(content);
mkdirSync(GENERATED_DIR, { recursive: true });
writeFileSync(join(GENERATED_DIR, 'public-catalog.json'), JSON.stringify(catalog, null, 2) + '\n');
writeFileSync(join(GENERATED_DIR, 'answer-bank.server.json'), JSON.stringify(bank) + '\n');
console.log(`Built ${Object.keys(bank.prompts).length} prompt(s), content hash ${bank.contentHash}.`);
