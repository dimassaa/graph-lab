# Non-critical findings and ideas, deliberately not implemented in the 1-hour pass.
# Priority is decided by the maintainer, not by the agent.

## UX / layout
- Result panel often sits below the fold on a 900px-tall viewport, because the
  algorithms card takes ~380px. Options: collapsible algorithm groups, moving
  the trace panel under the canvas, or auto-scrolling the sidebar to the result.
- At the end of a run, edges that were only "examined" can stay yellow
  ("active"), which is technically correct but visually ambiguous. A "settle"
  pass could dim them once the algorithm finishes.
- When a preset graph is edited, the preset <select> is cleared (implemented),
  but the graph name is not shown anywhere else. A title field would help.
- The canvas editor is not fully keyboard-accessible: nodes/edges can only be
  selected by pointer. A vertex list in the sidebar would fix this.

## Algorithms
- Directed graphs are unsupported. Adding flags to adjacency, plus SCC
  (Kosaraju/Tarjan), topological sort and max-flow, would be the natural next
  step.
- Exact colouring uses a fixed node budget in the UI. A progressive budget with
  a "keep searching" button would be better than showing an upper bound
  (`χ ≤ k`) as if it were final.
- PageRank ignores negative edge weights via max(0, w). If weighted negative
  graphs ever become meaningful, define the intended semantics explicitly.
- Tarjan's recursion is shown only through disc/low labels; a call-stack
  visualisation would teach the algorithm better.
- Prim leaves an edge marked "examined" if the heap drains before the edge is
  popped in a disconnected graph. Cosmetic.

## Engineering
- No undo/redo. Graph edits are destructive; a command stack would be a small,
  well-contained addition.
- Only one graph is persisted (localStorage slot). Named graph library + JSON
  import/export already exists, but no in-app list.
- Full redraw on every animation frame is fine for tens of vertices, not for
  hundreds. Dirty-rect or layered canvases would be needed for scale.
- UI smoke test covers mouse interactions but not import/export, weight editing,
  negative weights, or the mobile layout. Those are manual today.
- Colour palette has 10 entries and repeats for χ > 10. A generated palette or
  a warning would make high-colour graphs readable.
