let timer: ReturnType<typeof setTimeout> | undefined;

export function toast(message: string, ms = 2200): void {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = message;
  el.dataset.show = 'true';
  clearTimeout(timer);
  timer = setTimeout(() => (el.dataset.show = 'false'), ms);
}
