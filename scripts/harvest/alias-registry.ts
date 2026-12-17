/**
 * Adds nickname groups to content/aliases.yaml without duplicating what is
 * already there and without disturbing the file's comments.
 *
 *   - A new group that shares a name with an existing group (ignoring case,
 *     punctuation and a leading "the") is merged into that group: only its new
 *     names are added, on the same line.
 *   - A name that already belongs to a different group is left out, so two
 *     groups never get chained together by an import.
 *   - Anything else is appended as a new group.
 *   - Running the same import again adds nothing.
 */
import { parse } from 'yaml';
import { normalizeKey } from '../../src/answers/normalize';

export interface IncomingGroup {
  names: string[];
  families?: string[];
  note?: string;
}

export interface MergeResult {
  text: string;
  /** Names newly added (in new groups or appended to existing ones). */
  namesAdded: number;
  groupsCreated: number;
  groupsExtended: number;
  /** Human-readable reasons something was left out. */
  skipped: string[];
}

const quote = (names: readonly string[]) => `[${names.map((n) => JSON.stringify(n)).join(', ')}]`;

interface Working {
  keys: Set<string>;
  names: string[];
  /** Line index of a one-line `- names: [...]` group we can edit in place, if any. */
  line: number | null;
  edited: boolean;
  /** Created by this import (written at the end, so later groups in the batch can still extend it). */
  created?: { families?: string[]; note?: string };
}

export function mergeAliasGroups(text: string, incoming: readonly IncomingGroup[], today = new Date().toISOString().slice(0, 10)): MergeResult {
  const parsed = (parse(text) ?? []) as Array<{ names?: string[] }>;
  const lines = text.split('\n');
  // Top-level list items, in order; they line up with the parsed groups when the file is tidy.
  const starts = lines.flatMap((l, i) => (/^- /.test(l) ? [i] : []));
  const aligned = starts.length === parsed.length;

  const groups: Working[] = parsed.map((g, i) => {
    const names = (g.names ?? []).map(String);
    const line = aligned && /^- names: \[.*\]\s*$/.test(lines[starts[i]!]!) ? starts[i]! : null;
    return { keys: new Set(names.map(normalizeKey)), names, line, edited: false };
  });

  const out: MergeResult = { text, namesAdded: 0, groupsCreated: 0, groupsExtended: 0, skipped: [] };

  for (const inc of incoming) {
    // Clean the incoming group: no blanks, no repeats.
    const seen = new Set<string>();
    const names = inc.names.map((n) => n.trim()).filter((n) => {
      const k = normalizeKey(n);
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    if (names.length < 2) {
      out.skipped.push(`"${names[0] ?? ''}": a nickname group needs at least two different names`);
      continue;
    }
    const hits = groups.filter((g) => names.some((n) => g.keys.has(normalizeKey(n))));
    if (hits.length > 1) {
      // Joining two groups would make their members mean the same thing everywhere. Never done silently.
      out.skipped.push(`${names.map((n) => `"${n}"`).join(', ')}: names from ${hits.length} different groups ("${hits[0]!.names[0]}", "${hits[1]!.names[0]}"…); not merged, so decide by hand`);
      continue;
    }
    const hit = hits[0];
    if (hit) {
      const elsewhere = (n: string) => groups.some((g) => g !== hit && g.keys.has(normalizeKey(n)));
      const fresh = names.filter((n) => !hit.keys.has(normalizeKey(n)));
      const usable = fresh.filter((n) => !elsewhere(n));
      for (const n of fresh.filter(elsewhere)) out.skipped.push(`"${n}" already belongs to another nickname group`);
      if (!usable.length) continue;
      if (hit.line === null && !hit.created) {
        out.skipped.push(`${usable.map((n) => `"${n}"`).join(', ')}: its group isn't a one-line "- names: [...]" entry, so add it by hand`);
        continue;
      }
      hit.names.push(...usable);
      usable.forEach((n) => hit.keys.add(normalizeKey(n)));
      hit.edited = true;
      out.namesAdded += usable.length;
      out.groupsExtended += 1;
      continue;
    }
    const usable = names.filter((n) => !groups.some((g) => g.keys.has(normalizeKey(n))));
    groups.push({ keys: new Set(usable.map(normalizeKey)), names: usable, line: null, edited: false, created: { ...(inc.families?.length ? { families: [...inc.families] } : {}), ...(inc.note ? { note: inc.note } : {}) } });
    out.namesAdded += usable.length;
    out.groupsCreated += 1;
  }

  // Rewrite edited one-line groups in place, keeping anything after the closing bracket.
  for (const g of groups) {
    if (!g.edited || g.line === null) continue;
    const m = /^(- names: )\[.*\](\s*.*)$/.exec(lines[g.line]!);
    if (m) lines[g.line] = `${m[1]}${quote(g.names)}${m[2]}`;
  }
  let result = lines.join('\n');
  const appended = groups.flatMap((g) => (g.created ? [`- names: ${quote(g.names)}`, ...(g.created.families ? [`  families: ${quote(g.created.families)}`] : []), ...(g.created.note ? [`  note: ${JSON.stringify(g.created.note)}`] : [])] : []));
  if (appended.length) {
    result = `${result.replace(/\s*$/, '')}\n\n# Imported on ${today}\n${appended.join('\n')}\n`;
  }
  out.text = result;
  return out;
}
