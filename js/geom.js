// Géométrie pure des images posées sur le board.
export const FULL = { x: 0, y: 0, w: 1, h: 1 };
export const size = (i) => ({ w: i.crop.w * i.a.w * i.s, h: i.crop.h * i.a.h2 * i.s });
export const rotate = (x, y, r) => ({ x: x * Math.cos(r) - y * Math.sin(r), y: x * Math.sin(r) + y * Math.cos(r) });

/** Point du board vers repère de l'image (centre = 0,0, sans rotation). */
export const toLocal = (i, p) => rotate(p.x - i.x, p.y - i.y, -i.rot);

export function corners(i) {
  const { w, h } = size(i);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => {
    const p = rotate(a * w / 2, b * h / 2, i.rot);
    return { x: p.x + i.x, y: p.y + i.y };
  });
}

export function contains(i, p) {
  const l = toLocal(i, p), { w, h } = size(i);
  return Math.abs(l.x) <= w / 2 && Math.abs(l.y) <= h / 2;
}

export function bbox(items) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const i of items) for (const c of corners(i)) {
    x0 = Math.min(x0, c.x); y0 = Math.min(y0, c.y); x1 = Math.max(x1, c.x); y1 = Math.max(y1, c.y);
  }
  return x0 === Infinity ? null : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export const overlaps = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/** Change le recadrage sans que l'image bouge sur le board. */
export function withCrop(i, crop) {
  const dx = (crop.x + crop.w / 2 - i.crop.x - i.crop.w / 2) * i.a.w * i.s * (i.flip ? -1 : 1);
  const dy = (crop.y + crop.h / 2 - i.crop.y - i.crop.h / 2) * i.a.h2 * i.s;
  const d = rotate(dx, dy, i.rot);
  return { ...i, crop, x: i.x + d.x, y: i.y + d.y };
}

/** Déplace un bord ou un coin de recadrage. hx, hy ∈ {-1,0,1} dans le repère écran de
 *  l'image ; (0,0) déplace le cadre entier. dx, dy : fractions de l'image affichée. */
export function dragCrop(c, hx, hy, dx, dy, flip, min = 0.02) {
  if (flip) { hx = -hx; dx = -dx; }
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  if (!hx && !hy) return { ...c, x: clamp(c.x + dx, 0, 1 - c.w), y: clamp(c.y + dy, 0, 1 - c.h) };
  let { x, y } = c, r = c.x + c.w, b = c.y + c.h;
  if (hx < 0) x = clamp(x + dx, 0, r - min);
  if (hx > 0) r = clamp(r + dx, x + min, 1);
  if (hy < 0) y = clamp(y + dy, 0, b - min);
  if (hy > 0) b = clamp(b + dy, y + min, 1);
  return { x, y, w: r - x, h: b - y };
}

/** Range des images en lignes de même hauteur, autour de leur centre actuel. */
export function pack(items, center, gap = 0.04) {
  if (!items.length) return [];
  const boxes = items.map((i) => ({ i, b: bbox([{ ...i, x: 0, y: 0 }]) }));
  const H = boxes.reduce((s, { b }) => s + b.h, 0) / boxes.length, g = H * gap;
  const row = boxes.map(({ i, b }) => ({ i, k: H / b.h, w: b.w * H / b.h }));
  const total = row.reduce((s, r) => s + r.w + g, 0);
  const width = Math.max(Math.sqrt(total * (H + g) * 1.5), ...row.map((r) => r.w));
  const out = []; let x = 0, y = 0;
  for (const r of row) {
    if (x && x + r.w > width * 1.02) { x = 0; y += H + g; }
    out.push({ ...r.i, s: r.i.s * r.k, x: x + r.w / 2, y: y + H / 2 });
    x += r.w + g;
  }
  const b = bbox(out);
  return out.map((i) => ({ ...i, x: i.x - b.x - b.w / 2 + center.x, y: i.y - b.y - b.h / 2 + center.y }));
}
