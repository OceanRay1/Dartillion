/** Pixel icons on a 12×12 grid, drawn with rects so they stay crisp. */
const wrap = (rects: string) =>
  `<svg viewBox="0 0 12 12" aria-hidden="true" focusable="false" fill="currentColor">${rects}</svg>`;
const r = (x: number, y: number, w = 1, h = 1) => `<rect x="${x}" y="${y}" width="${w}" height="${h}"/>`;

export const ICONS = {
  help: wrap(r(4, 1, 4) + r(3, 2) + r(8, 2) + r(8, 3) + r(7, 4) + r(6, 5) + r(5, 6, 2) + r(5, 9, 2, 2)),
  stats: wrap(r(1, 7, 2, 4) + r(5, 4, 2, 7) + r(9, 1, 2, 10)),
  soundOn: wrap(r(1, 4, 2, 4) + r(3, 3, 1, 6) + r(4, 2, 1, 8) + r(5, 1, 1, 10) + r(7, 4, 1, 4) + r(9, 2, 1, 1) + r(10, 3, 1, 6) + r(9, 9, 1, 1)),
  soundOff: wrap(r(1, 4, 2, 4) + r(3, 3, 1, 6) + r(4, 2, 1, 8) + r(5, 1, 1, 10) + r(7, 4) + r(8, 5) + r(9, 6) + r(10, 7) + r(10, 4) + r(9, 5) + r(8, 6) + r(7, 7)),
  settings: wrap(r(5, 0, 2, 2) + r(5, 10, 2, 2) + r(0, 5, 2, 2) + r(10, 5, 2, 2) + r(3, 2, 6, 1) + r(2, 3, 1, 6) + r(9, 3, 1, 6) + r(3, 9, 6, 1) + r(5, 5, 2, 2)),
  close: wrap(r(2, 2) + r(3, 3) + r(4, 4) + r(5, 5, 2, 2) + r(7, 7) + r(8, 8) + r(9, 9) + r(9, 2) + r(8, 3) + r(7, 4) + r(4, 7) + r(3, 8) + r(2, 9)),
} as const;
