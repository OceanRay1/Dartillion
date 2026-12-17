import { App } from './app';
import { httpApi } from './api';
import { createAltimeter } from './altimeter';
import { Sound } from './audio';
import { createEffects } from './effects';
import { Scene } from './scene/scene';
import { prefersReducedMotion } from './ui/dom';
import { renderTopbar, trackVisualViewport } from './shell';
import { createZoneRail } from './zone-rail';
import { browserBackend, createStore } from './storage';
import { createSheet } from './ui/sheet';
import { parseChallenge } from './share-text';

trackVisualViewport();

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

const effects = createEffects(scene, sound);
createZoneRail(document.getElementById('zones')!, effects);

app = new App({
  api: httpApi,
  store,
  stage: document.getElementById('stage')!,
  root: document.getElementById('app')!,
  sheet,
  topbar,
  effects,
  altimeter: createAltimeter(document.getElementById('altimeter')!),
  previewDate: new URLSearchParams(location.search).get('date'),
  challenge: parseChallenge(location.search),
});
void app.boot();
