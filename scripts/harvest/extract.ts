/**
 * Turning fetched text into candidate names. Pure and unit-tested.
 * Wikipedia is read as wikitext; every other page is normalized to a small
 * markdown dialect first (see htmlToText), so the same `pick` rules work on
 * live pages and on saved copies.
 */
import type { Harvest } from '../../src/content/schema';

// ---------- Wikitext ----------

/** Remove templates, refs, comments, files and tables-of-markup noise. */
export function stripWikitext(text: string): string {
  let s = text.replace(/<!--[\s\S]*?-->/g, '').replace(/<ref[^>]*\/>/g, '').replace(/<ref[\s\S]*?<\/ref>/g, '');
  // Nested templates, innermost first. {{sortname|A|B}} becomes "A B" so names survive.
  for (let i = 0; i < 6; i++) {
    s = s.replace(/\{\{\s*sortname\s*\|([^|{}]+)\|([^|{}]+)[^{}]*\}\}/gi, '$1 $2');
    s = s.replace(/\{\{\s*(?:nowrap|small|lang\|[a-z-]+)\s*\|([^{}]*)\}\}/gi, '$1');
    s = s.replace(/\{\{[^{}]*\}\}/g, '');
  }
  return s.replace(/\[\[(?:File|Image):[^\]]*(?:\[\[[^\]]*\]\][^\]]*)*\]\]/gi, '');
}

/** The text under headings matching any of `wanted` (with their subsections). */
export function wikiSections(wikitext: string, wanted?: string[]): string {
  if (!wanted?.length) return wikitext;
  const lines = wikitext.split('\n');
  const out: string[] = [];
  let level = 0; // >0 while inside a wanted section
  for (const line of lines) {
    const h = /^(=+)\s*(.*?)\s*\1\s*$/.exec(line);
    if (h) {
      const depth = h[1]!.length;
      const title = h[2]!.replace(/\[\[|\]\]|'''|''/g, '').toLowerCase();
      if (level && depth <= level) level = 0;
      if (!level && wanted.some((w) => title.includes(w.toLowerCase()))) level = depth;
      if (level) out.push(line);
      continue;
    }
    if (level) out.push(line);
  }
  return out.join('\n');
}

const SKIP_NS = /^(file|image|category|wikt|wiktionary|wikipedia|help|template|portal|special|talk|user|module|draft|s|commons|meta|w|d|:category)\s*:/i;

export function wikiLinks(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g)) {
    const target = m[1]!.trim();
    if (SKIP_NS.test(target)) continue;
    out.push((m[2] ?? target).trim());
  }
  return out;
}

/** Wikitext markup to plain text (links become their labels). */
export function wikiPlain(text: string): string {
  return text
    .replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?\]\]/g, '$1')
    .replace(/\[https?:\/\/\S+\s+([^\]]+)\]/g, '$1')
    .replace(/'''?/g, '')
    .replace(/<[^>]+>/g, '')
    .trim();
}

export function pickWikitext(raw: string, spec: Pick<Harvest, 'sections' | 'pick' | 'pattern' | 'between'>): string[] {
  let text = wikiSections(stripWikitext(raw), spec.sections);
  if (spec.between) text = between(text, spec.between);
  if (spec.pattern) return byPattern(text, spec.pattern).map(wikiPlain);
  switch (spec.pick) {
    case 'links':
      return wikiLinks(text);
    case 'headings':
      return [...text.matchAll(/^=+\s*(.*?)\s*=+\s*$/gm)].map((m) => wikiPlain(m[1]!));
    case 'bold':
      return [...text.matchAll(/'''([^']+)'''/g)].map((m) => wikiPlain(m[1]!));
    case 'cells':
      return text
        .split(/\n\|-/)
        .map((row) => row.split('\n').find((l) => /^\|(?![}+-])/.test(l)))
        .filter((l): l is string => !!l)
        .map((l) => wikiPlain(l.replace(/^\|/, '').split(/\|\||(?<!\[\[[^\]]*)\|(?![^[]*\]\])/)[0] ?? ''));
    case 'lines':
      return text.split('\n').map(wikiPlain);
    case 'table':
      // Every cell of every table row (cells reads only the first column).
      return text
        .split(/\n\|-/)
        .flatMap((row) => row.split('\n').filter((l) => /^[|!](?![}+-])/.test(l)))
        .flatMap((l) => l.replace(/^[|!]/, '').split(/\|\||!!/))
        .map((cell) => {
          // Drop cell attributes: 'colspan="2" style="…" | Sailing' → 'Sailing'.
          const parts = cell.split(/(?<!\[\[[^\]]*)\|(?![^[]*\]\])/);
          return wikiPlain(parts.length > 1 && /=/.test(parts[0]!) ? parts.slice(1).join('|') : cell);
        });
    case 'bullets':
    default:
      // A bullet's name is its first link if it has one, otherwise its text.
      return text
        .split('\n')
        .filter((l) => /^[*#]+/.test(l))
        .map((l) => {
          const body = l.replace(/^[*#:;]+\s*/, '');
          const first = wikiLinks(body)[0];
          return first && body.trim().startsWith('[[') ? first : wikiPlain(body);
        });
  }
}

// ---------- Pages (normalized markdown) ----------

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', hellip: '…', szlig: 'ß' };
// Accented letters: &eacute; &Ouml; &ntilde; &ccedil; and so on.
const ACCENTS: Record<string, string> = { acute: '\u0301', grave: '\u0300', circ: '\u0302', uml: '\u0308', tilde: '\u0303', cedil: '\u0327', ring: '\u030A' };

function decode(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-zA-Z])(acute|grave|circ|uml|tilde|cedil|ring);/g, (_, l: string, k: string) => (l + ACCENTS[k]!).normalize('NFC'))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
}

/** HTML to the markdown dialect the pick rules read: headings, bullets, bold, links, table rows. */
export function htmlToText(html: string): string {
  let s = html
    .replace(/<(script|style|noscript|svg|nav|footer|header|form)[\s\S]*?<\/\1>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '');
  s = s
    .replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_, n, t) => `\n${'#'.repeat(Number(n))} ${t}\n`)
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<\/li>/gi, '\n')
    .replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**')
    .replace(/<a\b[^>]*>([\s\S]*?)<\/a>/gi, '[$1]')
    .replace(/<tr[^>]*>/gi, '\n|')
    .replace(/<\/t[dh]>/gi, ' |')
    .replace(/<(br|p|div|section|article|dt|dd|tr|table|ul|ol)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  return decode(s)
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

export function between(text: string, [start, end]: [string, string]): string {
  const lower = text.toLowerCase();
  const a = lower.indexOf(start.toLowerCase());
  if (a < 0) return '';
  const b = lower.indexOf(end.toLowerCase(), a + start.length);
  return text.slice(a, b < 0 ? undefined : b);
}

function byPattern(text: string, pattern: string): string[] {
  return [...text.matchAll(new RegExp(pattern, 'gim'))].map((m) => m.groups?.name ?? m[1] ?? m[0]).filter(Boolean) as string[];
}

const mdPlain = (s: string) => s.replace(/\*\*|__/g, '').replace(/\[([^\]]*)\](\([^)]*\))?/g, '$1').trim();

export function pickPage(text: string, spec: Pick<Harvest, 'pick' | 'pattern' | 'between'>): string[] {
  const body = spec.between ? between(text, spec.between) : text;
  if (spec.pattern) return byPattern(body, spec.pattern).map(mdPlain);
  const lines = body.split('\n');
  switch (spec.pick) {
    case 'headings':
      return lines.filter((l) => /^#{1,6}\s/.test(l)).map((l) => mdPlain(l.replace(/^#+\s*/, '')));
    case 'bold':
      return [...body.matchAll(/\*\*([^*]+)\*\*/g)].map((m) => mdPlain(m[1]!));
    case 'links':
      return [...body.matchAll(/\[([^\]]+)\]/g)].map((m) => mdPlain(m[1]!));
    case 'cells':
      return lines.filter((l) => /^\|/.test(l) && !/^\|[\s:|-]+\|?$/.test(l)).map((l) => mdPlain(l.replace(/^\|/, '').split('|')[0] ?? ''));
    case 'lines':
      return lines.map(mdPlain);
    case 'table':
      return lines.filter((l) => /^\|/.test(l) && !/^\|[\s:|-]+\|?$/.test(l)).flatMap((l) => l.replace(/^\||\|$/g, '').split('|').map(mdPlain));
    case 'bullets':
    default:
      return lines.filter((l) => /^\s*(?:[-*+•]|\d+[.)])\s+/.test(l)).map((l) => mdPlain(l.replace(/^\s*(?:[-*+•]|\d+[.)])\s+/, '')));
  }
}
