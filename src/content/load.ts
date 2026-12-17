import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parse } from 'yaml';
import type { ZodError } from 'zod';
import { PromptSchema, ScheduleSchema, SourcesFileSchema, type ContentBundle, LibraryFileSchema, AliasFileSchema } from './schema';
import type { Issue } from './issues';

function zodIssues(file: string, error: ZodError): Issue[] {
  return error.issues.map((i) => ({
    level: 'error' as const,
    code: 'schema',
    file,
    message: `${i.path.join('.') || '(root)'}: ${i.message}`,
  }));
}

function readYaml(path: string, file: string, issues: Issue[]): unknown {
  try {
    return parse(readFileSync(path, 'utf8'));
  } catch (e) {
    issues.push({ level: 'error', code: 'yaml', file, message: (e as Error).message });
    return undefined;
  }
}

/** Loads and schema-checks the content directory. Never throws on bad content. */
export function loadContent(dir: string): { content: ContentBundle; issues: Issue[] } {
  const issues: Issue[] = [];
  const rel = (p: string) => relative(process.cwd(), p) || p;

  const sourcesPath = join(dir, 'sources.yaml');
  const sourcesRaw = existsSync(sourcesPath) ? readYaml(sourcesPath, rel(sourcesPath), issues) : {};
  const sources = SourcesFileSchema.safeParse(sourcesRaw ?? {});
  if (!sources.success) issues.push(...zodIssues(rel(sourcesPath), sources.error));

  const libraryPath = join(dir, 'harvest-library.yaml');
  const libraryRaw = existsSync(libraryPath) ? readYaml(libraryPath, rel(libraryPath), issues) : {};
  const library = LibraryFileSchema.safeParse(libraryRaw ?? {});
  if (!library.success) issues.push(...zodIssues(rel(libraryPath), library.error));

  const aliasesPath = join(dir, 'aliases.yaml');
  const aliasesRaw = existsSync(aliasesPath) ? readYaml(aliasesPath, rel(aliasesPath), issues) : [];
  const aliasGroups = AliasFileSchema.safeParse(aliasesRaw ?? []);
  if (!aliasGroups.success) issues.push(...zodIssues(rel(aliasesPath), aliasGroups.error));

  const schedulePath = join(dir, 'schedule.yaml');
  const scheduleRaw = existsSync(schedulePath) ? readYaml(schedulePath, rel(schedulePath), issues) : undefined;
  const schedule = ScheduleSchema.safeParse(scheduleRaw ?? { launch: '2027-01-01', days: [] });
  if (!schedule.success) issues.push(...zodIssues(rel(schedulePath), schedule.error));

  const promptsDir = join(dir, 'prompts');
  const prompts: ContentBundle['prompts'] = [];
  const files = existsSync(promptsDir) ? readdirSync(promptsDir).filter((f) => f.endsWith('.yaml')).sort() : [];
  for (const f of files) {
    const path = join(promptsDir, f);
    const raw = readYaml(path, rel(path), issues);
    if (raw === undefined) continue;
    const parsed = PromptSchema.safeParse(raw);
    if (!parsed.success) {
      issues.push(...zodIssues(rel(path), parsed.error));
      continue;
    }
    prompts.push({ file: rel(path), prompt: parsed.data });
  }

  return {
    content: {
      sources: sources.success ? sources.data : {},
      library: library.success ? library.data : {},
      aliases: aliasGroups.success ? aliasGroups.data : [],
      prompts,
      schedule: schedule.success ? schedule.data : { launch: '2027-01-01', days: [] },
    },
    issues,
  };
}
