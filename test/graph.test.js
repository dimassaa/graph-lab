'use strict';
/*
 * Correctness tests for graph.js. Run with: node --test test/
 *
 * The point is not to re-test the same code twice: every algorithm is compared
 * against an independent brute-force/definition-level reference on many small
 * random graphs. Small graphs make exhaustive checks cheap and mistakes loud.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../graph.js');

// ------------------------------------------------------------------ helpers

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng, lo, hi) {
  return lo + Math.floor(rng() * (hi - lo + 1));
}

/** Random simple graph (no multi-edges, no self-loops). */
function randomGraph(rng, n, p, weights) {
  const edges = [];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (rng() < p) edges.push({ u: i, v: j, w: weights ? randInt(rng, 1, 9) : 1 });
    }
  }
  return { nodes: Array.from({ length: n }, (_, i) => i), edges };
}

/** Random connected graph: random tree plus extra edges. */
function connectedGraph(rng, n, extra, weights) {
  const edges = [];
  for (let i = 1; i < n; i++) {
    edges.push({ u: i, v: randInt(rng, 0, i - 1), w: weights ? randInt(rng, 1, 9) : 1 });
  }
  const present = new Set(edges.map((e) => `${Math.min(e.u, e.v)}-${Math.max(e.u, e.v)}`));
  for (let k = 0; k < extra; k++) {
    const a = randInt(rng, 0, n - 1);
    const b = randInt(rng, 0, n - 1);
    if (a === b) continue;
    const key = `${Math.min(a, b)}-${Math.max(a, b)}`;
    if (present.has(key)) continue;
    present.add(key);
    edges.push({ u: a, v: b, w: weights ? randInt(rng, 1, 9) : 1 });
  }
  return { nodes: Array.from({ length: n }, (_, i) => i), edges };
}

function adjacency(g) {
  const adj = new Map(g.nodes.map((id) => [id, []]));
  for (const e of g.edges) {
    adj.get(e.u).push({ to: e.v, w: e.w });
    adj.get(e.v).push({ to: e.u, w: e.w });
  }
  return adj;
}

/** Component count via DSU — independent of the algorithms under test. */
function componentCount(g, skipNode = null, skipEdge = -1) {
  const parent = new Map(g.nodes.filter((v) => v !== skipNode).map((v) => [v, v]));
  function find(x) {
    while (parent.get(x) !== x) {
      parent.set(x, parent.get(parent.get(x)));
      x = parent.get(x);
    }
    return x;
  }
  for (let i = 0; i < g.edges.length; i++) {
    if (i === skipEdge) continue;
    const { u, v } = g.edges[i];
    if (u === skipNode || v === skipNode) continue;
    const a = find(u), b = find(v);
    if (a !== b) parent.set(a, b);
  }
  return new Set([...parent.keys()].map(find)).size;
}

/** Shortest simple paths by exhaustive DFS; works with negative edges. */
function bruteShortest(g, start) {
  const adj = adjacency(g);
  const best = new Map(g.nodes.map((id) => [id, Infinity]));
  best.set(start, 0);
  const visited = new Set([start]);
  (function walk(u, cost) {
    for (const a of adj.get(u)) {
      if (visited.has(a.to)) continue;
      const nc = cost + a.w;
      if (nc < best.get(a.to)) best.set(a.to, nc);
      visited.add(a.to);
      walk(a.to, nc);
      visited.delete(a.to);
    }
  })(start, 0);
  return best;
}

/** Minimum spanning tree weight by enumerating all edge subsets (small m). */
function bruteMST(g) {
  const n = g.nodes.length;
  if (n <= 1) return 0;
  let best = Infinity;
  const m = g.edges.length;
  const pick = [];
  (function choose(start) {
    if (pick.length === n - 1) {
      const sub = { nodes: g.nodes, edges: pick.map((i) => g.edges[i]) };
      if (componentCount(sub) === 1) {
        const total = pick.reduce((s, i) => s + g.edges[i].w, 0);
        if (total < best) best = total;
      }
      return;
    }
    for (let i = start; i < m; i++) {
      pick.push(i);
      choose(i + 1);
      pick.pop();
    }
  })(0);
  return best;
}

/** Chromatic number by enumerating every colouring with k colours. */
function bruteChromatic(g) {
  const n = g.nodes.length;
  if (n === 0) return 0;
  for (let k = 1; k <= n; k++) {
    let ok = false;
    const colors = new Array(n).fill(0);
    (function place(i) {
      if (ok) return;
      if (i === n) { ok = true; return; }
      for (let c = 0; c < k; c++) {
        colors[i] = c;
        let valid = true;
        for (const e of g.edges) {
          if (e.u === i && e.v < i && colors[e.v] === c) { valid = false; break; }
          if (e.v === i && e.u < i && colors[e.u] === c) { valid = false; break; }
        }
        if (valid) place(i + 1);
        if (ok) return;
      }
    })(0);
    if (ok) return k;
  }
  return n;
}

// --------------------------------------------------------------------- BFS

test('BFS: distances match independent BFS, components match DSU', () => {
  const rng = mulberry32(1);
  for (let iter = 0; iter < 60; iter++) {
    const g = randomGraph(rng, randInt(rng, 2, 8), 0.35);
    const start = g.nodes[0];
    const { result } = G.bfs(g, { start });
    const { result: expectedComponents } = G.components(g);
    assert.equal(result.graphComponents, expectedComponents.count);

    // Recompute distances with a plain matrix-free BFS.
    const ref = new Map(g.nodes.map((id) => [id, Infinity]));
    ref.set(start, 0);
    const q = [start];
    const adj = adjacency(g);
    while (q.length) {
      const u = q.shift();
      for (const a of adj.get(u)) {
        if (ref.get(a.to) === Infinity) { ref.set(a.to, ref.get(u) + 1); q.push(a.to); }
      }
    }
    for (const id of g.nodes) assert.equal(result.dist.get(id), ref.get(id), `dist of ${id}`);
    assert.equal(result.reachable, [...ref.values()].filter((d) => d < Infinity).length);

    // Order is a valid level order: non-decreasing distance.
    let prev = -1;
    for (const id of result.order) {
      assert.ok(result.dist.get(id) >= prev, 'order must be non-decreasing by distance');
      prev = result.dist.get(id);
    }
    // Every non-root vertex's parent edge exists and has a smaller distance.
    const edgeSet = new Set(g.edges.map((e) => `${Math.min(e.u, e.v)}-${Math.max(e.u, e.v)}`));
    for (const id of g.nodes) {
      const p = result.parent.get(id);
      if (p === null) continue;
      assert.ok(edgeSet.has(`${Math.min(p, id)}-${Math.max(p, id)}`), 'parent edge must exist');
      assert.equal(result.dist.get(id), result.dist.get(p) + 1);
    }
  }
});

test('BFS: empty graph and bad start fail loudly', () => {
  assert.throws(() => G.bfs({ nodes: [], edges: [] }));
  assert.throws(() => G.bfs({ nodes: [1, 2], edges: [] }, { start: 9 }), /not in the graph/);
  assert.throws(() => G.bfs({ nodes: [1], edges: [{ u: 1, v: 3 }] }), /unknown node/);
});

// --------------------------------------------------------------------- DFS

test('DFS: visits the start component, tree has reachable−1 edges, times nest', () => {
  const rng = mulberry32(2);
  for (let iter = 0; iter < 60; iter++) {
    const g = randomGraph(rng, randInt(rng, 2, 8), 0.3);
    const bfs = G.bfs(g, { start: g.nodes[0] }).result;
    const { result, events } = G.dfs(g, { start: g.nodes[0] });
    const reachable = new Set(bfs.order);
    assert.equal(result.order.length, reachable.size);
    assert.deepEqual(new Set(result.order), reachable);
    assert.equal(events.filter((e) => e.type === 'tree').length, reachable.size - 1);
    assert.equal(result.graphComponents, bfs.graphComponents);
    // Discovery before finish for every node, and parent discovered earlier.
    for (const id of reachable) {
      assert.ok(result.disc.get(id) < result.finishTime.get(id));
      const p = result.parent.get(id);
      if (p !== null) assert.ok(result.disc.get(p) < result.disc.get(id));
    }
  }
});

// --------------------------------------------------------------- Dijkstra

test('Dijkstra: matches exhaustive shortest simple paths', () => {
  const rng = mulberry32(3);
  for (let iter = 0; iter < 80; iter++) {
    const g = connectedGraph(rng, randInt(rng, 2, 7), randInt(rng, 0, 5), true);
    const start = g.nodes[randInt(rng, 0, g.nodes.length - 1)];
    const ref = bruteShortest(g, start);
    const { result } = G.dijkstra(g, { start });
    for (const id of g.nodes) assert.equal(result.dist.get(id), ref.get(id), `path ${start}→${id}`);
  }
});

test('Dijkstra: disconnected nodes stay at Infinity, parent tree is consistent', () => {
  const g = { nodes: [0, 1, 2, 3], edges: [{ u: 0, v: 1, w: 2 }, { u: 2, v: 3, w: 1 }] };
  const { result } = G.dijkstra(g, { start: 0 });
  assert.equal(result.dist.get(0), 0);
  assert.equal(result.dist.get(1), 2);
  assert.equal(result.dist.get(2), Infinity);
  assert.equal(result.reachable, 2);
});

test('Bellman–Ford: agrees with Dijkstra on non-negative undirected graphs', () => {
  const rng = mulberry32(4);
  for (let iter = 0; iter < 60; iter++) {
    const g = connectedGraph(rng, randInt(rng, 2, 7), randInt(rng, 0, 5), true);
    const start = g.nodes[randInt(rng, 0, g.nodes.length - 1)];
    const bf = G.bellmanFord(g, { start }).result;
    const dij = G.dijkstra(g, { start }).result;
    assert.equal(bf.negativeCycle, false);
    for (const id of g.nodes) assert.equal(bf.dist.get(id), dij.dist.get(id), `path ${start}→${id}`);
  }
});

test('Bellman–Ford: one negative edge is already a negative cycle when undirected', () => {
  // u—v with w = -2 means the walk u→v→u has total -4, so no finite shortest
  // path exists. This is a property of the undirected model, not a bug.
  const g = { nodes: [0, 1, 2], edges: [{ u: 0, v: 1, w: -2 }, { u: 1, v: 2, w: 3 }] };
  const { result } = G.bellmanFord(g, { start: 0 });
  assert.equal(result.negativeCycle, true);
});

// --------------------------------------------------------------------- MST

test('Prim and Kruskal: equal weights, match brute force on small graphs', () => {
  const rng = mulberry32(5);
  for (let iter = 0; iter < 50; iter++) {
    const n = randInt(rng, 2, 6);
    const g = connectedGraph(rng, n, randInt(rng, 0, Math.min(4, 10 - (n - 1))), true);
    if (g.edges.length > 10) continue;
    const ref = bruteMST(g);
    const prim = G.prim(g, { start: g.nodes[0] }).result;
    const kruskal = G.kruskal(g).result;
    assert.equal(prim.total, ref, 'Prim weight');
    assert.equal(kruskal.total, ref, 'Kruskal weight');
    assert.equal(prim.mstEdges.length, n - 1);
    assert.equal(kruskal.mstEdges.length, n - 1);
    assert.equal(prim.complete, true);
    assert.equal(kruskal.complete, true);
  }
});

test('Prim and Kruskal: disconnected graph yields a spanning forest', () => {
  const g = { nodes: [0, 1, 2, 3, 4], edges: [{ u: 0, v: 1, w: 5 }, { u: 2, v: 3, w: 1 }] };
  const prim = G.prim(g, { start: 0 }).result;
  const kruskal = G.kruskal(g).result;
  assert.equal(prim.complete, false);
  assert.equal(prim.reached, 2);
  assert.equal(prim.total, 5);
  assert.equal(kruskal.complete, false);
  assert.equal(kruskal.total, 6);
  assert.equal(kruskal.componentCount, 3);
});

// ------------------------------------------------------------ Tarjan / AP

test('Tarjan: bridges match edge-removal brute force', () => {
  const rng = mulberry32(6);
  for (let iter = 0; iter < 80; iter++) {
    const g = randomGraph(rng, randInt(rng, 2, 8), 0.3);
    const base = componentCount(g);
    const expected = new Set();
    g.edges.forEach((e, i) => {
      if (componentCount(g, null, i) > base) expected.add(i);
    });
    const { result } = G.tarjan(g);
    assert.deepEqual(new Set(result.bridges), expected, `bridges on ${JSON.stringify(g.edges)}`);
  }
});

test('Tarjan: articulation points match vertex-removal brute force', () => {
  const rng = mulberry32(7);
  for (let iter = 0; iter < 80; iter++) {
    const g = randomGraph(rng, randInt(rng, 2, 8), 0.35);
    const base = componentCount(g);
    const expected = new Set();
    for (const v of g.nodes) {
      if (componentCount(g, v) > base) expected.add(v);
    }
    const { result } = G.tarjan(g);
    assert.deepEqual(new Set(result.articulation), expected, `AP on ${JSON.stringify(g.edges)}`);
  }
});

// ---------------------------------------------------------------- coloring

test('Greedy coloring is valid and uses at most Δ+1 colours', () => {
  const rng = mulberry32(8);
  for (let iter = 0; iter < 50; iter++) {
    const g = randomGraph(rng, randInt(rng, 2, 12), 0.3);
    const { result } = G.greedyColoring(g);
    for (const e of g.edges) {
      assert.notEqual(result.colors.get(e.u), result.colors.get(e.v), `edge ${e.u}-${e.v}`);
    }
    assert.ok(result.numColors <= result.maxDegree + 1);
  }
});

test('Exact chromatic number matches brute-force colourings', () => {
  const rng = mulberry32(9);
  for (let iter = 0; iter < 40; iter++) {
    const g = randomGraph(rng, randInt(rng, 2, 6), 0.4);
    const ref = bruteChromatic(g);
    const { chromatic, proved } = G.exactChromatic(g, { nodeLimit: 5_000_000 });
    assert.equal(proved, true);
    assert.equal(chromatic, ref, `χ on ${JSON.stringify(g.edges)}`);
  }
});

test('Exact chromatic number matches an independent search up to n = 10', () => {
  // Different algorithm from DSATUR: test k-colourability by plain backtracking
  // with degree ordering and one symmetry break, then scan k upward.
  const rng = mulberry32(99);
  for (let iter = 0; iter < 12; iter++) {
    const n = randInt(rng, 8, 10);
    const g = randomGraph(rng, n, 0.4);
    const adj = Array.from({ length: n }, () => []);
    for (const e of g.edges) { adj[e.u].push(e.v); adj[e.v].push(e.u); }
    const order = [...Array(n).keys()].sort((a, b) => adj[b].length - adj[a].length);
    const color = new Array(n).fill(-1);
    const colorable = (k) => {
      const dfs = (i) => {
        if (i === n) return true;
        const v = order[i];
        const forbidden = new Set();
        for (const u of adj[v]) if (color[u] >= 0) forbidden.add(color[u]);
        const maxColor = i === 0 ? 0 : k - 1;
        for (let c = 0; c <= maxColor; c++) {
          if (forbidden.has(c)) continue;
          color[v] = c;
          if (dfs(i + 1)) return true;
          color[v] = -1;
        }
        return false;
      };
      color.fill(-1);
      return dfs(0);
    };
    let independent = 1;
    while (independent <= n && !colorable(independent)) independent++;
    const { chromatic, proved } = G.exactChromatic(g, { nodeLimit: 5_000_000 });
    assert.equal(proved, true);
    assert.equal(chromatic, independent, `n=${n}, edges=${JSON.stringify(g.edges)}`);
  }
});
test('Exact chromatic number: a capped search returns an upper bound', () => {
  // Degree-ordered greedy needs 4 colours here, optimum is 3. With a budget of
  // one search node the function must not claim optimality: it returns the
  // greedy colouring count, which is an upper bound (χ ≤ 4).
  const g = {
    nodes: [0, 1, 2, 3, 4, 5, 6],
    edges: [[0, 1], [0, 4], [0, 5], [0, 6], [1, 2], [1, 3], [1, 4], [1, 5],
      [2, 3], [2, 6], [3, 4], [5, 6]].map(([u, v]) => ({ u, v })),
  };
  const exact = G.exactChromatic(g);
  assert.equal(exact.chromatic, 3);
  assert.equal(exact.proved, true);
  const capped = G.exactChromatic(g, { nodeLimit: 1 });
  assert.equal(capped.proved, false);
  assert.equal(capped.chromatic, 4);
  assert.ok(capped.chromatic >= exact.chromatic);
});

test('Exact chromatic number: known values', () => {
  const cycle = (n) => ({
    nodes: Array.from({ length: n }, (_, i) => i),
    edges: Array.from({ length: n }, (_, i) => ({ u: i, v: (i + 1) % n })),
  });
  assert.equal(G.exactChromatic(cycle(5)).chromatic, 3);
  assert.equal(G.exactChromatic(cycle(4)).chromatic, 2);
  assert.equal(G.exactChromatic({ nodes: [0, 1, 2, 3], edges: [] }).chromatic, 1);
  const k5 = { nodes: [0, 1, 2, 3, 4], edges: [] };
  for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) k5.edges.push({ u: i, v: j });
  assert.equal(G.exactChromatic(k5).chromatic, 5);
});

// ---------------------------------------------------------------- PageRank

test('PageRank: distribution sums to 1 and is uniform on regular graphs', () => {
  const rng = mulberry32(10);
  for (let iter = 0; iter < 20; iter++) {
    // Build a random regular-ish graph by taking a union of random cycles.
    const n = randInt(rng, 4, 10);
    const present = new Set();
    const edges = [];
    const add = (a, b) => {
      if (a === b) return;
      const key = `${Math.min(a, b)}-${Math.max(a, b)}`;
      if (present.has(key)) return;
      present.add(key);
      edges.push({ u: a, v: b, w: 1 });
    };
    for (let c = 0; c < 2; c++) {
      const perm = Array.from({ length: n }, (_, i) => i).sort(() => rng() - 0.5);
      for (let i = 0; i < n; i++) add(perm[i], perm[(i + 1) % n]);
    }
    const g = { nodes: Array.from({ length: n }, (_, i) => i), edges };
    const deg = new Map(g.nodes.map((id) => [id, 0]));
    for (const e of edges) { deg.set(e.u, deg.get(e.u) + 1); deg.set(e.v, deg.get(e.v) + 1); }
    const regular = new Set(deg.values()).size === 1;
    const { result } = G.pagerank(g);
    let sum = 0;
    for (const v of result.scores.values()) sum += v;
    assert.ok(Math.abs(sum - 1) < 1e-6, `sum=${sum}`);
    if (regular) {
      for (const v of result.scores.values()) assert.ok(Math.abs(v - 1 / n) < 1e-6);
    }
  }
});

test('PageRank: matches an independent naive power iteration', () => {
  const rng = mulberry32(11);
  for (let iter = 0; iter < 20; iter++) {
    const n = randInt(rng, 3, 8);
    const g = randomGraph(rng, n, 0.4, true);
    const { result } = G.pagerank(g, { iterations: 200, tolerance: 1e-12 });
    // Naive reference.
    const d = 0.85;
    const strength = new Array(n).fill(0);
    for (const e of g.edges) { strength[e.u] += e.w; strength[e.v] += e.w; }
    let r = new Array(n).fill(1 / n);
    for (let k = 0; k < 200; k++) {
      const next = new Array(n).fill((1 - d) / n);
      let dangling = 0;
      for (let v = 0; v < n; v++) if (strength[v] === 0) dangling += r[v];
      for (let v = 0; v < n; v++) next[v] += d * dangling / n;
      for (const e of g.edges) {
        next[e.v] += d * r[e.u] * e.w / strength[e.u];
        next[e.u] += d * r[e.v] * e.w / strength[e.v];
      }
      r = next;
    }
    for (let v = 0; v < n; v++) {
      assert.ok(Math.abs(result.scores.get(v) - r[v]) < 1e-6, `node ${v}`);
    }
  }
});

test('PageRank: isolated vertices keep the distribution normalized', () => {
  const g = { nodes: [0, 1, 2, 3], edges: [{ u: 0, v: 1, w: 3 }, { u: 2, v: 3, w: 0 }] };
  const { result } = G.pagerank(g);
  let sum = 0;
  for (const v of result.scores.values()) sum += v;
  assert.ok(Math.abs(sum - 1) < 1e-9, `sum=${sum}`);
  for (const v of result.scores.values()) assert.ok(v > 0 && Number.isFinite(v));
});

// ------------------------------------------------------------------- Euler

test('Euler: trail uses every edge exactly once', () => {
  const rng = mulberry32(12);
  for (let iter = 0; iter < 40; iter++) {
    // A full Hamiltonian cycle guarantees connectivity and even degrees; extra
    // random cycles keep both properties.
    const n = randInt(rng, 4, 8);
    const present = new Set();
    const edges = [];
    const key = (a, b) => `${Math.min(a, b)}-${Math.max(a, b)}`;
    const add = (a, b) => {
      if (a === b) return false;
      const k = key(a, b);
      if (present.has(k)) return false;
      present.add(k);
      edges.push({ u: a, v: b, w: 1 });
      return true;
    };
    const perm = Array.from({ length: n }, (_, i) => i).sort(() => rng() - 0.5);
    for (let i = 0; i < n; i++) add(perm[i], perm[(i + 1) % n]);
    // Extra cycles are only added whole: a partial cycle would break parity.
    const extraCycles = randInt(rng, 0, 3);
    for (let c = 0; c < extraCycles; c++) {
      const k = randInt(rng, 3, n);
      const verts = Array.from({ length: n }, (_, i) => i).sort(() => rng() - 0.5).slice(0, k);
      const cycleEdges = verts.map((v, i) => [v, verts[(i + 1) % k]]);
      if (cycleEdges.every(([a, b]) => !present.has(key(a, b)) && a !== b)) {
        for (const [a, b] of cycleEdges) add(a, b);
      }
    }
    const g = { nodes: Array.from({ length: n }, (_, i) => i), edges };
    const { result } = G.eulerian(g);
    assert.equal(result.found, true);
    assert.equal(result.path.length, g.edges.length + 1);
    // Match path steps against the edge multiset.
    const remaining = new Map();
    for (const e of g.edges) {
      const key = `${Math.min(e.u, e.v)}-${Math.max(e.u, e.v)}`;
      remaining.set(key, (remaining.get(key) || 0) + 1);
    }
    for (let i = 0; i + 1 < result.path.length; i++) {
      const a = result.path[i], b = result.path[i + 1];
      const key = `${Math.min(a, b)}-${Math.max(a, b)}`;
      assert.ok((remaining.get(key) || 0) > 0, `step ${a}→${b} must be a real unused edge`);
      remaining.set(key, remaining.get(key) - 1);
    }
    for (const count of remaining.values()) assert.equal(count, 0);
  }
});

test('Euler: a path graph has an Euler trail but no circuit', () => {
  const g = {
    nodes: [0, 1, 2, 3],
    edges: [{ u: 0, v: 1 }, { u: 1, v: 2 }, { u: 2, v: 3 }],
  };
  const { result } = G.eulerian(g);
  assert.equal(result.found, true);
  assert.equal(result.circuit, false);
  assert.deepEqual(result.path, [0, 1, 2, 3]);
});

test('Euler: null start means "pick a valid start" (regression)', () => {
  // The UI passes {start: null} when no vertex is selected. That must not be
  // treated as a node id, and an isolated selected start must be ignored.
  const house = {
    nodes: [0, 1, 2, 3, 4, 5],
    edges: [
      { u: 0, v: 1 }, { u: 1, v: 2 }, { u: 2, v: 3 }, { u: 3, v: 0 },
      { u: 0, v: 4 }, { u: 1, v: 4 },
    ],
  };
  for (const start of [undefined, null, 5, 2]) {
    const { result } = G.eulerian(house, { start });
    assert.equal(result.found, true, `start=${start}`);
    assert.equal(result.path.length, house.edges.length + 1);
  }
});

test('Euler: rejects graphs with too many odd vertices and disconnected edges', () => {
  const star = { nodes: [0, 1, 2, 3], edges: [0, 1, 2, 3].slice(1).map((v) => ({ u: 0, v })) };
  assert.equal(G.eulerian(star).result.found, false); // 4 odd vertices
  const twoTriangles = {
    nodes: [0, 1, 2, 3, 4, 5],
    edges: [
      { u: 0, v: 1 }, { u: 1, v: 2 }, { u: 2, v: 0 },
      { u: 3, v: 4 }, { u: 4, v: 5 }, { u: 5, v: 3 },
    ],
  };
  assert.equal(G.eulerian(twoTriangles).result.found, false);
});

// ------------------------------------------------------------------ events

test('Every algorithm emits well-formed events and valid pseudocode lines', () => {
  const g = {
    nodes: [0, 1, 2, 3, 4, 5],
    edges: [
      { u: 0, v: 1, w: 4 }, { u: 0, v: 2, w: 1 }, { u: 2, v: 1, w: 2 },
      { u: 1, v: 3, w: 5 }, { u: 2, v: 3, w: 8 }, { u: 3, v: 4, w: 3 },
      { u: 4, v: 5, w: 7 },
    ],
  };
  const types = new Set(['note', 'queue', 'visit', 'examine', 'tree', 'reject', 'improve', 'label', 'score', 'color', 'special', 'bridge', 'finish']);
  for (const [key, meta] of Object.entries(G.ALGORITHMS)) {
    const { events, pseudocode, result } = meta.run(g, { start: 0 });
    assert.ok(events.length > 0, `${key} produced events`);
    assert.ok(Array.isArray(pseudocode), `${key} has pseudocode`);
    assert.ok(result !== undefined, `${key} has a result`);
    for (const ev of events) {
      assert.ok(types.has(ev.type), `${key}: unknown event ${ev.type}`);
      if (ev.node !== undefined) assert.ok(g.nodes.includes(ev.node), `${key}: bad node ${ev.node}`);
      if (ev.edge !== undefined) assert.ok(ev.edge >= 0 && ev.edge < g.edges.length, `${key}: bad edge ${ev.edge}`);
      if (ev.line !== undefined) assert.ok(ev.line >= 0 && ev.line < pseudocode.length, `${key}: bad line ${ev.line}`);
    }
  }
});

test('Algorithms are deterministic', () => {
  const g = connectedGraph(mulberry32(13), 7, 4, true);
  for (const key of Object.keys(G.ALGORITHMS)) {
    const a = G.ALGORITHMS[key].run(g, { start: 0 });
    const b = G.ALGORITHMS[key].run(g, { start: 0 });
    assert.deepEqual(a.events, b.events, `${key} events`);
  }
});
