import { App } from './app';
import { httpApi } from './api';
import { Sound } from './audio';
import { createEffects } from './effects';
import { Scene } from './scene/scene';
import { prefersReducedMotion } from './ui/dom';
import { renderMarquee, renderTopbar, trackVisualViewport } from './shell';
import { browserBackend, createStore } from './storage';
import { createSheet } from './ui/sheet';

trackVisualViewport();
renderMarquee(document.getElementById('marquee')!);

const store = createStore(browserBackend());
const sheet = createSheet(document.getElementById('sheet') as HTMLDialogElement);
let app: App | null = null;
const topbar = renderTopbar(document.getElementById('topbar')!, {
  onHelp: () => app?.openHowTo(),
  onStats: () => app?.openStats(),
  onSettings: () => app?.openSettings(),
  onToggleSound: () => app?.toggleSound(),
});
topbar.setSound(store.data.settings.sound);

let scene: Scene | null = null;
try {
  scene = new Scene(document.getElementById('scene') as HTMLCanvasElement, prefersReducedMotion);
} catch {
  scene = null; // no canvas: the game still works on a plain background
}
const sound = new Sound(() => store.data.settings.sound);

app = new App({
  api: httpApi,
  store,
  stage: document.getElementById('stage')!,
  root: document.getElementById('app')!,
  sheet,
  topbar,
  effects: createEffects(scene, sound),
  previewDate: new URLSearchParams(location.search).get('date'),
});
void app.boot();
