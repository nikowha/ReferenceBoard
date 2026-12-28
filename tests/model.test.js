import test from 'node:test';
import assert from 'node:assert/strict';
import { merge, addOnly, diff, canon, newBoard, validBoard } from '../js/model.js';
import { withCrop, corners, size, toLocal, pack, bbox, dragCrop, FULL, rotate } from '../js/geom.js';

const H = 'a'.repeat(64);
const item = (id, u, o = {}) => ({ id, a: { h: H, ext: 'jpg', t: 'webp', w: 400, h2: 200, size: 9, name: id }, x: 0, y: 0, s: 1, rot: 0, flip: false, crop: FULL, z: 0, g: null, u, ...o });
const board = (items, dead = {}, groups = {}) => ({ v: 1, id: 'b', name: 'B', nameU: 1, items: Object.fromEntries(items.map((i) => [i.id, i])), groups, dead });

test('la fusion est commutative et idempotente', () => {
  const a = board([item('1', 5, { x: 9 }), item('2', 3)], { 3: 8 });
  const b = board([item('1', 4), item('3', 7), item('4', 2)], { 2: 3 });
  const m = merge(a, b);
  assert.equal(canon(m), canon(merge(b, a)));
  assert.equal(canon(merge(m, a)), canon(m));
  assert.deepEqual(Object.keys(m.items).sort(), ['1', '4']);
  assert.equal(m.items[1].x, 9);
});
test('un élément modifié après sa suppression revient', () => {
  assert.ok(merge(board([item('1', 9)]), board([], { 1: 8 })).items[1]);
});
test('nouveautés seulement : garde les supprimés et les positions, sans les renvoyer au cloud', () => {
  const local = board([item('garde', 1), item('bouge', 1)]);
  const cloud = board([item('bouge', 5, { x: 50 }), item('neuf', 5)], { garde: 4 });
  const m = merge(local, cloud);
  assert.deepEqual(diff(local, m), { added: 1, removed: 1, changed: 1 });
  const r = addOnly(local, m);
  assert.deepEqual(Object.keys(r.items).sort(), ['bouge', 'garde', 'neuf']);
  assert.equal(r.items.bouge.x, 0);
  assert.equal(canon(merge(r, cloud)), canon(cloud));
});
test('recadrer ne déplace pas les pixels, même tourné et en miroir', () => {
  for (const flip of [false, true]) {
    const i = item('1', 1, { x: 30, y: 40, rot: 0.7, s: 2, flip });
    const pix = (j, fx, fy) => {
      const p = rotate((fx - j.crop.x - j.crop.w / 2) * j.a.w * j.s * (flip ? -1 : 1), (fy - j.crop.y - j.crop.h / 2) * j.a.h2 * j.s, j.rot);
      return [p.x + j.x, p.y + j.y];
    };
    const j = withCrop(i, { x: 0.1, y: 0.3, w: 0.4, h: 0.5 });
    pix(j, 0.2, 0.6).forEach((v, k) => assert.ok(Math.abs(v - pix(i, 0.2, 0.6)[k]) < 1e-9));
  }
});
test('le cadre de recadrage reste dans l’image', () => {
  assert.deepEqual(dragCrop(FULL, -1, -1, 0.25, 0.5, false), { x: 0.25, y: 0.5, w: 0.75, h: 0.5 });
  assert.deepEqual(dragCrop(FULL, 1, 0, 5, 0, false), FULL);
  assert.deepEqual(dragCrop(FULL, 1, 0, -0.25, 0, true), { x: 0.25, y: 0, w: 0.75, h: 1 });
});
test('ranger : aucun chevauchement, centre conservé', () => {
  const its = Array.from({ length: 23 }, (_, k) => item(String(k), 1, { s: 0.3 + k * 0.1, rot: k * 0.3 }));
  const out = pack(its, { x: 100, y: -50 });
  const b = bbox(out);
  assert.ok(Math.abs(b.x + b.w / 2 - 100) < 1e-6 && Math.abs(b.y + b.h / 2 + 50) < 1e-6);
  const bs = out.map((i) => bbox([i]));
  bs.forEach((p, i) => bs.forEach((q, j) => { if (i < j) assert.ok(p.x + p.w <= q.x + 1e-6 || q.x + q.w <= p.x + 1e-6 || p.y + p.h <= q.y + 1e-6 || q.y + q.h <= p.y + 1e-6); }));
});
test('validation des fichiers cloud', () => {
  const b = newBoard('x'); assert.ok(validBoard(b, b.id));
  assert.ok(!validBoard({ ...b, items: { 1: { id: '1' } } }, b.id));
  assert.ok(!validBoard(null, 'b'));
  assert.ok(size(item('1', 1)).w === 400 && corners(item('1', 1))[0].x === -200 && toLocal(item('1', 1), { x: 3, y: 0 }).x === 3);
});
