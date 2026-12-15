import { resultText as buildText } from './share-text';
import type { ClimbRecord } from './storage';

export function resultText(record: ClimbRecord, streak = 0): string {
  return buildText(record, { baseUrl: location.origin + location.pathname, streak });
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
export async function shareResult(record: ClimbRecord, streak = 0): Promise<'shared' | 'copied' | 'cancelled' | 'failed'> {
  const text = resultText(record, streak);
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
