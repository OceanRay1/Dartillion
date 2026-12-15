import { shareText } from '../../src/engine/scoring';
import type { ClimbRecord } from './storage';

export function resultText(record: ClimbRecord, url = location.origin): string {
  return `${shareText({ climbNumber: record.climbNumber, results: record.results, promptCount: record.results.length, relaxed: record.relaxed })}\n${url}`;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the legacy path
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  area.remove();
  return ok;
}

export const canNativeShare = (): boolean =>
  typeof navigator.share === 'function' && window.matchMedia('(pointer: coarse)').matches;

/** Returns 'shared', 'copied', 'cancelled' or 'failed'. */
export async function shareResult(record: ClimbRecord): Promise<'shared' | 'copied' | 'cancelled' | 'failed'> {
  const text = resultText(record);
  if (canNativeShare()) {
    try {
      await navigator.share({ text });
      return 'shared';
    } catch (e) {
      if ((e as DOMException).name === 'AbortError') return 'cancelled';
    }
  }
  return (await copyText(text)) ? 'copied' : 'failed';
}
