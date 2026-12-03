/* Vista del editor de contorno: zoom y desplazamiento sobre la máscara.
   La vista es { s, ox, oy }: s = píxeles de pantalla (CSS) por píxel de la
   máscara; (ox, oy) = posición en pantalla de la esquina (0, 0) de la máscara.
   Funciones puras (sin DOM): las usa public/js/mask-editor.js y las prueba
   tests/unit/mask-view.test.js. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MaskView = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MAX_ZOOM = 16;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  /** Vista que ajusta la máscara W × H, centrada, al lienzo vw × vh. */
  function fit(vw, vh, W, H) {
    const s = Math.max(1e-6, Math.min(vw / W, vh / H));
    return { s, ox: (vw - W * s) / 2, oy: (vh - H * s) / 2 };
  }

  /** Escala mínima (ajustar) y máxima (16 × ajustar). */
  function limits(fitView) {
    return { min: fitView.s, max: fitView.s * MAX_ZOOM };
  }

  const toImage = (v, sx, sy) => ({ x: (sx - v.ox) / v.s, y: (sy - v.oy) / v.s });
  const toScreen = (v, x, y) => ({ x: v.ox + x * v.s, y: v.oy + y * v.s });

  /** Píxel de la máscara bajo el punto de pantalla (null si cae fuera). */
  function cell(v, sx, sy, W, H) {
    const p = toImage(v, sx, sy);
    const x = Math.floor(p.x);
    const y = Math.floor(p.y);
    return x < 0 || y < 0 || x >= W || y >= H ? null : { x, y };
  }

  /** Zoom por un factor manteniendo fijo el punto de pantalla (sx, sy). */
  function zoomAt(v, factor, sx, sy, lim) {
    const s = clamp(v.s * factor, lim.min, lim.max);
    const p = toImage(v, sx, sy);
    return { s, ox: sx - p.x * s, oy: sy - p.y * s };
  }

  /** Pellizco: escala por la distancia entre dedos y sigue su punto medio. */
  function pinch(v0, start, now, lim) {
    const d0 = Math.max(1, Math.hypot(start[1].x - start[0].x, start[1].y - start[0].y));
    const d1 = Math.hypot(now[1].x - now[0].x, now[1].y - now[0].y);
    const m0 = { x: (start[0].x + start[1].x) / 2, y: (start[0].y + start[1].y) / 2 };
    const m1 = { x: (now[0].x + now[1].x) / 2, y: (now[0].y + now[1].y) / 2 };
    const p = toImage(v0, m0.x, m0.y);
    const s = clamp(v0.s * (d1 / d0), lim.min, lim.max);
    return { s, ox: m1.x - p.x * s, oy: m1.y - p.y * s };
  }

  /** Sin bordes vacíos al desplazar; si la máscara entra entera, queda centrada. */
  function clampView(v, vw, vh, W, H) {
    const iw = W * v.s;
    const ih = H * v.s;
    const ox = iw <= vw ? (vw - iw) / 2 : clamp(v.ox, vw - iw, 0);
    const oy = ih <= vh ? (vh - ih) / 2 : clamp(v.oy, vh - ih, 0);
    return { s: v.s, ox, oy };
  }

  /**
   * Borde de cada pie: segmentos [x0, y0, x1, y1] (en píxeles de la máscara)
   * sobre los límites entre píxeles de distinta etiqueta y el borde de la imagen.
   */
  function outline(labels, W, H) {
    const seg = { 1: [], 2: [] };
    const add = (v, a) => {
      if (seg[v]) seg[v].push(a);
    };
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        const v = labels[y * W + x];
        // Lado izquierdo y superior de cada píxel; el derecho/inferior sólo en el borde.
        const left = x === 0 ? 0 : labels[y * W + x - 1];
        const up = y === 0 ? 0 : labels[(y - 1) * W + x];
        if (v !== left) {
          add(v, [x, y, x, y + 1]);
          add(left, [x, y, x, y + 1]);
        }
        if (v !== up) {
          add(v, [x, y, x + 1, y]);
          add(up, [x, y, x + 1, y]);
        }
        if (x === W - 1 && v) add(v, [x + 1, y, x + 1, y + 1]);
        if (y === H - 1 && v) add(v, [x, y + 1, x + 1, y + 1]);
      }
    }
    return seg;
  }

  return { MAX_ZOOM, fit, limits, toImage, toScreen, cell, zoomAt, pinch, clampView, outline };
});
