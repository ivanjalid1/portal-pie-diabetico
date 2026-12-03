'use strict';

const MV = require('../../public/js/mask-view');

const W = 320;
const H = 240;

describe('Vista del editor de contorno (zoom y desplazamiento)', () => {
  test('ajustar: la máscara entra entera y centrada en el lienzo', () => {
    const v = MV.fit(1000, 600, W, H);
    expect(v.s).toBeCloseTo(2.5, 6);
    expect(v.ox).toBeCloseTo((1000 - 320 * 2.5) / 2, 6);
    expect(v.oy).toBeCloseTo(0, 6);
    const t = MV.fit(400, 900, W, H);
    expect(t.s).toBeCloseTo(1.25, 6);
    expect(t.ox).toBeCloseTo(0, 6);
    expect(t.oy).toBeCloseTo((900 - 240 * 1.25) / 2, 6);
  });

  test('pantalla ↔ máscara son inversas', () => {
    const v = { s: 7.3, ox: -812.4, oy: -301.9 };
    for (const [x, y] of [
      [0, 0],
      [123.4, 87.6],
      [319.99, 239.99],
    ]) {
      const p = MV.toScreen(v, x, y);
      const q = MV.toImage(v, p.x, p.y);
      expect(q.x).toBeCloseTo(x, 6);
      expect(q.y).toBeCloseTo(y, 6);
    }
  });

  test('zoom con la rueda: el píxel bajo el cursor no se mueve', () => {
    const v0 = MV.fit(960, 720, W, H);
    const lim = MV.limits(v0);
    const cursor = { x: 610, y: 205 };
    const antes = MV.toImage(v0, cursor.x, cursor.y);
    let v = v0;
    for (const f of [1.5, 2, 3, 0.7, 4]) {
      v = MV.zoomAt(v, f, cursor.x, cursor.y, lim);
      const p = MV.toImage(v, cursor.x, cursor.y);
      expect(p.x).toBeCloseTo(antes.x, 6);
      expect(p.y).toBeCloseTo(antes.y, 6);
    }
    expect(v.s).toBeGreaterThan(v0.s);
  });

  test('el zoom se limita entre «ajustar» y 16 ×', () => {
    const v0 = MV.fit(960, 720, W, H);
    const lim = MV.limits(v0);
    expect(MV.zoomAt(v0, 0.1, 480, 360, lim).s).toBeCloseTo(v0.s, 6);
    expect(MV.zoomAt(v0, 1000, 480, 360, lim).s).toBeCloseTo(v0.s * 16, 6);
  });

  test('desplazar: con zoom no deja bordes vacíos; sin zoom vuelve al centro', () => {
    const vw = 960;
    const vh = 720;
    const v0 = MV.fit(vw, vh, W, H);
    const z = { s: v0.s * 4, ox: 500, oy: -99999 };
    const c = MV.clampView(z, vw, vh, W, H);
    expect(c.ox).toBe(0);
    expect(c.oy).toBeCloseTo(vh - H * z.s, 6);
    const c2 = MV.clampView({ s: v0.s, ox: 300, oy: -40 }, vw, vh, W, H);
    expect(c2.ox).toBeCloseTo(v0.ox, 6);
    expect(c2.oy).toBeCloseTo(v0.oy, 6);
  });

  test('pellizcar: escala por la distancia y sigue el punto medio de los dedos', () => {
    const v0 = MV.fit(390, 520, W, H);
    const lim = MV.limits(v0);
    const a0 = { x: 150, y: 250 };
    const b0 = { x: 250, y: 250 };
    const centro = MV.toImage(v0, 200, 250);
    const v = MV.pinch(
      v0,
      [a0, b0],
      [
        { x: 100, y: 300 },
        { x: 300, y: 300 },
      ],
      lim,
    );
    expect(v.s).toBeCloseTo(v0.s * 2, 6);
    const p = MV.toImage(v, 200, 300);
    expect(p.x).toBeCloseTo(centro.x, 6);
    expect(p.y).toBeCloseTo(centro.y, 6);
  });

  test('el píxel de la máscara que se pinta es el que está bajo el puntero en cualquier zoom', () => {
    const v0 = MV.fit(800, 600, W, H);
    for (const zoom of [1, 2.5, 7, 16]) {
      const v = MV.zoomAt(v0, zoom, 400, 300, MV.limits(v0));
      // Centro del píxel (213, 57) en pantalla → vuelve a (213, 57).
      const sc = MV.toScreen(v, 213.5, 57.5);
      expect(MV.cell(v, sc.x, sc.y, W, H)).toEqual({ x: 213, y: 57 });
      // Fuera de la imagen → null.
      const fuera = MV.toScreen(v, -3, 10);
      expect(MV.cell(v, fuera.x, fuera.y, W, H)).toBeNull();
    }
  });

  test('el borde del contorno se arma con segmentos en los límites entre etiquetas', () => {
    // 3 × 2: un píxel «1» en (1, 0).
    const lab = Uint8Array.from([0, 1, 0, 0, 0, 0]);
    const seg = MV.outline(lab, 3, 2);
    expect(seg[2]).toHaveLength(0);
    // Cuatro lados del píxel (1,0): x 1→2, y 0→1.
    const lados = seg[1].map((s) => s.join(',')).sort();
    expect(lados).toEqual(['1,0,1,1', '1,0,2,0', '1,1,2,1', '2,0,2,1'].sort());
  });
});
