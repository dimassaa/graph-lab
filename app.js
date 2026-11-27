/*
 * app.js — browser UI for graph.js.
 *
 * The UI never implements an algorithm. It runs one from GraphAlgo, then
 * replays the returned event trace. Seeking backwards simply rebuilds the
 * state from event 0, which keeps playback deterministic and makes the
 * scrubber safe in both directions.
 */
'use strict';

(function () {
  const G = window.GraphAlgo;
  const PALETTE = [
    '#4cc9f0', '#f78c6b', '#3ddc97', '#ffd166', '#8b5cf6',
    '#ef476f', '#f72585', '#90be6d', '#ffb703', '#43aa8b',
  ];
  const STORAGE_KEY = 'graph-lab.v1';
  const PAD = 44;
  const NODE_R = 17;

  // ------------------------------------------------------------------ state

  let graph = { nodes: [], edges: [] };
  let pos = new Map(); // node id -> {x, y} in 0..1 canvas space
  let nextId = 0;
  let selected = null; // {kind: 'node', id} | {kind: 'edge', index}
  let hovered = null;
  let connectFrom = null;
  let dragging = null; // {id, dx, dy, moved}
  let run = null; // {key, meta, events, pseudocode, result, index, playing, extra}
  let state = freshState();
  let speed = 30;
  let acc = 0;
  let lastT = 0;
  let needRender = true;
  let lastTraceKey = '';
  let toastTimer = null;

  const $ = (sel) => document.querySelector(sel);
  let canvas, ctx, W = 0, H = 0, DPR = 1;

  // -------------------------------------------------------------- utilities

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const fmt = (v) => (v === Infinity ? '∞' : Number.isInteger(v) ? String(v) : String(Math.round(v * 1000) / 1000));
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function chips(items) {
    if (!items.length) return '<span class="muted small">none</span>';
    return `<div class="chips">${items.map((t) => `<span>${t}</span>`).join('')}</div>`;
  }

  function markCustom() {
    const sel = $('#preset');
    if (sel) sel.value = '';
  }

  function freshState() {
    const st = {
      nodeState: new Map(), edgeState: new Array(graph.edges.length).fill('idle'),
      nodeLabel: new Map(), nodeScore: new Map(), nodeColor: new Map(),
      current: null, line: null, log: [],
    };
    for (const id of graph.nodes) st.nodeState.set(id, 'idle');
    return st;
  }

  function applyEvent(ev) {
    const st = state;
    switch (ev.type) {
      case 'queue':
        st.nodeState.set(ev.node, 'frontier');
        if (ev.label !== undefined) st.nodeLabel.set(ev.node, ev.label);
        break;
      case 'visit':
        st.nodeState.set(ev.node, 'done');
        st.current = ev.node;
        if (ev.label !== undefined) st.nodeLabel.set(ev.node, ev.label);
        break;
      case 'examine':
        if (st.edgeState[ev.edge] !== 'tree') st.edgeState[ev.edge] = 'active';
        break;
      case 'tree':
        st.edgeState[ev.edge] = 'tree';
        break;
      case 'reject':
        if (st.edgeState[ev.edge] !== 'tree') st.edgeState[ev.edge] = 'rejected';
        break;
      case 'bridge':
        st.edgeState[ev.edge] = 'bridge';
        break;
      case 'improve':
        st.edgeState[ev.edge] = 'active';
        if (ev.node !== undefined && ev.label !== undefined) st.nodeLabel.set(ev.node, ev.label);
        break;
      case 'label':
        st.nodeLabel.set(ev.node, ev.text);
        break;
      case 'score':
        st.nodeScore.set(ev.node, ev.value);
        break;
      case 'color':
        st.nodeColor.set(ev.node, ev.color);
        break;
      case 'special':
        st.nodeState.set(ev.node, 'special');
        break;
      case 'finish':
        if (st.current === ev.node) st.current = null;
        break;
      case 'note':
        st.log.push(ev.text);
        if (st.log.length > 200) st.log.shift();
        break;
      default:
        break;
    }
    if (ev.line !== undefined) st.line = ev.line;
  }

  function setIndex(n) {
    if (!run) return;
    n = clamp(n, 0, run.events.length);
    if (n === run.index) return;
    if (n === 0) {
      state = freshState();
    } else if (n === run.index + 1) {
      applyEvent(run.events[run.index]);
    } else {
      state = freshState();
      for (let i = 0; i < n; i++) applyEvent(run.events[i]);
    }
    run.index = n;
    needRender = true;
    updateTimeline();
  }

  function resetRun() {
    run = null;
    state = freshState();
    lastTraceKey = '';
    $('#result').innerHTML = '<p class="muted">Pick an algorithm to trace it here.</p>';
    $('#trace').innerHTML = '<p class="muted">Pseudocode and step log appear during a run.</p>';
    updateTimeline();
    needRender = true;
  }

  // ---------------------------------------------------------------- presets

  function ellipse(count, cx, cy, rx, ry, rotate = -Math.PI / 2) {
    const out = [];
    for (let i = 0; i < count; i++) {
      const a = rotate + (i / count) * Math.PI * 2;
      out.push({ x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) });
    }
    return out;
  }

  function presetPetersen() {
    const nodes = Array.from({ length: 10 }, (_, i) => i);
    const positions = [...ellipse(5, 0.5, 0.48, 0.31, 0.37), ...ellipse(5, 0.5, 0.48, 0.135, 0.16)];
    const edges = [];
    const cw = [7, 3, 5, 4, 6];
    for (let i = 0; i < 5; i++) edges.push({ u: i, v: (i + 1) % 5, w: cw[i] });
    const star = [5, 7, 9, 6, 8, 5];
    const sw = [2, 6, 5, 3, 4];
    for (let i = 0; i < 5; i++) edges.push({ u: star[i], v: star[i + 1], w: sw[i] });
    const sp = [5, 4, 7, 6, 3];
    for (let i = 0; i < 5; i++) edges.push({ u: i, v: i + 5, w: sp[i] });
    return { nodes, edges, positions };
  }

  function presetCube() {
    const positions = [
      { x: 0.24, y: 0.62 }, { x: 0.52, y: 0.62 }, { x: 0.52, y: 0.88 }, { x: 0.24, y: 0.88 },
      { x: 0.42, y: 0.34 }, { x: 0.70, y: 0.34 }, { x: 0.70, y: 0.60 }, { x: 0.42, y: 0.60 },
    ];
    const edges = [
      [0, 1], [1, 2], [2, 3], [3, 0],
      [4, 5], [5, 6], [6, 7], [7, 4],
      [0, 4], [1, 5], [2, 6], [3, 7],
    ].map(([u, v]) => ({ u, v, w: 1 + ((u * 7 + v * 3) % 6) }));
    return { nodes: Array.from({ length: 8 }, (_, i) => i), edges, positions };
  }

  function presetGrid() {
    const n = 4;
    const nodes = [];
    const positions = [];
    const edges = [];
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        const id = r * n + c;
        nodes.push(id);
        positions.push({ x: 0.16 + c * 0.225, y: 0.2 + r * 0.2 });
        if (c > 0) edges.push({ u: id - 1, v: id, w: 1 + ((r * 3 + c * 5) % 7) });
        if (r > 0) edges.push({ u: id - n, v: id, w: 1 + ((r * 5 + c * 3) % 7) });
      }
    }
    return { nodes, edges, positions };
  }

  function presetK5() {
    const nodes = [0, 1, 2, 3, 4];
    const positions = ellipse(5, 0.5, 0.5, 0.3, 0.36);
    const edges = [];
    let w = 1;
    for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) edges.push({ u: i, v: j, w: w++ });
    return { nodes, edges, positions };
  }

  function presetBridges() {
    const positions = [
      { x: 0.16, y: 0.34 }, { x: 0.30, y: 0.18 }, { x: 0.30, y: 0.50 },
      { x: 0.64, y: 0.34 }, { x: 0.78, y: 0.18 }, { x: 0.78, y: 0.50 },
      { x: 0.9, y: 0.66 },
    ];
    const edges = [
      { u: 0, v: 1, w: 3 }, { u: 1, v: 2, w: 4 }, { u: 2, v: 0, w: 2 },
      { u: 3, v: 4, w: 5 }, { u: 4, v: 5, w: 2 }, { u: 5, v: 3, w: 6 },
      { u: 2, v: 3, w: 7 }, { u: 5, v: 6, w: 1 },
    ];
    return { nodes: [0, 1, 2, 3, 4, 5, 6], edges, positions };
  }

  function presetHouse() {
    const positions = [
      { x: 0.30, y: 0.62 }, { x: 0.66, y: 0.62 }, { x: 0.66, y: 0.86 }, { x: 0.30, y: 0.86 },
      { x: 0.48, y: 0.30 },
    ];
    const edges = [
      { u: 0, v: 1, w: 1 }, { u: 1, v: 2, w: 1 }, { u: 2, v: 3, w: 1 }, { u: 3, v: 0, w: 1 },
      { u: 0, v: 4, w: 1 }, { u: 1, v: 4, w: 1 },
    ];
    return { nodes: [0, 1, 2, 3, 4], edges, positions };
  }

  function presetRandom() {
    const n = 12;
    const nodes = Array.from({ length: n }, (_, i) => i);
    const positions = [];
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
      positions.push({
        x: clamp(0.5 + 0.36 * Math.cos(a) + (Math.random() - 0.5) * 0.06, 0.05, 0.95),
        y: clamp(0.5 + 0.38 * Math.sin(a) + (Math.random() - 0.5) * 0.06, 0.06, 0.94),
      });
    }
    const edges = [];
    const seen = new Set();
    const add = (u, v) => {
      const k = `${Math.min(u, v)}-${Math.max(u, v)}`;
      if (u === v || seen.has(k)) return false;
      seen.add(k);
      edges.push({ u, v, w: 1 + Math.floor(Math.random() * 9) });
      return true;
    };
    for (let i = 0; i < n; i++) add(i, (i + 1) % n);
    let guard = 0;
    while (edges.length < 18 && guard++ < 200) add(Math.floor(Math.random() * n), Math.floor(Math.random() * n));
    return { nodes, edges, positions };
  }

  const PRESETS = {
    petersen: presetPetersen,
    cube: presetCube,
    grid: presetGrid,
    k5: presetK5,
    bridges: presetBridges,
    house: presetHouse,
    random: presetRandom,
  };

  // ------------------------------------------------------------- graph edits

  function loadGraph(next, positions, { keepRun = false } = {}) {
    graph = { nodes: next.nodes.slice(), edges: next.edges.map((e) => ({ ...e })) };
    pos = new Map();
    const byNode = new Map();
    if (positions) {
      if (positions instanceof Map) for (const [k, v] of positions) byNode.set(k, v);
      else for (const [k, v] of Object.entries(positions)) byNode.set(k, v);
    }
    const missing = [];
    for (const id of graph.nodes) {
      let p = byNode.get(id);
      if (!p) p = byNode.get(String(id));
      if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) pos.set(id, { x: clamp(p.x, 0.03, 0.97), y: clamp(p.y, 0.03, 0.97) });
      else missing.push(id);
    }
    missing.forEach((id, i) => {
      const a = (i / Math.max(1, missing.length)) * Math.PI * 2;
      pos.set(id, { x: 0.5 + 0.3 * Math.cos(a), y: 0.5 + 0.3 * Math.sin(a) });
    });
    const numeric = graph.nodes.filter((id) => typeof id === 'number');
    nextId = numeric.length ? Math.max(...numeric) + 1 : 0;
    selected = null;
    hovered = null;
    connectFrom = null;
    dragging = null;
    if (!keepRun) resetRun();
    else needRender = true;
    refreshSelection();
    refreshStats();
    saveGraph();
    needRender = true;
  }

  function loadPreset(key) {
    const build = PRESETS[key];
    if (!build) return;
    const { nodes, edges, positions } = build();
    loadGraph({ nodes, edges }, new Map(positions.map((p, i) => [nodes[i], p])));
    const sel = $('#preset');
    if (sel) sel.value = key;
  }

  function saveGraph() {
    try {
      const positions = {};
      for (const [k, v] of pos) positions[k] = v;
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ nodes: graph.nodes, edges: graph.edges, positions, nextId }));
    } catch (_) {
      /* storage can be unavailable (private mode); the app still works */
    }
  }

  function restoreGraph() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return false;
      const data = JSON.parse(raw);
      if (!data || !Array.isArray(data.nodes) || !Array.isArray(data.edges)) return false;
      if (new Set(data.nodes).size !== data.nodes.length) return false;
      const ids = new Set(data.nodes);
      if (!data.edges.every((e) => e && ids.has(e.u) && ids.has(e.v) && Number.isFinite(e.w ?? 1))) return false;
      loadGraph({ nodes: data.nodes, edges: data.edges.map((e) => ({ ...e, w: e.w ?? 1 })) }, data.positions);
      return true;
    } catch (_) {
      return false;
    }
  }

  function addNode(nx, ny) {
    const id = nextId++;
    graph.nodes.push(id);
    pos.set(id, { x: clamp(nx, 0.04, 0.96), y: clamp(ny, 0.05, 0.95) });
    selected = { kind: 'node', id };
    resetRun();
    refreshSelection();
    refreshStats();
    markCustom();
    saveGraph();
    needRender = true;
    return id;
  }

  function addEdge(u, v) {
    if (u === v) return false;
    if (graph.edges.some((e) => (e.u === u && e.v === v) || (e.u === v && e.v === u))) {
      toast('Those nodes are already connected');
      return false;
    }
    graph.edges.push({ u, v, w: 1 });
    resetRun();
    refreshSelection();
    refreshStats();
    markCustom();
    saveGraph();
    needRender = true;
    return true;
  }

  function deleteSelection() {
    if (!selected) return;
    if (selected.kind === 'node') {
      const id = selected.id;
      graph.edges = graph.edges.filter((e) => e.u !== id && e.v !== id);
      graph.nodes = graph.nodes.filter((n) => n !== id);
      pos.delete(id);
    } else {
      graph.edges.splice(selected.index, 1);
    }
    selected = null;
    connectFrom = null;
    resetRun();
    refreshSelection();
    refreshStats();
    markCustom();
    saveGraph();
    needRender = true;
  }

  function setWeight(index, w) {
    const e = graph.edges[index];
    if (!e || !Number.isFinite(w)) return;
    e.w = w;
    resetRun();
    refreshSelection();
    markCustom();
    saveGraph();
    needRender = true;
  }

  // ----------------------------------------------------------------- canvas

  function nodeRadius(id) {
    let r = NODE_R;
    if (run && run.key === 'pagerank' && state.nodeScore.size > 0) {
      let min = Infinity, max = -Infinity;
      for (const v of state.nodeScore.values()) { min = Math.min(min, v); max = Math.max(max, v); }
      const score = state.nodeScore.get(id) ?? min;
      const t = max > min ? (score - min) / (max - min) : 0.5;
      r = 12 + 19 * Math.sqrt(t);
    }
    return r;
  }

  function pixelOf(id) {
    const p = pos.get(id);
    if (!p) return { x: W / 2, y: H / 2 };
    return { x: PAD + p.x * Math.max(1, W - 2 * PAD), y: PAD + p.y * Math.max(1, H - 2 * PAD) };
  }

  function hitTest(px, py) {
    for (let i = graph.nodes.length - 1; i >= 0; i--) {
      const id = graph.nodes[i];
      const p = pixelOf(id);
      const rr = Math.max(10, nodeRadius(id)) + 4;
      if ((px - p.x) ** 2 + (py - p.y) ** 2 <= rr * rr) return { kind: 'node', id };
    }
    for (let i = graph.edges.length - 1; i >= 0; i--) {
      const e = graph.edges[i];
      const a = pixelOf(e.u), b = pixelOf(e.v);
      if (distToSegment(px, py, a.x, a.y, b.x, b.y) <= 8) return { kind: 'edge', index: i };
    }
    return null;
  }

  function distToSegment(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1;
    const len2 = dx * dx + dy * dy;
    let t = len2 ? ((px - x1) * dx + (py - y1) * dy) / len2 : 0;
    t = clamp(t, 0, 1);
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }

  function pointerPos(ev) {
    const rect = canvas.getBoundingClientRect();
    return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
  }

  function toNormalized(px, py) {
    return {
      x: clamp((px - PAD) / Math.max(1, W - 2 * PAD), 0.04, 0.96),
      y: clamp((py - PAD) / Math.max(1, H - 2 * PAD), 0.05, 0.95),
    };
  }

  // ---------------------------------------------------------------- drawing

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function render() {
    if (!ctx) return;
    const w = W, h = H;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#0d1219';
    ctx.fillRect(0, 0, w, h);

    // Dot grid.
    ctx.fillStyle = 'rgba(120, 145, 180, 0.075)';
    for (let x = 28; x < w; x += 32) {
      for (let y = 24; y < h; y += 32) ctx.fillRect(x, y, 1.5, 1.5);
    }

    if (graph.nodes.length === 0) {
      ctx.fillStyle = '#7d8da6';
      ctx.font = '14px ui-sans-serif, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Double-click empty space to add a node', w / 2, h / 2 - 10);
      ctx.fillStyle = '#55637a';
      ctx.font = '12px ui-sans-serif, system-ui, sans-serif';
      ctx.fillText('Shift-click two nodes to connect · right-click deletes · drag to move', w / 2, h / 2 + 14);
      drawOverlay();
      return;
    }

    const st = state;
    const weightsVisible = showWeights() || (hovered && hovered.kind === 'edge');
    for (let i = 0; i < graph.edges.length; i++) {
      const e = graph.edges[i];
      const a = pixelOf(e.u), b = pixelOf(e.v);
      const ra = nodeRadius(e.u) + 2, rb = nodeRadius(e.v) + 2;
      const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
      const sx = a.x + ux * ra, sy = a.y + uy * ra;
      const tx = b.x - ux * rb, ty = b.y - uy * rb;

      const es = st.edgeState[i] || 'idle';
      let color = '#3d4a5f', width = 1.8, dash = null, alpha = run ? 0.55 : 1;
      if (es === 'active') { color = '#f2c14e'; width = 2.8; alpha = 1; }
      else if (es === 'tree') { color = '#3ddc97'; width = 3; alpha = 1; }
      else if (es === 'rejected') { color = '#6b4a5c'; width = 1.6; dash = [4, 6]; alpha = run ? 0.7 : 1; }
      else if (es === 'bridge') { color = '#ff5d73'; width = 3.4; alpha = 1; }
      if (hovered && hovered.kind === 'edge' && hovered.index === i) { width += 1.2; alpha = 1; }

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.lineCap = 'round';
      if (dash) ctx.setLineDash(dash);
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(tx, ty);
      ctx.stroke();
      ctx.restore();

      if (weightsVisible) {
        const mx = (sx + tx) / 2, my = (sy + ty) / 2;
        const text = String(e.w);
        ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
        const tw = ctx.measureText(text).width;
        ctx.save();
        ctx.fillStyle = 'rgba(13, 18, 25, 0.92)';
        ctx.strokeStyle = 'rgba(120, 145, 180, 0.25)';
        ctx.lineWidth = 1;
        roundRect(ctx, mx - tw / 2 - 4, my - 8, tw + 8, 16, 5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = es === 'idle' ? '#8fa1ba' : color;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, mx, my + 0.5);
        ctx.restore();
      }
    }

    for (const id of graph.nodes) {
      drawNode(id, st);
    }
    drawOverlay();
  }

  function drawNode(id, st) {
    const p = pixelOf(id);
    const r = nodeRadius(id);
    const ns = st.nodeState.get(id) || 'idle';
    const colorIdx = st.nodeColor.get(id);
    let fill = '#18202c', stroke = '#3c4a61', text = '#c9d5e8';

    if (colorIdx !== undefined) {
      fill = PALETTE[colorIdx % PALETTE.length];
      stroke = 'rgba(255,255,255,0.35)';
      text = '#0b1017';
    } else if (ns === 'frontier') {
      fill = '#3a331c'; stroke = '#f2c14e'; text = '#ffd479';
    } else if (ns === 'done') {
      fill = '#10322a'; stroke = '#3ddc97'; text = '#a9f5d0';
    } else if (ns === 'special') {
      fill = '#3a1b26'; stroke = '#ff5d73'; text = '#ffc2cb';
    }

    ctx.save();
    if (run && st.current === id) {
      ctx.shadowColor = ns === 'special' ? '#ff5d73' : '#f2c14e';
      ctx.shadowBlur = 22;
    }
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.lineWidth = ns === 'idle' && colorIdx === undefined ? 1.5 : 2;
    ctx.strokeStyle = stroke;
    ctx.stroke();
    if (ns === 'special') {
      ctx.beginPath();
      ctx.arc(p.x, p.y, r + 5, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 93, 115, 0.55)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    ctx.restore();

    if (selected && selected.kind === 'node' && selected.id === id) {
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = '#dbe6f7';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r + 5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    if (connectFrom === id) {
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = '#f2c14e';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r + 8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    ctx.fillStyle = text;
    ctx.font = `700 ${Math.max(10, Math.round(r * 0.62))}px ui-sans-serif, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(id), p.x, p.y + 0.5);

    const label = run && run.key === 'pagerank' && st.nodeScore.has(id)
      ? `${(st.nodeScore.get(id) * 100).toFixed(1)}%`
      : st.nodeLabel.get(id);
    if (label !== undefined && run) {
      const txt = String(label);
      ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      const y = p.y + r + 5;
      const tw = ctx.measureText(txt).width;
      ctx.fillStyle = 'rgba(13, 18, 25, 0.85)';
      roundRect(ctx, p.x - tw / 2 - 3, y - 2, tw + 6, 14, 4);
      ctx.fill();
      ctx.fillStyle = '#9db0c9';
      ctx.fillText(txt, p.x, y + 1);
    }
  }

  function drawOverlay() {
    if (!run) return;
    const label = `${run.meta.name} · ${run.index}/${run.events.length} steps`;
    ctx.save();
    ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    const tw = ctx.measureText(label).width;
    ctx.fillStyle = 'rgba(13, 18, 25, 0.82)';
    ctx.strokeStyle = 'rgba(120, 145, 180, 0.2)';
    ctx.lineWidth = 1;
    roundRect(ctx, 12, 12, tw + 20, 26, 7);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = run.playing ? '#3ddc97' : '#8fa1ba';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 22, 26);
    ctx.restore();
  }

  function showWeights() {
    return graph.edges.some((e) => e.w !== 1);
  }

  // ------------------------------------------------------------------- runs

  function runAlgorithm(key) {
    const meta = G.ALGORITHMS[key];
    if (!meta) return;
    if (graph.nodes.length === 0) { toast('Add some nodes first'); return; }
    let start = null;
    if (selected && selected.kind === 'node') start = selected.id;
    let out;
    try {
      out = meta.run(graph, { start });
    } catch (err) {
      toast(err.message || String(err));
      return;
    }
    run = {
      key, meta,
      events: out.events,
      pseudocode: out.pseudocode,
      result: out.result,
      index: 0,
      playing: true,
      extra: {},
    };
    if (key === 'coloring') {
      try {
        run.extra.exact = G.exactChromatic(graph, { nodeLimit: 250000 });
      } catch (_) {
        run.extra.exact = null;
      }
    }
    state = freshState();
    acc = 0;
    speed = clamp(Math.ceil(out.events.length / 6), 8, 240);
    const speedInput = $('#speed');
    if (speedInput) speedInput.value = String(speed);
    const speedVal = $('#speedVal');
    if (speedVal) speedVal.textContent = `${speed}/s`;
    lastTraceKey = '';
    setIndex(0);
    run.index = 0;
    updatePlayButton();
    updateTimeline();
    renderResult(key);
    needRender = true;
  }

  function togglePlay() {
    if (!run) return;
    if (run.index >= run.events.length) { setIndex(0); }
    run.playing = !run.playing;
    updatePlayButton();
    needRender = true;
  }

  function updatePlayButton() {
    const btn = $('#play');
    if (!btn) return;
    btn.textContent = run && run.playing ? 'Pause' : 'Play';
  }

  function updateTimeline() {
    const slider = $('#timeline');
    const count = $('#stepCount');
    if (count) count.textContent = run ? `${run.index} / ${run.events.length}` : '0 / 0';
    if (slider) {
      slider.max = String(run ? run.events.length : 0);
      slider.value = String(run ? run.index : 0);
      slider.disabled = !run;
    }
    updatePlayButton();
  }

  function renderResult(key) {
    const r = run.result;
    const rows = [];
    const kv = (k, v) => rows.push(`<div class="kv"><span>${k}</span><b>${v}</b></div>`);
    const block = (label, items) => rows.push(`<div class="blockLabel">${label}</div>${chips(items)}`);

    if (key === 'bfs') {
      kv('Reachable', `${r.reachable} / ${graph.nodes.length}`);
      kv('Components', r.graphComponents);
      block('BFS order', r.order.map((id) => esc(id)));
      block('Distance from start', graph.nodes.filter((id) => r.dist.get(id) < Infinity)
        .map((id) => `${esc(id)}: ${r.dist.get(id)}`));
    } else if (key === 'dfs') {
      kv('Reachable', `${r.reachable} / ${graph.nodes.length}`);
      kv('Components', r.graphComponents);
      block('Finish order', r.order.map((id) => esc(id)));
      block('discovery / finish', graph.nodes.filter((id) => r.disc.has(id))
        .map((id) => `${esc(id)}: ${r.disc.get(id)}/${r.finishTime.get(id)}`));
    } else if (key === 'components') {
      kv('Components', r.count);
      r.components.forEach((group, i) => block(`C${i} · ${group.length} node(s)`, group.map((id) => esc(id))));
    } else if (key === 'dijkstra' || key === 'bellmanFord') {
      if (key === 'bellmanFord') kv('Passes', r.passes);
      if (r.negativeCycle) {
        rows.push('<div class="warn">Negative cycle detected — shortest distances are undefined.</div>');
      } else {
        if (key === 'dijkstra' && r.negativeWeights) rows.push('<div class="warn">Negative weights present: Dijkstra is not reliable here. Try Bellman–Ford.</div>');
        kv('Reachable', `${r.reachable} / ${graph.nodes.length}`);
        block('Distance from start', graph.nodes.filter((id) => r.dist.get(id) < Infinity)
          .map((id) => `${esc(id)}: ${fmt(r.dist.get(id))}`));
      }
    } else if (key === 'prim' || key === 'kruskal') {
      kv('Total weight', r.total);
      kv('Edges used', r.mstEdges.length);
      if (key === 'prim') kv('Complete', r.complete ? 'yes' : 'no (disconnected)');
      else kv('Components', r.componentCount);
      block('Tree edges', r.mstEdges.map((i) => {
        const e = graph.edges[i];
        return `${esc(e.u)}–${esc(e.v)} · ${e.w}`;
      }));
    } else if (key === 'tarjan') {
      kv('Bridges', r.bridges.length);
      kv('Articulation points', r.articulation.length);
      block('Bridge edges', r.bridges.map((i) => `${esc(graph.edges[i].u)}–${esc(graph.edges[i].v)}`));
      block('Cut vertices', r.articulation.map((id) => esc(id)));
    } else if (key === 'coloring') {
      kv('Greedy colours', r.numColors);
      kv('Max degree Δ', r.maxDegree);
      const ex = run.extra.exact;
      if (ex) kv('Exact χ', ex.proved ? ex.chromatic : `≤ ${ex.chromatic} (search capped)`);
      const used = [...new Set(r.colors.values())].sort((a, b) => a - b);
      kv('Palette', used.map((c) => `<span class="swatch" style="background:${PALETTE[c % PALETTE.length]}"></span>`).join(''));
      block('Assignment', graph.nodes.map((id) => {
        const c = r.colors.get(id);
        return `<i class="dot" style="background:${PALETTE[c % PALETTE.length]}"></i>${esc(id)}: c${c}`;
      }));
    } else if (key === 'pagerank') {
      kv('Iterations', r.iterations);
      kv('Δ', r.delta.toExponential(2));
      const top = r.ranked.slice(0, 6).map((id) => {
        const v = r.scores.get(id);
        const pct = (v * 100).toFixed(1);
        return `<div class="rank"><span><b>${esc(id)}</b></span><span class="mono">${pct}%</span></div>
          <div class="bar"><i style="width:${Math.max(2, v * 100 * 3)}%"></i></div>`;
      }).join('');
      rows.push(`<div class="rankHead"><span>Top vertices</span><span class="mono">share</span></div>${top}`);
    } else if (key === 'eulerian') {
      if (!r.found) {
        rows.push(`<div class="warn">No Euler trail: ${esc(r.reason)}.</div>`);
      } else {
        kv('Type', r.circuit ? 'circuit (closed)' : 'trail (open)');
        kv('Edges', r.path.length - 1);
        block('Path', r.path.map((id) => esc(id)));
      }
    }

    const meta = G.ALGORITHMS[key];
    $('#result').innerHTML = `
      <div class="resultHead">
        <div><div class="resultTitle">${esc(meta.name)}</div><div class="muted small">${esc(meta.blurb)}</div></div>
        <span class="complexity">${esc(meta.complexity)}</span>
      </div>
      ${rows.join('')}
    `;
  }

  function renderTrace() {
    if (!run) return;
    const key = `${run.index}|${run.key}`;
    if (key === lastTraceKey) return;
    lastTraceKey = key;
    const lines = run.pseudocode.map((line, i) =>
      `<li class="${i === state.line ? 'hl' : ''}">${esc(line)}</li>`).join('');
    const recent = state.log.slice(-7);
    $('#trace').innerHTML = `
      <div class="pseudoWrap"><ol class="pseudo">${lines}</ol></div>
      <div class="log">${recent.map((t) => `<div>${esc(t)}</div>`).join('')}</div>
    `;
  }

  // ------------------------------------------------------------------- loop

  function tick(t) {
    const dt = lastT ? Math.min(120, t - lastT) : 0;
    lastT = t;
    if (run && run.playing) {
      acc += (dt * speed) / 1000;
      const steps = Math.floor(acc);
      if (steps > 0) {
        acc -= steps;
        for (let i = 0; i < steps && run.index < run.events.length; i++) {
          applyEvent(run.events[run.index]);
          run.index++;
        }
        if (run.index >= run.events.length) {
          run.playing = false;
          updatePlayButton();
        }
        needRender = true;
        updateTimeline();
      }
    }
    if (needRender || (run && run.playing)) {
      needRender = false;
      render();
      renderTrace();
    }
    requestAnimationFrame(tick);
  }

  // -------------------------------------------------------------------- UI

  function refreshSelection() {
    const box = $('#selection');
    if (!box) return;
    if (!selected) {
      box.innerHTML = '<p class="muted small">Nothing selected. Click a node or edge. Shift-click two nodes to connect them.</p>';
      return;
    }
    if (selected.kind === 'node') {
      const id = selected.id;
      let degree = 0;
      for (const e of graph.edges) if (e.u === id || e.v === id) degree++;
      box.innerHTML = `
        <div class="selTitle">Node <b>${esc(id)}</b></div>
        <div class="muted small">degree ${degree}${run ? ' · used as start' : ''}</div>
        <div class="row">
          <button class="btn small" id="selConnect">Connect from here</button>
          <button class="btn small danger" id="selDelete">Delete</button>
        </div>`;
      $('#selDelete').addEventListener('click', deleteSelection);
      $('#selConnect').addEventListener('click', () => { connectFrom = id; toast(`Click another node to connect to ${id}`); needRender = true; });
    } else {
      const e = graph.edges[selected.index];
      if (!e) { selected = null; refreshSelection(); return; }
      box.innerHTML = `
        <div class="selTitle">Edge <b>${esc(e.u)}–${esc(e.v)}</b></div>
        <div class="row weightRow">
          <button class="btn small" id="wMinus">−</button>
          <input id="weightInput" type="number" step="1" value="${e.w}" aria-label="Edge weight">
          <button class="btn small" id="wPlus">+</button>
          <button class="btn small danger" id="selDelete">Delete</button>
        </div>
        <div class="muted small">Weight can be negative; in an undirected graph that creates a negative cycle.</div>`;
      const input = $('#weightInput');
      input.addEventListener('change', () => setWeight(selected.index, Number(input.value)));
      $('#wMinus').addEventListener('click', () => setWeight(selected.index, Number(e.w) - 1));
      $('#wPlus').addEventListener('click', () => setWeight(selected.index, Number(e.w) + 1));
      $('#selDelete').addEventListener('click', deleteSelection);
    }
  }

  function refreshStats() {
    const stat = $('#stats');
    if (stat) stat.textContent = `${graph.nodes.length} nodes · ${graph.edges.length} edges`;
  }

  function toast(msg) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  function buildAlgorithmButtons() {
    const box = $('#algorithms');
    const groups = {};
    for (const [key, meta] of Object.entries(G.ALGORITHMS)) {
      (groups[meta.category] = groups[meta.category] || []).push([key, meta]);
    }
    box.innerHTML = Object.entries(groups).map(([group, items]) => `
      <div class="algoGroup">
        <div class="groupTitle">${esc(group)}</div>
        <div class="algoGrid">
          ${items.map(([key, meta]) => `
            <button class="btn algo" data-algo="${key}" title="${esc(meta.blurb)} (${esc(meta.complexity)})">
              <span>${esc(meta.name)}</span>
              <small>${esc(meta.complexity)}</small>
            </button>`).join('')}
        </div>
      </div>`).join('');
    box.querySelectorAll('[data-algo]').forEach((btn) => {
      btn.addEventListener('click', () => runAlgorithm(btn.dataset.algo));
    });
  }

  function setupCanvas() {
    canvas = $('#canvas');
    ctx = canvas.getContext('2d');
    const wrap = $('#canvasWrap');
    const resize = () => {
      const rect = wrap.getBoundingClientRect();
      const nw = Math.max(280, Math.round(rect.width));
      const nh = Math.max(260, Math.round(rect.height));
      const ndpr = Math.min(2, window.devicePixelRatio || 1);
      // Setting the backing-store size clears the canvas. Re-running this on
      // every observer tick (fractional layout sizes on narrow viewports) used
      // to wipe frames right after they were drawn, so bail out when nothing
      // actually changed. The display size is owned by CSS (100% × 100%).
      if (canvas.width > 0 && nw === W && nh === H && ndpr === DPR) return;
      W = nw;
      H = nh;
      DPR = ndpr;
      canvas.width = Math.round(W * DPR);
      canvas.height = Math.round(H * DPR);
      ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
      needRender = true;
    };
    resize();
    if (window.ResizeObserver) new ResizeObserver(resize).observe(wrap);
    else window.addEventListener('resize', resize);

    canvas.addEventListener('pointerdown', (ev) => {
      const p = pointerPos(ev);
      const hit = hitTest(p.x, p.y);
      if (ev.button === 2) return;
      if (hit && hit.kind === 'node') {
        selected = { kind: 'node', id: hit.id };
        if (ev.shiftKey || connectFrom !== null) {
          if (connectFrom === null) {
            connectFrom = hit.id;
          } else if (connectFrom !== hit.id) {
            if (addEdge(connectFrom, hit.id)) {
              selected = { kind: 'node', id: hit.id };
            }
            connectFrom = null;
          }
        } else {
          const px = pixelOf(hit.id);
          dragging = { id: hit.id, dx: p.x - px.x, dy: p.y - px.y, moved: false };
          canvas.setPointerCapture(ev.pointerId);
        }
        refreshSelection();
        needRender = true;
      } else if (hit && hit.kind === 'edge') {
        selected = { kind: 'edge', index: hit.index };
        connectFrom = null;
        refreshSelection();
        needRender = true;
      } else {
        selected = null;
        connectFrom = null;
        refreshSelection();
        needRender = true;
      }
    });

    canvas.addEventListener('pointermove', (ev) => {
      const p = pointerPos(ev);
      if (dragging) {
        const nx = clamp((p.x - dragging.dx - PAD) / Math.max(1, W - 2 * PAD), 0.04, 0.96);
        const ny = clamp((p.y - dragging.dy - PAD) / Math.max(1, H - 2 * PAD), 0.05, 0.95);
        pos.set(dragging.id, { x: nx, y: ny });
        dragging.moved = true;
        needRender = true;
        return;
      }
      const hit = hitTest(p.x, p.y);
      const changed = JSON.stringify(hit) !== JSON.stringify(hovered);
      hovered = hit;
      canvas.style.cursor = hit ? (hit.kind === 'node' ? 'grab' : 'pointer') : 'default';
      if (changed) needRender = true;
    });

    const endDrag = () => {
      if (dragging) {
        if (dragging.moved) saveGraph();
        dragging = null;
      }
    };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);

    canvas.addEventListener('dblclick', (ev) => {
      const p = pointerPos(ev);
      const hit = hitTest(p.x, p.y);
      if (!hit) {
        const n = toNormalized(p.x, p.y);
        addNode(n.x, n.y);
      }
    });

    canvas.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      const p = pointerPos(ev);
      const hit = hitTest(p.x, p.y);
      if (hit) {
        selected = hit.kind === 'node' ? { kind: 'node', id: hit.id } : { kind: 'edge', index: hit.index };
        deleteSelection();
      }
    });
  }

  function setupControls() {
    $('#randomBtn').addEventListener('click', () => {
      loadPreset('random');
      toast('Random weighted graph generated');
    });
    $('#clearBtn').addEventListener('click', () => {
      loadGraph({ nodes: [], edges: [] }, new Map());
      $('#preset').value = '';
      toast('Canvas cleared');
    });
    $('#connectBtn').addEventListener('click', () => {
      connectFrom = null;
      const active = $('#connectBtn').classList.toggle('active');
      $('#connectBtn').setAttribute('aria-pressed', String(active));
      toast(active ? 'Connect mode: click a node, then another' : 'Connect mode off');
    });
    $('#preset').addEventListener('change', (ev) => {
      if (ev.target.value) loadPreset(ev.target.value);
    });

    $('#play').addEventListener('click', togglePlay);
    $('#stepBack').addEventListener('click', () => { if (run) { run.playing = false; setIndex(run.index - 1); updatePlayButton(); } });
    $('#stepFwd').addEventListener('click', () => { if (run) { run.playing = false; setIndex(run.index + 1); updatePlayButton(); } });
    $('#toEnd').addEventListener('click', () => { if (run) { run.playing = false; setIndex(run.events.length); updatePlayButton(); } });
    $('#toStart').addEventListener('click', () => { if (run) { run.playing = false; setIndex(0); updatePlayButton(); } });
    $('#timeline').addEventListener('input', (ev) => {
      if (!run) return;
      run.playing = false;
      setIndex(Number(ev.target.value));
      updatePlayButton();
    });
    $('#speed').addEventListener('input', (ev) => {
      speed = Number(ev.target.value);
      $('#speedVal').textContent = `${speed}/s`;
    });

    $('#exportBtn').addEventListener('click', () => {
      const positions = {};
      for (const [k, v] of pos) positions[k] = v;
      const data = JSON.stringify({ nodes: graph.nodes, edges: graph.edges, positions }, null, 2);
      const blob = new Blob([data], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'graph.json';
      a.click();
      URL.revokeObjectURL(a.href);
      toast('Graph exported');
    });
    $('#importBtn').addEventListener('click', () => $('#importFile').click());
    $('#importFile').addEventListener('change', async (ev) => {
      const file = ev.target.files && ev.target.files[0];
      ev.target.value = '';
      if (!file) return;
      try {
        const data = JSON.parse(await file.text());
        if (!data || !Array.isArray(data.nodes) || !Array.isArray(data.edges)) throw new Error('expected {nodes, edges}');
        if (new Set(data.nodes).size !== data.nodes.length) throw new Error('duplicate node ids');
        const ids = new Set(data.nodes);
        for (const e of data.edges) {
          if (!ids.has(e.u) || !ids.has(e.v)) throw new Error(`edge ${e.u}–${e.v} references a missing node`);
        }
        loadGraph(
          { nodes: data.nodes, edges: data.edges.map((e) => ({ ...e, w: e.w ?? 1 })) },
          data.positions || null,
        );
        $('#preset').value = '';
        toast('Graph imported');
      } catch (err) {
        toast(`Import failed: ${err.message}`);
      }
    });

    document.addEventListener('keydown', (ev) => {
      const tag = (ev.target && ev.target.tagName) || '';
      if (/INPUT|TEXTAREA|SELECT/.test(tag)) return;
      if (ev.key === ' ') { ev.preventDefault(); togglePlay(); }
      else if (ev.key === 'ArrowRight') { ev.preventDefault(); if (run) { run.playing = false; setIndex(run.index + (ev.shiftKey ? 10 : 1)); updatePlayButton(); } }
      else if (ev.key === 'ArrowLeft') { ev.preventDefault(); if (run) { run.playing = false; setIndex(run.index - (ev.shiftKey ? 10 : 1)); updatePlayButton(); } }
      else if (ev.key === 'Delete' || ev.key === 'Backspace') { ev.preventDefault(); deleteSelection(); }
      else if (ev.key === 'Escape') { connectFrom = null; selected = null; refreshSelection(); needRender = true; }
    });
  }

  function init() {
    buildAlgorithmButtons();
    setupCanvas();
    setupControls();
    const restored = restoreGraph();
    if (!restored) loadPreset('petersen');
    else if (graph.nodes.length > 0) runAlgorithm('bfs');
    if (!restored) {
      // Show the tool doing something on first load.
      setTimeout(() => runAlgorithm('bfs'), 450);
    }
    updateTimeline();
    requestAnimationFrame(tick);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
