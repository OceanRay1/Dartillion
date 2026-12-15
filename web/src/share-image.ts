/**
 * A 1080×1350 result card: the night mountain with the moose where you
 * finished, your elevation, rank and five tier bars. No answers on it.
 */
import { CLIMB_RANKS, TIERS, type TierId } from '../../src/engine/tiers';
import { paintStill } from './scene/scene';
import type { ClimbRecord } from './storage';

const W = 1080;
const H = 1350;
const PX = 6; // scene pixel size on the card

const TIER_HEX: Record<TierId | 'timeout', string> = {
  prospie: '#8fa39a', tour_guide: '#b9a27a', trippee: '#6fa77f', croo: '#3f8f86', rauner: '#7b6bb0', lone_pine: '#d9a93e', timeout: '#4a5a50',
};

async function fontsReady(): Promise<void> {
  try {
    await Promise.race([
      Promise.all([
        document.fonts.load('120px Graduate'),
        document.fonts.load('600 48px "Pixelify Sans"'),
      ]),
      new Promise((r) => setTimeout(r, 1200)),
    ]);
  } catch {
    // Fallback fonts are fine.
  }
}

export async function renderShareImage(record: ClimbRecord, url = location.host): Promise<Blob> {
  await fontsReady();
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  // Scene, drawn small and scaled up crisply.
  const small = document.createElement('canvas');
  small.width = Math.ceil(W / PX);
  small.height = Math.ceil(H / PX);
  const lonePines = record.results.filter((r) => r.outcome.kind === 'accepted' && r.outcome.tier === 'lone_pine').length;
  paintStill(small.getContext('2d')!, small.width, small.height, record.elevationFt, lonePines);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(small, 0, 0, small.width * PX, small.height * PX);

  // Darken the sky behind the type.
  const shade = ctx.createLinearGradient(0, 0, 0, 760);
  shade.addColorStop(0, 'rgba(4, 13, 8, 0.6)');
  shade.addColorStop(0.75, 'rgba(4, 13, 8, 0.45)');
  shade.addColorStop(1, 'rgba(4, 13, 8, 0)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, W, 760);

  const display = 'Graduate, Rockwell, Georgia, serif';
  const pixel = '"Pixelify Sans", ui-monospace, Menlo, monospace';
  const center = (text: string, y: number, font: string, color: string, shadow?: string) => {
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    if (shadow) {
      ctx.fillStyle = shadow;
      ctx.fillText(text, W / 2, y + 10);
    }
    ctx.fillStyle = color;
    ctx.fillText(text, W / 2, y);
  };

  center('DARTILLION', 150, `64px ${display}`, '#f4eedd', '#2e6b4a');
  center(`Climb #${record.climbNumber}`, 220, `600 40px ${pixel}`, '#d9a93e');
  center(`${record.elevationFt.toLocaleString('en-US')} ft`, 380, `150px ${display}`, '#f4eedd', '#2e6b4a');
  const rank = CLIMB_RANKS.find((r) => r.id === record.rankId)?.label ?? '';
  center(rank, 460, `600 56px ${pixel}`, '#d9a93e');

  // Five tier bars.
  const barW = 120;
  const gap = 28;
  const total = record.results.length * barW + (record.results.length - 1) * gap;
  let x = (W - total) / 2;
  const baseY = 610;
  record.results.forEach((r) => {
    const tier: TierId | 'timeout' = r.outcome.kind === 'accepted' ? r.outcome.tier : 'timeout';
    const pts = r.outcome.kind === 'accepted' ? r.outcome.points : 0;
    const h = Math.max(12, Math.round((pts / 100) * 110));
    ctx.fillStyle = '#08170f';
    ctx.fillRect(x - 6, baseY - h - 6, barW + 12, h + 12);
    ctx.fillStyle = TIER_HEX[tier];
    ctx.fillRect(x, baseY - h, barW, h);
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.fillRect(x, baseY - 6, barW, 6);
    x += barW + gap;
  });

  // Footer strip.
  ctx.fillStyle = '#08170f';
  ctx.fillRect(0, H - 110, W, 110);
  ctx.fillStyle = '#1b3f2c';
  ctx.fillRect(0, H - 110, W, 6);
  const bestTier = record.results.reduce<TierId | null>((best, r) => {
    if (r.outcome.kind !== 'accepted') return best;
    return !best || TIERS[r.outcome.tier].points > TIERS[best].points ? r.outcome.tier : best;
  }, null);
  ctx.font = `600 36px ${pixel}`;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#d9a93e';
  ctx.fillText(record.relaxed ? 'relaxed timer' : bestTier ? `best: ${TIERS[bestTier].label}` : '', 60, H - 45);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#f4eedd';
  ctx.fillText(url, W - 60, H - 45);

  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/png'));
}
