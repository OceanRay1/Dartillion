/**
 * Import drafted prompts from one YAML file (default content/inbox.yaml):
 *
 *   npm run content:import                    create them, merge nicknames, populate, lint
 *   npm run content:import -- --dry           preview: IDs, answer counts, nicknames; writes nothing
 *   npm run content:import -- other.yaml      a different file
 *   options: --offline (use only cached sources and summaries)
 *
 * The format is shown in docs/ADDING-PROMPTS.md and content/inbox.example.yaml.
 * Running it twice is safe: prompts whose text is already in the game are skipped,
 * and nicknames already in aliases.yaml aren't added again.
 */
import { resolve } from 'node:path';
import { CONTENT_DIR } from './_shared';
import { formatReport, importBatch } from './import-lib';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
try {
  const report = await importBatch({
    contentDir: CONTENT_DIR,
    inboxFile: file ? resolve(file) : resolve(CONTENT_DIR, 'inbox.yaml'),
    dry: args.includes('--dry'),
    offline: args.includes('--offline'),
  });
  console.log(formatReport(report));
  const bad = report.invalid.length > 0 || report.prompts.some((p) => p.errors.length > 0);
  if (bad) process.exitCode = 1;
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
}
