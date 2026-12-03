/* Corrección de máscaras: pincel por pie, goma, deshacer, opacidad, zoom,
   desplazamiento y guardado. Sirve a la herramienta local (/mascaras) y a
   «Corregir contorno» de «Revisión de fotos» (rutas en data-masks-url,
   data-save-url y data-reset-url). La máscara es una matriz de etiquetas
   320 × 240 (0 fondo, 1 pie a la izquierda de la imagen, 2 a la derecha) que
   viaja comprimida en RLE «valor:cantidad,…».
   Zoom: rueda (alrededor del cursor), botones +/−/Ajustar, teclas + − 0 y
   pellizco. Desplazar: Espacio + arrastrar, botón derecho o central, la
   herramienta «Mover» o dos dedos. La cuenta de vista está en
   public/js/mask-view.js; la imagen térmica de abajo la dibuja el visor
   (public/js/thermo-viewer.js) con la misma vista (evento «tv:vista»). */
(function () {
  'use strict';
  const root = document.querySelector('[data-mask-editor]');
  if (!root) return;
  const $ = (s) => root.querySelector(s);
  const $$ = (s) => [...root.querySelectorAll(s)];
  const key = root.dataset.key;
  const csrf = root.dataset.csrf;
  const masksUrl = root.dataset.masksUrl || `/mascaras/${key}/mascaras.json`;
  const saveUrl = root.dataset.saveUrl || `/mascaras/${key}`;
  const resetUrl = root.dataset.resetUrl || null;
  const MV = window.MaskView;
  const canvas = $('[data-overlay]');
  const ctx = canvas.getContext('2d');
  const W = Number(canvas.dataset.w) || 320;
  const H = Number(canvas.dataset.h) || 240;
  const stage = $('[data-stage]');
  const tvRoot = canvas.closest('[data-tv]');
  const cursor = $('[data-cursor]');
  const status = $('[data-status]');
  const undoBtn = $('[data-undo]');
  const toggleBtn = $('[data-toggle]');

  // Colores por etiqueta (contorno opaco + relleno translúcido).
  const COLORS = { 1: [34, 211, 238], 2: [232, 121, 249] };
  let labels = new Uint8Array(W * H);
  let sources = {};
  let origen = null;
  let tool = 1;
  let size = 6;
  let alpha = 0.35;
  let visible = true;
  let dirty = false;
  // Hasta que llega la máscara no se puede pintar, cambiar el origen, guardar
  // ni quitar la corrección: si no, la máscara que llega tarde pisaría los trazos.
  let loaded = false;
  const undo = [];

  const decode = (rle) => {
    const out = new Uint8Array(W * H);
    let i = 0;
    for (const part of rle.split(',')) {
      const [v, n] = part.split(':').map(Number);
      out.fill(v, i, i + n);
      i += n;
    }
    return out;
  };
  const encode = (arr) => {
    const out = [];
    let v = arr[0];
    let n = 0;
    for (let i = 0; i < arr.length; i += 1) {
      if (arr[i] === v) n += 1;
      else {
        out.push(`${v}:${n}`);
        v = arr[i];
        n = 1;
      }
    }
    out.push(`${v}:${n}`);
    return out.join(',');
  };

  /* ---------- Dibujo (capa de la máscara, al tamaño de pantalla) ---------- */
  // Relleno translúcido en una capa W × H (sin suavizar al ampliar) y el borde
  // de cada pie como líneas finas sobre los límites de los píxeles.
  const fillC = document.createElement('canvas');
  fillC.width = W;
  fillC.height = H;
  const fillCtx = fillC.getContext('2d');
  const img = fillCtx.createImageData(W, H);
  let view = { s: 1, ox: 0, oy: 0 };
  let fitView = view;
  let vw = 1;
  let vh = 1;
  let k = 1; // px de lienzo por px CSS
  let labelsChanged = true;
  let edges = null;
  let frame = 0;

  function rebuild() {
    const d = img.data;
    const fill = Math.round(alpha * 255);
    for (let i = 0, o = 0; i < labels.length; i += 1, o += 4) {
      const c = COLORS[labels[i]];
      if (!c) {
        d[o + 3] = 0;
        continue;
      }
      d[o] = c[0];
      d[o + 1] = c[1];
      d[o + 2] = c[2];
      d[o + 3] = fill;
    }
    fillCtx.putImageData(img, 0, 0);
    edges = MV.outline(labels, W, H);
    for (const n of [1, 2]) {
      let c = 0;
      for (const v of labels) if (v === n) c += 1;
      const el = $(`[data-count="${n}"]`);
      if (el) el.textContent = `${c.toLocaleString('es-AR')} px`;
    }
  }

  function render() {
    frame = 0;
    if (labelsChanged) {
      rebuild();
      labelsChanged = false;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!visible) return;
    const sc = view.s * k;
    ctx.setTransform(sc, 0, 0, sc, view.ox * k, view.oy * k);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(fillC, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    // Sólo los segmentos visibles; el ancho de línea queda en px de pantalla.
    const x0 = -view.ox / view.s - 1;
    const y0 = -view.oy / view.s - 1;
    const x1 = x0 + vw / view.s + 2;
    const y1 = y0 + vh / view.s + 2;
    ctx.lineCap = 'square';
    for (const n of [1, 2]) {
      ctx.beginPath();
      for (const [ax, ay, bx, by] of edges[n]) {
        if (bx < x0 || ax > x1 || by < y0 || ay > y1) continue;
        ctx.moveTo((view.ox + ax * view.s) * k, (view.oy + ay * view.s) * k);
        ctx.lineTo((view.ox + bx * view.s) * k, (view.oy + by * view.s) * k);
      }
      ctx.lineWidth = 3 * k;
      ctx.strokeStyle = 'rgba(0,0,0,0.45)';
      ctx.stroke();
      ctx.lineWidth = 1.5 * k;
      ctx.strokeStyle = `rgb(${COLORS[n].join(',')})`;
      ctx.stroke();
    }
  }

  /** Redibuja en el próximo cuadro; changed = cambiaron las etiquetas u opacidad. */
  function draw(changed = true) {
    if (changed) labelsChanged = true;
    if (!frame) frame = requestAnimationFrame(render);
  }

  function setStatus(text, tone) {
    status.textContent = text;
    status.dataset.tone = tone || '';
  }

  function markDirty() {
    if (!dirty) setStatus('Cambios sin guardar.', 'warn');
    dirty = true;
  }

  function pushUndo() {
    undo.push(labels.slice());
    if (undo.length > 40) undo.shift();
    undoBtn.disabled = false;
  }

  function doUndo() {
    if (!loaded || !undo.length) return;
    labels = undo.pop();
    undoBtn.disabled = !undo.length;
    markDirty();
    draw();
  }

  /* ---------- Vista: zoom y desplazamiento ---------- */
  const zoomOut = $('[data-mz-val]');
  const handBtn = $('[data-mz="hand"]');
  function applyView(v) {
    view = MV.clampView(v, vw, vh, W, H);
    if (zoomOut) zoomOut.textContent = `${Math.round((view.s / fitView.s) * 100)} %`;
    if (tvRoot) tvRoot.dispatchEvent(new CustomEvent('tv:vista', { detail: { ...view, w: W, h: H } }));
    stage.classList.toggle('is-zoomed', view.s > fitView.s * 1.001);
    draw(false);
  }
  function resize() {
    const r = stage.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const prevFit = fitView;
    const ratio = view.s / prevFit.s;
    const center = MV.toImage(view, vw / 2, vh / 2);
    vw = r.width;
    vh = r.height;
    canvas.width = Math.max(1, Math.round(vw * dpr));
    canvas.height = Math.max(1, Math.round(vh * dpr));
    k = canvas.width / vw;
    fitView = MV.fit(vw, vh, W, H);
    if (!Number.isFinite(ratio) || ratio <= 1.001) applyView(fitView);
    else {
      const s = fitView.s * ratio;
      applyView({ s, ox: vw / 2 - center.x * s, oy: vh / 2 - center.y * s });
    }
  }
  const limits = () => MV.limits(fitView);
  const zoomBy = (f, sx = vw / 2, sy = vh / 2) => applyView(MV.zoomAt(view, f, sx, sy, limits()));
  const fitAll = () => applyView(fitView);
  new ResizeObserver(resize).observe(stage);
  // Pantalla completa (dentro de la página): más lugar para el lienzo.
  const fullBtn = $('[data-mz="full"]');
  function setFull(on) {
    root.classList.toggle('is-full', on);
    document.documentElement.classList.toggle('mask-full-open', on);
    if (fullBtn) {
      fullBtn.setAttribute('aria-pressed', String(on));
      const l = fullBtn.querySelector('[data-mz-full-label]');
      if (l) l.textContent = on ? 'Salir' : 'Ampliar';
    }
  }
  $$('[data-mz]').forEach((b) =>
    b.addEventListener('click', () => {
      const a = b.dataset.mz;
      if (a === 'in') zoomBy(1.5);
      else if (a === 'out') zoomBy(1 / 1.5);
      else if (a === 'fit') fitAll();
      else if (a === 'hand') setHand(!handTool);
      else if (a === 'full') setFull(!root.classList.contains('is-full'));
    }),
  );
  canvas.addEventListener(
    'wheel',
    (ev) => {
      ev.preventDefault();
      const r = canvas.getBoundingClientRect();
      const unit = ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? vh : 1;
      const dy = Math.max(-200, Math.min(200, ev.deltaY * unit));
      zoomBy(Math.exp(-dy * 0.0025), ev.clientX - r.left, ev.clientY - r.top);
      moveCursor(ev);
    },
    { passive: false },
  );
  canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());

  /* ---------- Pintado ---------- */
  let handTool = false;
  let spaceDown = false;
  function setHand(on) {
    handTool = on;
    if (handBtn) handBtn.setAttribute('aria-pressed', String(on));
    syncMode();
  }
  function syncMode() {
    const pan = handTool || spaceDown;
    stage.classList.toggle('is-pan', pan);
    stage.classList.toggle('is-panning', Boolean(panning));
    if (pan) cursor.classList.remove('is-visible');
  }
  const local = (ev) => {
    const r = canvas.getBoundingClientRect();
    return { x: ev.clientX - r.left, y: ev.clientY - r.top };
  };
  function toImage(ev) {
    const p = local(ev);
    return MV.toImage(view, p.x, p.y);
  }
  function stamp(cx, cy) {
    const r = size / 2;
    const x0 = Math.max(0, Math.floor(cx - r));
    const x1 = Math.min(W - 1, Math.ceil(cx + r));
    const y0 = Math.max(0, Math.floor(cy - r));
    const y1 = Math.min(H - 1, Math.ceil(cy + r));
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= r * r) labels[y * W + x] = tool;
      }
    }
  }
  let painting = false;
  let last = null;
  let panning = null;
  let pinching = null;
  const pointers = new Map();
  function line(a, b) {
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / Math.max(0.5, size / 4)));
    for (let s = 0; s <= steps; s += 1) stamp(a.x + ((b.x - a.x) * s) / steps, a.y + ((b.y - a.y) * s) / steps);
  }
  // El círculo del pincel sigue el tamaño en píxeles de la máscara a cualquier zoom.
  function moveCursor(ev) {
    const p = local(ev);
    const d = Math.max(4, size * view.s);
    cursor.style.width = `${d}px`;
    cursor.style.height = `${d}px`;
    cursor.style.transform = `translate(${p.x - d / 2}px, ${p.y - d / 2}px)`;
    cursor.dataset.tool = String(tool);
  }
  // Trazo descartado (empezó un pellizco): todo queda como antes del trazo.
  let beforeStroke = null;
  function cancelStroke() {
    if (!painting) return;
    painting = false;
    last = null;
    if (undo.length) labels = undo.pop();
    undoBtn.disabled = !undo.length;
    if (beforeStroke && !beforeStroke.dirty) {
      dirty = false;
      setStatus(beforeStroke.text, beforeStroke.tone);
    }
    draw();
  }
  canvas.addEventListener('pointerdown', (ev) => {
    pointers.set(ev.pointerId, local(ev));
    canvas.setPointerCapture(ev.pointerId);
    if (pointers.size === 2) {
      // Dos dedos: pellizco y desplazamiento; se descarta el trazo recién empezado.
      cancelStroke();
      panning = null;
      pinching = { v0: view, start: [...pointers.values()] };
      cursor.classList.remove('is-visible');
      return;
    }
    if (pointers.size > 2) return;
    if (ev.button === 1 || ev.button === 2 || handTool || spaceDown) {
      ev.preventDefault();
      panning = { x: ev.clientX, y: ev.clientY, v0: view };
      syncMode();
      return;
    }
    if (ev.button !== 0 || !loaded) return;
    beforeStroke = { dirty, text: status.textContent, tone: status.dataset.tone };
    pushUndo();
    painting = true;
    last = toImage(ev);
    stamp(last.x, last.y);
    markDirty();
    draw();
  });
  canvas.addEventListener('pointermove', (ev) => {
    if (pointers.has(ev.pointerId)) pointers.set(ev.pointerId, local(ev));
    if (pinching && pointers.size >= 2) {
      applyView(MV.pinch(pinching.v0, pinching.start, [...pointers.values()].slice(0, 2), limits()));
      return;
    }
    if (panning) {
      const v0 = panning.v0;
      applyView({ s: v0.s, ox: v0.ox + ev.clientX - panning.x, oy: v0.oy + ev.clientY - panning.y });
      return;
    }
    if (!(handTool || spaceDown) && ev.pointerType !== 'touch') cursor.classList.add('is-visible');
    moveCursor(ev);
    if (!painting) return;
    const p = toImage(ev);
    line(last, p);
    last = p;
    draw();
  });
  const stop = (ev) => {
    pointers.delete(ev.pointerId);
    if (pinching) {
      if (pointers.size < 2) pinching = null;
      if (pointers.size === 1) {
        // Queda un dedo: sigue desplazando, no pinta.
        const [p] = [...pointers.values()];
        const r = canvas.getBoundingClientRect();
        panning = { x: p.x + r.left, y: p.y + r.top, v0: view };
      }
      return;
    }
    if (!pointers.size) panning = null;
    painting = false;
    last = null;
    syncMode();
  };
  canvas.addEventListener('pointerup', stop);
  canvas.addEventListener('pointercancel', stop);
  canvas.addEventListener('pointerenter', (ev) => {
    if (!(handTool || spaceDown) && ev.pointerType !== 'touch') cursor.classList.add('is-visible');
  });
  canvas.addEventListener('pointerleave', () => cursor.classList.remove('is-visible'));

  /* ---------- Controles ---------- */
  const setTool = (v) => {
    tool = Number(v);
    $$('input[name="tool"]').forEach((r) => (r.checked = Number(r.value) === tool));
    cursor.dataset.tool = String(tool);
  };
  $$('input[name="tool"]').forEach((r) => r.addEventListener('change', () => setTool(r.value)));
  const sizeIn = $('[data-size]');
  const setSize = (v) => {
    size = Math.max(1, Math.min(30, Number(v)));
    sizeIn.value = String(size);
    $('[data-size-out]').textContent = String(size);
  };
  sizeIn.addEventListener('input', () => setSize(sizeIn.value));
  const alphaIn = $('[data-alpha]');
  alphaIn.addEventListener('input', () => {
    alpha = Number(alphaIn.value) / 100;
    $('[data-alpha-out]').textContent = alphaIn.value;
    draw();
  });
  const toggle = () => {
    visible = !visible;
    toggleBtn.lastChild.textContent = visible ? 'Ocultar' : 'Mostrar';
    toggleBtn.setAttribute('aria-pressed', String(!visible));
    draw(false);
  };
  toggleBtn.addEventListener('click', toggle);
  undoBtn.addEventListener('click', doUndo);

  $$('[data-source]').forEach((b) =>
    b.addEventListener('click', () => {
      const s = b.dataset.source;
      if (!loaded || !sources[s]) return;
      pushUndo();
      labels = decode(sources[s]);
      origen = s;
      $$('[data-source]').forEach((x) => x.classList.toggle('is-active', x === b));
      markDirty();
      draw();
    }),
  );

  document.addEventListener('keyup', (ev) => {
    if (ev.code === 'Space' && spaceDown) {
      spaceDown = false;
      syncMode();
    }
  });
  window.addEventListener('blur', () => {
    spaceDown = false;
    syncMode();
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && root.classList.contains('is-full')) {
      setFull(false);
      return;
    }
    if (ev.target.closest('input, textarea, select') && ev.target.type !== 'range' && ev.target.type !== 'radio')
      return;
    if (ev.code === 'Space' && !ev.target.closest('button, a, input')) {
      // Espacio + arrastrar: mover la imagen (sin desplazar la página).
      ev.preventDefault();
      if (!spaceDown) {
        spaceDown = true;
        syncMode();
      }
      return;
    }
    if (ev.ctrlKey || ev.metaKey || ev.altKey) {
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') {
        ev.preventDefault();
        doUndo();
      }
      return;
    }
    if (ev.key === '+' || ev.key === '=') zoomBy(1.5);
    else if (ev.key === '-' || ev.key === '_') zoomBy(1 / 1.5);
    else if (ev.key === '0') fitAll();
    else if (ev.key === '1' || ev.key === '2') setTool(ev.key);
    else if (ev.key.toLowerCase() === 'e') setTool(0);
    else if (ev.key === '[') setSize(size - 1);
    else if (ev.key === ']') setSize(size + 1);
    else if (ev.key.toLowerCase() === 'h') toggle();
  });

  /* La imagen de fondo (fusión, paleta, rango, alarma) la maneja el visor de
     termogramas (public/js/thermo-viewer.js); esta capa sólo dibuja la máscara. */

  /* ---------- Guardado ---------- */
  async function save(goNext) {
    if (!loaded) return;
    const btns = $$('[data-save], [data-save-next]');
    btns.forEach((b) => (b.disabled = true));
    setStatus('Guardando…');
    try {
      const res = await fetch(saveUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify({ rle: encode(labels), origen }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || body.message || 'No se pudo guardar.');
      dirty = false;
      setStatus(body.guardado || 'Guardada.', 'ok');
      const res2 = $('[data-result]');
      if (res2 && body.analisis) {
        res2.hidden = false;
        res2.textContent =
          body.analisis.antes === body.analisis.despues
            ? `Resultado del estudio recalculado con este contorno (${body.analisis.despues}).`
            : `Resultado del estudio recalculado: ${body.analisis.antes} → ${body.analisis.despues}.`;
      }
      const rb = $('[data-reset]');
      if (rb) rb.hidden = false;
      if (goNext && root.dataset.next) window.location.assign(root.dataset.next);
    } catch (err) {
      setStatus(err.message || 'No se pudo guardar.', 'danger');
    } finally {
      btns.forEach((b) => (b.disabled = false));
    }
  }
  $('[data-save]').addEventListener('click', () => save(false));
  const nextBtn = $('[data-save-next]');
  if (nextBtn) nextBtn.addEventListener('click', () => save(true));
  const resetBtn = $('[data-reset]');
  const confirmBox = $('[data-reset-confirm]');
  async function doReset() {
    resetBtn.disabled = true;
    setStatus('Quitando la corrección…');
    try {
      const res = await fetch(resetUrl, {
        method: 'POST',
        headers: { Accept: 'application/json', 'X-CSRF-Token': csrf },
      });
      if (!res.ok) throw new Error('No se pudo quitar la corrección.');
      dirty = false;
      window.location.reload();
    } catch (err) {
      setStatus(err.message, 'danger');
      resetBtn.disabled = false;
    }
  }
  // Quitar la corrección la borra: se pide confirmación dentro de la página.
  function askReset(open) {
    if (!confirmBox) return;
    confirmBox.hidden = !open;
    resetBtn.hidden = open;
    if (open) $('[data-reset-no]').focus();
    else resetBtn.focus();
  }
  if (resetBtn && resetUrl && confirmBox) {
    resetBtn.addEventListener('click', () => loaded && askReset(true));
    $('[data-reset-no]').addEventListener('click', () => askReset(false));
    confirmBox.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        ev.stopPropagation();
        askReset(false);
      }
    });
    $('[data-reset-yes]').addEventListener('click', () => {
      confirmBox.hidden = true;
      resetBtn.hidden = false;
      doReset();
    });
  }
  window.addEventListener('beforeunload', (ev) => {
    if (dirty) ev.preventDefault();
  });

  /* ---------- Carga ---------- */
  function setLoading(on) {
    root.setAttribute('aria-busy', String(on));
    const tools = $('.mask-tools');
    if (tools) tools.disabled = on;
    $$('[data-source], [data-save], [data-save-next], [data-reset]').forEach((b) => (b.disabled = on));
  }
  const readyText = status.dataset.readyText ?? status.textContent;
  const readyTone = status.dataset.tone || '';
  setLoading(true);
  setStatus('Cargando contorno…');
  fetch(masksUrl, { headers: { Accept: 'application/json' } })
    .then((r) => {
      if (!r.ok) throw new Error(String(r.status));
      return r.json();
    })
    .then((m) => {
      sources = { corregida: m.corregida, unet: m.unet, clasica: m.clasica, automatica: m.automatica };
      origen = m.base;
      // Nunca se pisan trazos: sólo se usa la máscara si nada cambió todavía.
      if (sources[m.base] && !dirty && !undo.length) labels = decode(sources[m.base]);
      loaded = true;
      setLoading(false);
      setStatus(readyText, readyTone);
      draw();
    })
    .catch(() => setStatus('No se pudo cargar el contorno. Recargá la página para intentar de nuevo.', 'danger'));
})();
