import { clear, h, svg } from './dom';
import { ICONS } from './icons';

/**
 * One <dialog> reused for How to play, Stats and Settings. Native dialogs
 * give focus trapping, Escape to close and inert background for free.
 */
export interface Sheet {
  open(title: string, body: Node, onClose?: () => void): void;
  close(): void;
  readonly isOpen: boolean;
}

export function createSheet(dialog: HTMLDialogElement): Sheet {
  let onClose: (() => void) | undefined;
  dialog.classList.add('sheet');
  dialog.addEventListener('close', () => {
    const cb = onClose;
    onClose = undefined;
    cb?.();
  });
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close(); // backdrop click
  });

  return {
    open(title, body, cb) {
      clear(dialog);
      const titleId = 'sheet-title';
      dialog.setAttribute('aria-labelledby', titleId);
      const close = h('button', { class: 'icon-btn sheet__close', type: 'button', 'aria-label': 'Close' }, svg(ICONS.close));
      close.addEventListener('click', () => dialog.close());
      dialog.append(
        h('div', { class: 'frame' }, close, h('div', { class: 'sheet__body' }, h('h2', { class: 'sheet__title', id: titleId }, title), body)),
      );
      onClose = cb;
      if (!dialog.open) dialog.showModal();
      close.focus();
    },
    close() {
      if (dialog.open) dialog.close();
    },
    get isOpen() {
      return dialog.open;
    },
  };
}
