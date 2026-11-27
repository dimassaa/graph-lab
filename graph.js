/*
 * graph.js — pure graph algorithms with step-by-step execution traces.
 *
 * Why traces: the visualizer and the tests share one implementation. Every
 * algorithm returns a deterministic list of events describing what it did, so
 * the UI can replay/seek the run without duplicating any logic.
 *
 * Data model: undirected graph. `nodes` is an array of unique ids (numbers or
 * strings). `edges` is an array of {u, v, w}. `w` defaults to 1. Self-loops are
 * allowed but ignored where they are meaningless (coloring, MST).
 *
 * Result objects key per-node data by node id using Map, which keeps ids of any
 * type unambiguous. Arrays that mirror input order are documented as such.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GraphAlgo = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // ---------------------------------------------------------------- utilities

  class MinHeap {
    /** Binary min-heap. `push(key, value)`; ties break by insertion order. */
    constructor() {
      this._items = [];
      this._seq = 0;
    }
    get size() { return this._items.length; }
    push(key, value) {
      const item = { key, value, seq: this._seq++ };
      const a = this._items;
      a.push(item);
      let i = a.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (less(a[i], a[p])) { const t = a[i]; a[i] = a[p]; a[p] = t; i = p; }
        else break;
      }
    }
    pop() {
      const a = this._items;
      if (a.length === 0) return undefined;
      const top = a[0];
      const last = a.pop();
      if (a.length > 0) {
        a[0] = last;
        let i = 0;
        for (;;) {
          const l = 2 * i + 1, r = l + 1;
          let m = i;
          if (l < a.length && less(a[l], a[m])) m = l;
          if (r < a.length && less(a[r], a[m])) m = r;
          if (m === i) break;
          const t = a[i]; a[i] = a[m]; a[m] = t; i = m;
        }
      }
      return top;
    }
  }

  function less(x, y) {
    return x.key < y.key || (x.key === y.key && x.seq < y.seq);
  }

  class DSU {
    /** Union-find with path compression and union by size. */
    constructor(ids) {
      this.parent = new Map();
      this.size = new Map();
      for (const id of ids) { this.parent.set(id, id); this.size.set(id, 1); }
    }
    find(x) {
      let r = x;
      while (this.parent.get(r) !== r) r = this.parent.get(r);
      while (this.parent.get(x) !== r) {
        const next = this.parent.get(x);
        this.parent.set(x, r);
        x = next;
      }
      return r;
    }
    union(a, b) {
      let ra = this.find(a), rb = this.find(b);
      if (ra === rb) return false;
      if (this.size.get(ra) < this.size.get(rb)) { const t = ra; ra = rb; rb = t; }
      this.parent.set(rb, ra);
      this.size.set(ra, this.size.get(ra) + this.size.get(rb));
      return true;
    }
  }

  function normalize(input) {
    if (!input || !Array.isArray(input.nodes) || !Array.isArray(input.edges)) {
      throw new TypeError('graph must be {nodes: [], edges: [{u, v, w?}]}');
    }
    const nodes = input.nodes.slice();
    const seen = new Set(nodes);
    if (seen.size !== nodes.length) throw new Error('node ids must be unique');
    const edges = input.edges.map((e, i) => {
      if (!e || !seen.has(e.u) || !seen.has(e.v)) {
        throw new Error(`edge #${i} references an unknown node`);
      }
      const w = e.w === undefined ? 1 : Number(e.w);
      if (!Number.isFinite(w)) throw new Error(`edge #${i} has a non-finite weight`);
      return { u: e.u, v: e.v, w, id: i };
    });
    return { nodes, edges };
  }

  /**
   * Adjacency list: Map<nodeId, Array<{to, w, id}>>, one entry per direction.
   * Edge ids are indexes into the input edges array.
   */
  function adjacency(nodes, edges) {
    const adj = new Map();
    for (const id of nodes) adj.set(id, []);
    for (const e of edges) {
      adj.get(e.u).push({ to: e.v, w: e.w, id: e.id });
      adj.get(e.v).push({ to: e.u, w: e.w, id: e.id });
    }
    return adj;
  }

  function startOf(input, start) {
    if (start === undefined || start === null) {
      if (input.nodes.length === 0) throw new Error('graph has no nodes');
      return input.nodes[0];
    }
    if (!input.nodes.includes(start)) throw new Error(`start node ${start} is not in the graph`);
    return start;
  }

  /** Number of connected components, used for reporting on unreachable parts. */
  function graphComponentCount(nodes, edges) {
    const dsu = new DSU(nodes);
    for (const e of edges) dsu.union(e.u, e.v);
    const roots = new Set(nodes.map((id) => dsu.find(id)));
    return roots.size;
  }

  function degreeMap(nodes, edges) {
    const deg = new Map(nodes.map((id) => [id, 0]));
    for (const e of edges) {
      if (e.u === e.v) { deg.set(e.u, deg.get(e.u) + 2); continue; }
      deg.set(e.u, deg.get(e.u) + 1);
      deg.set(e.v, deg.get(e.v) + 1);
    }
    return deg;
  }

  // ------------------------------------------------------------- pseudocode

  const PSEUDO = {
    bfs: [
      'queue ← [start];  dist[start] ← 0',
      'while queue is not empty:',
      '  u ← queue.pop_front();  visit(u)',
      '  for each neighbor (v, w) of u:',
      '    if v already visited: skip',
      '      dist[v] ← dist[u] + 1;  parent[v] ← u',
      '      queue.push_back(v)',
    ],
    dfs: [
      'push(start);  mark start discovered',
      'while stack is not empty:',
      '  u ← stack.top()',
      '  if u has an undiscovered neighbor v:',
      '    mark v discovered;  push(v);  tree edge (u, v)',
      '  else:  pop(u);  finish(u)',
    ],
    components: [
      'for each node s:',
      '  if s is unvisited:',
      '    label ← new component id',
      '    BFS/DFS from s, assigning label to every reached node',
    ],
    dijkstra: [
      'dist[start] ← 0;  heap ← [(0, start)]',
      'while heap is not empty:',
      '  (d, u) ← heap.pop_min();  if d > dist[u] continue',
      '  for each neighbor (v, w) of u:',
      '    if dist[u] + w < dist[v]:',
      '      dist[v] ← dist[u] + w;  parent[v] ← u',
      '      heap.push((dist[v], v))',
    ],
    bellmanFord: [
      'dist[start] ← 0',
      'repeat |V| − 1 times:',
      '  for each edge (u, v, w):',
      '    if dist[u] + w < dist[v]:  relax (both directions)',
      '  if no relaxation happened: break',
      'one extra pass: any relaxation ⇒ negative cycle',
    ],
    prim: [
      'tree ← {start};  heap ← edges leaving start',
      'while heap is not empty:',
      '  (w, u, e) ← heap.pop_min()',
      '  if u already in tree: skip',
      '  add u and e to the tree;  total ← total + w',
      '  push every edge from u to a vertex outside the tree',
    ],
    kruskal: [
      'sort edges by weight ascending',
      'for each edge (u, v, w):',
      '  if u and v are in different DSU sets:',
      '    union(u, v);  add edge to MST;  total ← total + w',
      '  else: discard edge (it would form a cycle)',
      'stop after |V| − 1 edges',
    ],
    tarjan: [
      'timer ← 0;  dfs(u, parentEdge):',
      '  disc[u] ← low[u] ← timer++',
      '  for each edge (u, v, e), e ≠ parentEdge:',
      '    if v undiscovered: dfs(v, e)',
      '      low[u] ← min(low[u], low[v])',
      '      low[v] >  disc[u] ⇒ e is a bridge',
      '      low[v] ≥  disc[u] ⇒ u is an articulation point',
      '    else: low[u] ← min(low[u], disc[v])',
    ],
    coloring: [
      'order vertices by degree, descending',
      'for each vertex v:',
      '  used ← colors of already-colored neighbors',
      '  color[v] ← smallest non-negative color not in used',
    ],
    pagerank: [
      'rank[v] ← 1 / |V| for every v',
      'repeat until convergence:',
      '  for each v: rank′[v] ← (1 − d) / |V|',
      '  for each edge (u, v):',
      '    rank′[v] += d · rank[u] / strength(u)',
      '  rank ← rank′',
    ],
    euler: [
      'if odd-degree vertices ∉ {0, 2}: no Euler trail',
      'start ← an odd-degree vertex, or any vertex with edges',
      'Hierholzer: walk unused edges, backtrack at dead ends',
      'reverse the collected path',
    ],
  };

  // ------------------------------------------------------------------- BFS

  function bfs(input, opts = {}) {
    const { nodes, edges } = normalize(input);
    if (nodes.length === 0) throw new Error('BFS needs at least one node');
    const first = startOf(input, opts.start);
    const adj = adjacency(nodes, edges);
    const events = [];
    const E = (type, data) => events.push({ type, ...data });
    const dist = new Map(nodes.map((id) => [id, Infinity]));
    const parent = new Map(nodes.map((id) => [id, null]));
    const order = [];
    const seen = new Set([first]);
    const graphComponents = graphComponentCount(nodes, edges);

    const queue = [first];
    dist.set(first, 0);
    E('queue', { node: first, label: '0', line: 0 });
    while (queue.length > 0) {
      const u = queue.shift();
      E('visit', { node: u, label: String(dist.get(u)), line: 2 });
      order.push(u);
      for (const a of adj.get(u)) {
        E('examine', { edge: a.id, line: 3 });
        if (!seen.has(a.to)) {
          seen.add(a.to);
          dist.set(a.to, dist.get(u) + 1);
          parent.set(a.to, u);
          E('tree', { edge: a.id, line: 5 });
          queue.push(a.to);
          E('queue', { node: a.to, label: String(dist.get(a.to)), line: 6 });
        } else {
          E('reject', { edge: a.id, line: 4 });
        }
      }
      E('finish', { node: u, line: 2 });
    }
    const unreachable = nodes.length - order.length;
    E('note', {
      text: `visited ${order.length}/${nodes.length} node(s)` +
        (unreachable ? `; ${unreachable} unreachable node(s) in other components` : ''),
    });
    return {
      events, pseudocode: PSEUDO.bfs,
      result: { order, dist, parent, reachable: order.length, graphComponents },
    };
  }

  // ------------------------------------------------------------------- DFS

  function dfs(input, opts = {}) {
    const { nodes, edges } = normalize(input);
    if (nodes.length === 0) throw new Error('DFS needs at least one node');
    const first = startOf(input, opts.start);
    const adj = adjacency(nodes, edges);
    const events = [];
    const E = (type, data) => events.push({ type, ...data });
    const seen = new Set([first]);
    const disc = new Map(), finishTime = new Map(), parent = new Map();
    const order = [], finishOrder = [];
    const graphComponents = graphComponentCount(nodes, edges);
    let timer = 0;

    const explore = (s) => {
      disc.set(s, timer++);
      parent.set(s, null);
      E('visit', { node: s, label: String(disc.get(s)), line: 0 });
      const stack = [s];
      const nextIdx = new Map([[s, 0]]);
      while (stack.length > 0) {
        const u = stack[stack.length - 1];
        const list = adj.get(u);
        let i = nextIdx.get(u);
        let descended = false;
        while (i < list.length) {
          const a = list[i];
          E('examine', { edge: a.id, line: 2 });
          i++;
          if (!seen.has(a.to)) {
            seen.add(a.to);
            disc.set(a.to, timer++);
            parent.set(a.to, u);
            E('tree', { edge: a.id, line: 4 });
            E('visit', { node: a.to, label: String(disc.get(a.to)), line: 3 });
            stack.push(a.to);
            nextIdx.set(a.to, 0);
            descended = true;
            break;
          } else {
            E('reject', { edge: a.id, line: 2 });
          }
        }
        nextIdx.set(u, i);
        if (!descended) {
          stack.pop();
          finishTime.set(u, timer++);
          order.push(u);
          finishOrder.push(u);
          E('label', { node: u, text: `${disc.get(u)}/${finishTime.get(u)}` });
          E('finish', { node: u, line: 5 });
        }
      }
    };

    explore(first);
    const unreachable = nodes.length - order.length;
    const discovery = nodes.filter((id) => disc.has(id))
      .sort((a, b) => disc.get(a) - disc.get(b))
      .map((id) => `${id}(${disc.get(id)})`);
    E('note', {
      text: `discovery order: ${discovery.join(' ')}` +
        (unreachable ? ` — ${unreachable} unreachable node(s)` : ''),
    });
    return {
      events, pseudocode: PSEUDO.dfs,
      result: { order, finishOrder, disc, finishTime, parent, reachable: order.length, graphComponents },
    };
  }

  // -------------------------------------------------------------- components

  function components(input) {
    const { nodes, edges } = normalize(input);
    const adj = adjacency(nodes, edges);
    const events = [];
    const E = (type, data) => events.push({ type, ...data });
    const seen = new Set();
    const groups = [];
    for (const s of nodes) {
      if (seen.has(s)) continue;
      const group = [];
      const queue = [s];
      seen.add(s);
      E('visit', { node: s, label: String(groups.length), line: 2 });
      while (queue.length > 0) {
        const u = queue.shift();
        group.push(u);
        E('label', { node: u, text: `C${groups.length}` });
        for (const a of adj.get(u)) {
          E('examine', { edge: a.id, line: 3 });
          if (!seen.has(a.to)) {
            seen.add(a.to);
            E('tree', { edge: a.id, line: 3 });
            queue.push(a.to);
            E('visit', { node: a.to, label: String(groups.length), line: 2 });
          }
        }
        E('finish', { node: u });
      }
      groups.push(group);
    }
    E('note', { text: `${groups.length} connected component(s)` });
    return {
      events, pseudocode: PSEUDO.components,
      result: { components: groups, count: groups.length },
    };
  }

  // --------------------------------------------------------------- Dijkstra

  function dijkstra(input, opts = {}) {
    const { nodes, edges } = normalize(input);
    if (nodes.length === 0) throw new Error('Dijkstra needs at least one node');
    const start = startOf(input, opts.start);
    const adj = adjacency(nodes, edges);
    const events = [];
    const E = (type, data) => events.push({ type, ...data });
    const dist = new Map(nodes.map((id) => [id, Infinity]));
    const parent = new Map(nodes.map((id) => [id, null]));
    const done = new Set();
    const heap = new MinHeap();
    const negativeWeights = edges.some((e) => e.w < 0);
    const order = [];

    dist.set(start, 0);
    heap.push(0, start);
    E('queue', { node: start, label: '0', line: 0 });
    while (heap.size > 0) {
      const item = heap.pop();
      const d = item.key, u = item.value;
      if (d > dist.get(u)) { E('note', { text: `stale heap entry for ${u} (${d}) skipped` }); continue; }
      if (done.has(u)) continue;
      done.add(u);
      order.push(u);
      E('visit', { node: u, label: String(d), line: 2 });
      for (const a of adj.get(u)) {
        E('examine', { edge: a.id, line: 3 });
        const nd = d + a.w;
        if (nd < dist.get(a.to)) {
          dist.set(a.to, nd);
          parent.set(a.to, u);
          E('improve', { edge: a.id, node: a.to, label: String(nd), line: 5 });
          heap.push(nd, a.to);
        } else {
          E('reject', { edge: a.id, line: 4 });
        }
      }
      E('finish', { node: u, line: 2 });
    }
    for (const id of nodes) {
      if (parent.get(id) === null) continue;
      const p = parent.get(id);
      const e = edges.find((x) => (x.u === p && x.v === id) || (x.u === id && x.v === p));
      if (e) E('tree', { edge: e.id });
    }
    const reachable = nodes.filter((id) => dist.get(id) < Infinity).length;
    E('note', { text: `shortest-path tree spans ${reachable}/${nodes.length} node(s)` });
    if (negativeWeights) E('note', { text: 'negative edge weights present — Dijkstra may be wrong; use Bellman–Ford' });
    return {
      events, pseudocode: PSEUDO.dijkstra,
      result: { dist, parent, order, reachable, negativeWeights },
    };
  }

  // ------------------------------------------------------------ Bellman–Ford

  function bellmanFord(input, opts = {}) {
    const { nodes, edges } = normalize(input);
    if (nodes.length === 0) throw new Error('Bellman–Ford needs at least one node');
    const start = startOf(input, opts.start);
    const events = [];
    const E = (type, data) => events.push({ type, ...data });
    const dist = new Map(nodes.map((id) => [id, Infinity]));
    const parent = new Map(nodes.map((id) => [id, null]));
    dist.set(start, 0);
    E('queue', { node: start, label: '0', line: 0 });

    let passes = 0, relaxed = false;
    for (let i = 0; i < nodes.length - 1; i++) {
      passes++;
      let changed = false;
      for (const e of edges) {
        for (const [u, v] of [[e.u, e.v], [e.v, e.u]]) {
          if (dist.get(u) === Infinity) continue;
          const nd = dist.get(u) + e.w;
          if (nd < dist.get(v)) {
            dist.set(v, nd);
            parent.set(v, u);
            changed = true;
            relaxed = true;
            E('improve', { edge: e.id, node: v, label: String(nd), line: 3 });
          }
        }
      }
      E('note', { text: `pass ${passes}: ${changed ? 'relaxed some edges' : 'no change — converged'}` });
      if (!changed) break;
    }

    let negativeCycle = false;
    for (const e of edges) {
      for (const [u, v] of [[e.u, e.v], [e.v, e.u]]) {
        if (dist.get(u) === Infinity) continue;
        if (dist.get(u) + e.w < dist.get(v)) {
          negativeCycle = true;
          E('bridge', { edge: e.id });
          E('note', { text: `negative cycle through edge ${e.u}–${e.v}`, line: 5 });
          break;
        }
      }
      if (negativeCycle) break;
    }
    for (const id of nodes) {
      if (parent.get(id) === null) continue;
      const p = parent.get(id);
      const e = edges.find((x) => (x.u === p && x.v === id) || (x.u === id && x.v === p));
      if (e) E('tree', { edge: e.id });
    }
    const reachable = nodes.filter((id) => dist.get(id) < Infinity).length;
    E('note', { text: negativeCycle ? 'negative cycle detected — distances are not well-defined' : `converged after ${passes} pass(es); reached ${reachable}/${nodes.length} node(s)` });
    return {
      events, pseudocode: PSEUDO.bellmanFord,
      result: { dist, parent, passes, relaxed, negativeCycle, reachable },
    };
  }

  // ------------------------------------------------------------------- Prim

  function prim(input, opts = {}) {
    const { nodes, edges } = normalize(input);
    if (nodes.length === 0) throw new Error('Prim needs at least one node');
    const start = startOf(input, opts.start);
    const adj = adjacency(nodes, edges);
    const events = [];
    const E = (type, data) => events.push({ type, ...data });
    const inTree = new Set([start]);
    const heap = new MinHeap();
    const mstEdges = [];
    const parent = new Map(nodes.map((id) => [id, null]));
    let total = 0;

    E('visit', { node: start, label: '0', line: 0 });
    for (const a of adj.get(start)) {
      heap.push(a.w, { to: a.to, from: start, id: a.id });
      E('examine', { edge: a.id, line: 5 });
    }
    while (heap.size > 0) {
      const item = heap.pop();
      const { to, from, id } = item.value;
      if (inTree.has(to)) {
        E('reject', { edge: id, line: 3 });
        continue;
      }
      inTree.add(to);
      mstEdges.push(id);
      parent.set(to, from);
      total += item.key;
      E('tree', { edge: id, line: 4 });
      E('visit', { node: to, label: String(item.key), line: 4 });
      for (const a of adj.get(to)) {
        E('examine', { edge: a.id, line: 5 });
        if (!inTree.has(a.to)) heap.push(a.w, { to: a.to, from: to, id: a.id });
      }
      E('finish', { node: to });
    }
    const complete = inTree.size === nodes.length;
    E('note', { text: `tree covers ${inTree.size}/${nodes.length} node(s), total weight ${total}` + (complete ? '' : ' — graph is disconnected') });
    return {
      events, pseudocode: PSEUDO.prim,
      result: { mstEdges, total, parent, reached: inTree.size, complete },
    };
  }

  // ---------------------------------------------------------------- Kruskal

  function kruskal(input) {
    const { nodes, edges } = normalize(input);
    const events = [];
    const E = (type, data) => events.push({ type, ...data });
    const dsu = new DSU(nodes);
    const sorted = edges.slice().sort((a, b) => a.w - b.w || a.id - b.id);
    const mstEdges = [];
    let total = 0;

    for (const e of sorted) {
      E('examine', { edge: e.id, line: 1 });
      if (dsu.union(e.u, e.v)) {
        mstEdges.push(e.id);
        total += e.w;
        E('tree', { edge: e.id, line: 3 });
        if (mstEdges.length === nodes.length - 1) break;
      } else {
        E('reject', { edge: e.id, line: 4 });
      }
    }
    const groups = new Map();
    for (const id of nodes) {
      const r = dsu.find(id);
      groups.set(r, (groups.get(r) || 0) + 1);
    }
    const componentCount = groups.size;
    const complete = componentCount === 1;
    E('note', { text: `MST weight ${total} with ${mstEdges.length} edge(s); ${componentCount} component(s)` });
    return {
      events, pseudocode: PSEUDO.kruskal,
      result: { mstEdges, total, componentCount, complete },
    };
  }

  // ------------------------------------------- Tarjan: bridges & articulation

  function tarjan(input) {
    const { nodes, edges } = normalize(input);
    const adj = adjacency(nodes, edges);
    const events = [];
    const E = (type, data) => events.push({ type, ...data });
    const disc = new Map(), low = new Map(), parent = new Map();
    const bridges = new Set();
    const articulation = new Set();
    let timer = 0;

    const dfsVisit = (u, parentEdge) => {
      disc.set(u, timer);
      low.set(u, timer);
      timer++;
      E('visit', { node: u, label: `${disc.get(u)}/${low.get(u)}`, line: 1 });
      let children = 0;
      for (const a of adj.get(u)) {
        if (a.id === parentEdge) continue;
        if (!disc.has(a.to)) {
          children++;
          parent.set(a.to, u);
          E('tree', { edge: a.id, line: 3 });
          dfsVisit(a.to, a.id);
          low.set(u, Math.min(low.get(u), low.get(a.to)));
          E('label', { node: u, text: `${disc.get(u)}/${low.get(u)}` });
          if (low.get(a.to) > disc.get(u)) {
            bridges.add(a.id);
            E('bridge', { edge: a.id, line: 5 });
            E('note', { text: `bridge: edge ${u}–${a.to}` });
          }
          if (parentEdge !== undefined && low.get(a.to) >= disc.get(u)) {
            articulation.add(u);
            E('special', { node: u, line: 6 });
          }
        } else {
          low.set(u, Math.min(low.get(u), disc.get(a.to)));
          E('reject', { edge: a.id, line: 7 });
          E('label', { node: u, text: `${disc.get(u)}/${low.get(u)}` });
        }
      }
      if (parentEdge === undefined && children > 1) {
        articulation.add(u);
        E('special', { node: u, line: 6 });
      }
      E('finish', { node: u });
    };

    for (const s of nodes) {
      if (disc.has(s)) continue;
      parent.set(s, null);
      dfsVisit(s, undefined);
    }
    E('note', { text: `${bridges.size} bridge(s), ${articulation.size} articulation point(s)` });
    return {
      events, pseudocode: PSEUDO.tarjan,
      result: { bridges: [...bridges].sort((a, b) => a - b), articulation: [...articulation], disc, low },
    };
  }

  // --------------------------------------------------------------- coloring

  function greedyColoring(input) {
    const { nodes, edges } = normalize(input);
    const adj = adjacency(nodes, edges);
    const deg = degreeMap(nodes, edges);
    const events = [];
    const E = (type, data) => events.push({ type, ...data });
    const order = nodes.slice().sort((a, b) => deg.get(b) - deg.get(a) || (a < b ? -1 : a > b ? 1 : 0));
    const colors = new Map();
    for (const v of order) {
      E('visit', { node: v, label: `deg ${deg.get(v)}`, line: 1 });
      const used = new Set();
      for (const a of adj.get(v)) {
        if (a.to === v) continue;
        if (colors.has(a.to)) used.add(colors.get(a.to));
      }
      let c = 0;
      while (used.has(c)) c++;
      colors.set(v, c);
      E('color', { node: v, color: c, line: 3 });
      E('label', { node: v, text: `c${c}` });
      E('finish', { node: v });
    }
    let numColors = 0;
    for (const c of colors.values()) numColors = Math.max(numColors, c + 1);
    const maxDegree = Math.max(0, ...nodes.map((id) => deg.get(id)));
    E('note', { text: `greedy used ${numColors} color(s); Δ+1 = ${maxDegree + 1}` });
    return {
      events, pseudocode: PSEUDO.coloring,
      result: { colors, numColors, order, maxDegree, colorsInNodeOrder: nodes.map((id) => colors.get(id)) },
    };
  }

  /**
   * Exact chromatic number via DSATUR branch & bound, bounded by a node budget.
   * Returns proved=false when the budget ran out; the value is then only an
   * upper bound. The search is deterministic: same input + budget, same answer.
   */
  function exactChromatic(input, opts = {}) {
    const { nodes, edges } = normalize(input);
    const n = nodes.length;
    if (n === 0) return { chromatic: 0, proved: true, calls: 0 };
    const index = new Map(nodes.map((id, i) => [id, i]));
    const adjSets = Array.from({ length: n }, () => new Set());
    for (const e of edges) {
      const a = index.get(e.u), b = index.get(e.v);
      if (a === b) continue;
      adjSets[a].add(b);
      adjSets[b].add(a);
    }
    const adjLists = adjSets.map((s) => [...s]);
    const degrees = adjLists.map((l) => l.length);

    // Greedy upper bound (Welsh–Powell).
    const greedyIndex = Array.from({ length: n }, (_, i) => i)
      .sort((a, b) => degrees[b] - degrees[a] || a - b);
    const greedyColors = new Array(n).fill(-1);
    for (const v of greedyIndex) {
      const used = new Set();
      for (const u of adjLists[v]) if (greedyColors[u] >= 0) used.add(greedyColors[u]);
      let c = 0;
      while (used.has(c)) c++;
      greedyColors[v] = c;
    }
    const greedyCount = Math.max(...greedyColors) + 1;
    let best = greedyCount;

    const limit = opts.nodeLimit ?? 2_000_000;
    let calls = 0, aborted = false;
    const color = new Array(n).fill(-1);

    const dfs = (colored, used) => {
      if (aborted) return;
      if (++calls > limit) { aborted = true; return; }
      if (colored === n) { best = used; return; }
      if (used >= best) return;

      // DSATUR: pick the uncolored vertex with most distinct neighbor colors,
      // breaking ties by degree.
      let pick = -1, pickSat = -1, pickDeg = -1;
      for (let v = 0; v < n; v++) {
        if (color[v] !== -1) continue;
        const seen = new Set();
        for (const u of adjLists[v]) if (color[u] >= 0) seen.add(color[u]);
        const sat = seen.size;
        if (sat > pickSat || (sat === pickSat && degrees[v] > pickDeg)) {
          pick = v; pickSat = sat; pickDeg = degrees[v];
        }
      }
      const forbidden = new Set();
      for (const u of adjLists[pick]) if (color[u] >= 0) forbidden.add(color[u]);
      for (let c = 0; c < Math.min(used + 1, best); c++) {
        if (forbidden.has(c)) continue;
        color[pick] = c;
        dfs(colored + 1, Math.max(used, c + 1));
        color[pick] = -1;
        if (aborted) return;
      }
    };
    dfs(0, 0);
    return { chromatic: best, proved: !aborted, calls, greedy: greedyCount };
  }

  // ---------------------------------------------------------------- PageRank

  function pagerank(input, opts = {}) {
    const { nodes, edges } = normalize(input);
    const n = nodes.length;
    if (n === 0) throw new Error('PageRank needs at least one node');
    const damping = opts.damping === undefined ? 0.85 : opts.damping;
    const maxIter = opts.iterations === undefined ? 60 : opts.iterations;
    const tolerance = opts.tolerance === undefined ? 1e-9 : opts.tolerance;
    const adj = adjacency(nodes, edges);
    const events = [];
    const E = (type, data) => events.push({ type, ...data });
    const strength = new Map();
    for (const id of nodes) {
      let s = 0;
      for (const a of adj.get(id)) s += Math.max(0, a.w);
      strength.set(id, s);
    }
    let rank = new Map(nodes.map((id) => [id, 1 / n]));
    let delta = 0, iterations = 0;

    for (const id of nodes) E('score', { node: id, value: rank.get(id) });
    E('note', { text: `initial uniform rank 1/${n}` });
    while (iterations < maxIter) {
      iterations++;
      const next = new Map(nodes.map((id) => [id, (1 - damping) / n]));
      let dangling = 0;
      for (const id of nodes) if (strength.get(id) === 0) dangling += rank.get(id);
      for (const id of nodes) next.set(id, next.get(id) + damping * dangling / n);
      for (const e of edges) {
        const w = Math.max(0, e.w);
        if (w === 0) continue;
        if (strength.get(e.u) > 0) next.set(e.v, next.get(e.v) + damping * rank.get(e.u) * w / strength.get(e.u));
        if (strength.get(e.v) > 0) next.set(e.u, next.get(e.u) + damping * rank.get(e.v) * w / strength.get(e.v));
      }
      delta = 0;
      for (const id of nodes) delta = Math.max(delta, Math.abs(next.get(id) - rank.get(id)));
      rank = next;
      for (const id of nodes) E('score', { node: id, value: rank.get(id) });
      if (iterations % 10 === 0 || delta < tolerance) {
        E('note', { text: `iteration ${iterations}: Δ = ${delta.toExponential(2)}`, line: 1 });
      }
      if (delta < tolerance) break;
    }
    const ranked = nodes.slice().sort((a, b) => rank.get(b) - rank.get(a) || (a < b ? -1 : 1));
    const top = ranked.slice(0, Math.min(5, n));
    E('note', { text: `converged in ${iterations} iteration(s), Δ = ${delta.toExponential(2)}` });
    return {
      events, pseudocode: PSEUDO.pagerank,
      result: { scores: rank, iterations, delta, ranked, top },
    };
  }

  // ------------------------------------------------------------------ Euler

  function eulerian(input, opts = {}) {
    const { nodes, edges } = normalize(input);
    const events = [];
    const E = (type, data) => events.push({ type, ...data });
    const adj = adjacency(nodes, edges);
    const deg = degreeMap(nodes, edges);
    const odd = nodes.filter((id) => deg.get(id) % 2 === 1);
    const nonIsolated = nodes.filter((id) => deg.get(id) > 0);
    // An explicit start is only usable when it has edges and is a legal trail
    // endpoint: for a graph with two odd vertices the trail must begin at one
    // of them. Null means "no selection" (the UI passes null).
    const explicit = opts.start !== undefined && opts.start !== null &&
      deg.get(opts.start) > 0 && (odd.length === 0 || odd.includes(opts.start));
    const start = explicit
      ? opts.start
      : odd.length === 2 ? odd[0] : nonIsolated[0];

    if (edges.length === 0) {
      return {
        events, pseudocode: PSEUDO.euler,
        result: { found: true, circuit: true, path: nodes.length ? [nodes[0]] : [], reason: 'empty graph' },
      };
    }
    if (odd.length !== 0 && odd.length !== 2) {
      E('note', { text: `${odd.length} odd-degree vertices — no Euler trail` });
      return {
        events, pseudocode: PSEUDO.euler,
        result: { found: false, circuit: false, path: [], reason: `${odd.length} odd-degree vertices (need 0 or 2)` },
      };
    }
    // Connectivity of the non-isolated part (a trail must cover all edges).
    const seen = new Set([nonIsolated[0]]);
    const stack0 = [nonIsolated[0]];
    while (stack0.length) {
      const u = stack0.pop();
      for (const a of adj.get(u)) if (!seen.has(a.to)) { seen.add(a.to); stack0.push(a.to); }
    }
    if (seen.size !== nonIsolated.length) {
      E('note', { text: 'edges span several components — no Euler trail' });
      return {
        events, pseudocode: PSEUDO.euler,
        result: { found: false, circuit: false, path: [], reason: 'edges lie in several components' },
      };
    }

    const used = new Array(edges.length).fill(false);
    // Index of the next edge to try for each vertex; avoids rescanning.
    const cursor = new Map(nodes.map((id) => [id, 0]));
    const stack = [start];
    const path = [];
    E('visit', { node: start, label: 'start', line: 1 });
    while (stack.length > 0) {
      const u = stack[stack.length - 1];
      const list = adj.get(u);
      let i = cursor.get(u);
      while (i < list.length && used[list[i].id]) i++;
      if (i < list.length) {
        const a = list[i];
        cursor.set(u, i + 1);
        used[a.id] = true;
        E('tree', { edge: a.id, line: 2 });
        stack.push(a.to);
      } else {
        path.push(stack.pop());
        E('finish', { node: u, line: 2 });
      }
    }
    path.reverse();
    const circuit = odd.length === 0;
    if (path.length !== edges.length + 1) {
      return {
        events, pseudocode: PSEUDO.euler,
        result: { found: false, circuit, path: [], reason: 'internal error: trail length mismatch' },
      };
    }
    E('note', { text: `${circuit ? 'Euler circuit' : 'Euler trail'} with ${edges.length} edge(s): ${path.join(' → ')}` });
    return { events, pseudocode: PSEUDO.euler, result: { found: true, circuit, path, reason: null } };
  }

  // ---------------------------------------------------------------- metadata

  const ALGORITHMS = {
    components: { name: 'Components', category: 'Traversal', run: components, pseudocode: PSEUDO.components, blurb: 'Connected components via BFS', complexity: 'O(V + E)' },
    bfs: { name: 'BFS', category: 'Traversal', run: bfs, pseudocode: PSEUDO.bfs, blurb: 'Breadth-first search, level order', complexity: 'O(V + E)' },
    dfs: { name: 'DFS', category: 'Traversal', run: dfs, pseudocode: PSEUDO.dfs, blurb: 'Depth-first search, discovery/finish', complexity: 'O(V + E)' },
    dijkstra: { name: 'Dijkstra', category: 'Shortest paths', run: dijkstra, pseudocode: PSEUDO.dijkstra, blurb: 'Shortest paths, non-negative weights', complexity: 'O((V + E) log V)' },
    bellmanFord: { name: 'Bellman–Ford', category: 'Shortest paths', run: bellmanFord, pseudocode: PSEUDO.bellmanFord, blurb: 'Shortest paths, detects negative cycles', complexity: 'O(V·E)' },
    prim: { name: 'Prim', category: 'Spanning tree', run: prim, pseudocode: PSEUDO.prim, blurb: 'Minimum spanning tree, grows from start', complexity: 'O((V + E) log V)' },
    kruskal: { name: 'Kruskal', category: 'Spanning tree', run: kruskal, pseudocode: PSEUDO.kruskal, blurb: 'Minimum spanning tree via DSU', complexity: 'O(E log E)' },
    tarjan: { name: 'Bridges / AP', category: 'Structure', run: tarjan, pseudocode: PSEUDO.tarjan, blurb: 'Bridges and articulation points', complexity: 'O(V + E)' },
    eulerian: { name: 'Euler trail', category: 'Structure', run: eulerian, pseudocode: PSEUDO.euler, blurb: 'Hierholzer Euler circuit/trail', complexity: 'O(V + E)' },
    coloring: { name: 'Coloring', category: 'Metrics', run: greedyColoring, pseudocode: PSEUDO.coloring, blurb: 'Welsh–Powell greedy + exact χ', complexity: 'O(V² + E)' },
    pagerank: { name: 'PageRank', category: 'Metrics', run: pagerank, pseudocode: PSEUDO.pagerank, blurb: 'Power iteration on weighted degrees', complexity: 'O(iter·E)' },
  };

  return {
    VERSION: '1.0.0',
    MinHeap, DSU,
    bfs, dfs, components, dijkstra, bellmanFord, prim, kruskal, tarjan,
    greedyColoring, exactChromatic, pagerank, eulerian,
    ALGORITHMS, PSEUDO,
  };
});
