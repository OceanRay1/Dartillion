import { resolve } from 'node:path';
import { loadContent } from '../src/content/load';
import { lintContent } from '../src/content/lint';
import { formatIssue, hasErrors, type Issue } from '../src/content/issues';

export const ROOT = resolve(import.meta.dirname, '..');
export const CONTENT_DIR = resolve(ROOT, 'content');
export const GENERATED_DIR = resolve(ROOT, 'generated');

export function loadAndLint(options: { production?: boolean; minStatus?: 'verified' | 'sourced' | 'draft' } = {}) {
  const { content, issues: loadIssues } = loadContent(CONTENT_DIR);
  const issues: Issue[] = [...loadIssues, ...lintContent(content, options)];
  return { content, issues };
}

export function printIssues(issues: readonly Issue[], { quietWarnings = false } = {}): void {
  const errors = issues.filter((i) => i.level === 'error');
  const warnings = issues.filter((i) => i.level === 'warn');
  for (const i of errors) console.error(formatIssue(i));
  if (!quietWarnings) for (const i of warnings) console.warn(formatIssue(i));
  console.log(`\n${errors.length} error(s), ${warnings.length} warning(s).`);
}

export { hasErrors };
