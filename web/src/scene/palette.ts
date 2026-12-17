/**
 * Every colour the scene paints, in one place. The mountain is cel-shaded:
 * each zone has a shadow, mid and lit tone, lit from the west (left), with a
 * warm rim on the west edge and a cool rim on the east. No dithering anywhere.
 */
export interface ZoneTones { s: string; m: string; l: string }

/** Lodj woods, spruce-fir, krummholz, the ridge, the summit cone. */
export const ZONE_TONES: readonly ZoneTones[] = [
  { s: '#0b1b14', m: '#10251b', l: '#152f20' },
  { s: '#09170f', m: '#0d2016', l: '#122a1c' },
  { s: '#1b2c25', m: '#25392e', l: '#334a39' },
  { s: '#26333c', m: '#36454e', l: '#566066' },
  { s: '#6f8190', m: '#98a7b0', l: '#d2cdc0' },
];
export const RIM_WEST = '#d79a5a';
export const RIM_EAST = '#47606f';

export const SKY_NIGHT: ReadonlyArray<[string, number]> = [['#030a07', 0], ['#06140d', 0.5], ['#0b2117', 1]];
export const SKY_DAWN: ReadonlyArray<[string, number]> = [['#1a1840', 0], ['#4a2a5a', 0.34], ['#b5554a', 0.66], ['#f2a65a', 0.84], ['#ffd58a', 1]];
export const FAR_RIDGES = [
  { fill: '#22343a', rim: '#3c5258' },
  { fill: '#1a2a30', rim: '#30454a' },
  { fill: '#132228', rim: '#24383c' },
] as const;
export const CLOUD = ['#9fa9a6', '#c3cac5'] as const;
export const SUN = '#ffd27a';
export const STAR = '#f4eedd';
export const TRAIL = '#f0c25a';
export const TRAIL_CASE = '#140d07';
export const LANTERN = '#f2c14e';

/** Sprite palettes, keyed by the letters the sprites use. G is the lit side, g the shade. */
export const PAL = {
  // Forest tones sit close together on purpose: fewer bright specks behind the UI.
  pine: { G: '#183522', g: '#0f2419', t: '#07130d' },
  pineDark: { G: '#0c1e15', g: '#08150e', t: '#050d09' },
  spire: { G: '#15321f', g: '#0b1f15', t: '#06110b' },
  birch: { w: '#b9b3a2', k: '#1a1a14', G: '#22452e', g: '#163424' },
  krumm: { G: '#3f6146', g: '#25392e', t: '#1b2c25' },
  flagTree: { G: '#2f5338', g: '#1c3426', t: '#2a1d12' },
  rock: { L: '#9aa09a', m: '#6c726c', s: '#424843' },
  granite: { L: '#7d878a', m: '#566066', s: '#36454e' },
  snow: { W: '#ebe5d8', w: '#b6c0c5' },
  sign: { p: '#7a5634', P: '#5a3f26', y: LANTERN },
  lodj: { r: '#3a2a1c', R: '#52392a', w: '#5c4128', y: LANTERN, c: '#2a1d12' },
  bus: { w: '#dcdcd2', y: LANTERN, l: '#fff6c0', g: '#1f6b45', k: '#0b0b0b' },
  lonePine: { G: '#ffe07a', g: '#c99630', t: '#7a5a1c' },
} as const;

/** The moose: brown coat, green knit hat, gold pom and lantern, red flair scarf. */
export const MOOSE_PAL: Record<string, string> = {
  b: '#7a5634', d: '#4a321d', a: '#e6dab8', h: '#2e6b4a', p: '#d9a93e', e: '#0e2419', n: '#c08b5c', l: LANTERN, f: '#c8553d',
};
/** Pixels with nothing above them catch the light. */
export const MOOSE_TOPLIGHT: Record<string, string> = { b: '#a8794a', h: '#4f9a6c', a: '#fff4d8', n: '#e0ad7c' };
export const OUTLINE = '#0a0705';
