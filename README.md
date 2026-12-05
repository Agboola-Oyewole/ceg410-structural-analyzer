# CEG 410 Structural Analyzer

Interactive structural analysis software for **CEG 410: Structural Analysis II** (Group 5).
You draw a structure, load it, and the app analyses it, showing the full hand-calculation working.

**Live site:** https://agboola-oyewole.github.io/ceg410-structural-analyzer/

The slope-deflection examples are the worked examples from the CEG 410 course note (pp. 42–98), and the tests check the app's answers against the note's.

See [ROADMAP.md](ROADMAP.md) for the full plan.

## Run it

Requires Node.js 20+. There are no dependencies to install.

```bash
npm start
```

Then open http://localhost:4173 for trusses, http://localhost:4173/beam.html for beams, http://localhost:4173/frame.html for slope-deflection, or http://localhost:4173/design.html for RC beam design (or use the tabs in the top bar). It works fully offline.

## Test it

```bash
npm test
```

The engine (`js/engine/`) is pure JavaScript with no browser code, so every solver is tested in Node against known answers.

## Using the editor

| Tool | Key | What it does |
|---|---|---|
| Select | `V` | Select items, drag joints, drag empty space to pan |
| Joint | `J` | Click to place a joint, or type exact x, y coordinates |
| Member | `M` | Click point to point to chain members (new joints are created automatically) |
| Support | `S` | Click a joint: pin, roller, or roller on a wall |
| Load | `L` | Click a joint to apply Fx, Fy (kN, + right / up) |
| Section cut | `C` | Drag a line across the truss (method of sections); click a side to choose the free body |
| Delete | `E` | Click anything to remove it |

`Space` + drag pans · pinch or `⌘`/`Ctrl` + scroll zooms · `F` fits the view · `G` toggles snap · `R` shows/hides results · `⌘Z` / `⇧⌘Z` undo/redo.

## Results

The panel on the right has three tabs:

- **Properties:** edit the selected joint or member, or the structure as a whole.
- **Results:** reactions, member forces (tension +), largest forces and deflection. The canvas becomes a force map: blue for tension, red for compression, dashed for zero force, with line weight following the force. Select a joint to see its free-body diagram and equilibrium equations; select a member to see its stress, strain and change in length.
- **Working:** the full hand calculation, written like a lecture solution:
  determinacy → reactions (ΣM, ΣF) → zero-force members → method of joints, joint by joint → equilibrium checks → summary → matrix stiffness method.
- **Diagrams at every step:** the truss with lengths (m), angles (°) and loads (kN); the free-body diagram of the whole truss; each joint's free-body diagram (bars at their true angles, lengths, known and unknown forces); the section free body with the cut forces and moment points; each bar's Δx, Δy, L and θ; the joint movements u, v; the displaced shape.
- **Matrix stiffness method** (last section of Working), in 9 steps: degrees of freedom → bar EA/L → each bar's 4 × 4 [k] → global [K] → supports removed → solve [K_ff]{d_f} = {F_f} → bar forces → reactions → check. Units kN and mm, so [K] is in kN/mm (= MN/m). With no supports it still shows the unconstrained [K]. The example **Textbook truss (Mau §1.4)** reproduces the matrix in Mau, *Introduction to Structural Analysis*, §1.4.

Everything re-solves live as you edit. Indeterminate trusses (m + r > 2j) are solved with the direct stiffness method using each member's E and A.

Work autosaves in the browser. **Save** downloads a `.json` file that **Open** (or drag-and-drop) loads back, so you can keep a structure or send it to someone.

**On a phone:** the canvas fills the screen. Switch pages from the menu at the top left; New, Open, Save and light/dark are under **⋯**. Tap **Properties**, **Results** or **Working** at the bottom to slide the panel up halfway (the drawing stays visible above it). The arrow makes it full screen; ✕ or tapping the open tab closes it. Pinch with two fingers to zoom.

## Beams

| Tool | Key | What it does |
|---|---|---|
| Select | `V` | Drag supports and loads along the beam; drag the right end to change the span |
| Support | `S` | Click the beam: pin, roller or fixed |
| Point load | `P` | Click the beam (kN, + down) |
| Distributed load | `U` | Drag along the beam from start to end; equal ends give a UDL, different ends a triangular or trapezoidal load (kN/m, + down) |
| Moment | `M` | Click the beam (kN·m, + clockwise) |
| Delete | `E` | Click a support or load |

The canvas always shows the dimension chain (m) between key points A, B, C…, and while placing or dragging, the live distances to the neighbouring points.

- **Results:** reactions, |V| max, M max (sagging), M min (hogging), contraflexure points and the largest deflection, with the SFD, BMD and deflected shape drawn under the beam on the same scale.
- **Working:** the beam and its key points → determinacy → distributed loads as single forces → reactions (ΣM, ΣFy, with a check) → a cut in each segment giving V(x) and M(x) → SFD → BMD (peaks where V = 0) → deflection (EI v'' = M) → answers. Every step has its own diagram.

Indeterminate beams (propped cantilever, fixed–fixed, continuous) are solved by the stiffness method and checked against ΣFy = 0 and ΣM = 0. Beams autosave separately from trusses.

## Slope-deflection

Continuous beams and frames built from level beams and plumb columns, with or without sway, and support settlement.

| Tool | Key | What it does |
|---|---|---|
| Select | `V` | Drag joints to reshape; click a member or load to edit it |
| Joint | `J` | Click to place a joint, or type exact x, y |
| Member | `M` | Click point to point; each member stays level or plumb. `Esc` or right-click ends the chain. Set its I as a multiple (2I…) |
| Support | `S` | Click a joint: pin, roller or fixed. Settlement (mm) is set on the joint |
| Joint load | `L` | Fx, Fy (kN, + right / up) and M (kN·m, + clockwise) at a joint |
| Point load | `P` | Click a member (kN, + down on beams, → on columns) |
| Distributed load | `U` | Click a member to load all of it, or drag along it to load part; equal ends = UDL |
| Delete | `E` | Click anything to remove it |

- **Results:** θ at each free joint and the sway Δ (× EI and real values), end moments, reactions, and on the canvas the BMD (tension side) or SFD, the deflected shape and the reactions.
- **Working:** the structure and its stiffness k = I/L → unknowns (θ, Δ) → fixed-end moments, member by member with a figure → chord rotations ψ (sway and settlement) → slope-deflection equations M = FEM + (2EI/L)(2θ_near + θ_far − 3ψ) → joint equations ΣM = 0 and the shear (sway) equation ΣFx = 0 → the matrix and its solution → end moments with checks → end shears per member → axial forces and reactions joint by joint, with global checks → SFD, BMD and deflected shape → answers.

Signs: end moments, θ and ψ are clockwise +. Beams are read left to right, columns bottom to top.

Examples: continuous beam (three spans), settlement (middle support sinks 10 mm), portal frame without sway, portal frame with sway, two-storey frame. Frames autosave separately.

## Design (RC beams to BS 8110)

Open http://localhost:4173/design.html (or the Design tab). Enter the section (b, h, cover), materials (fcu, fy, fyv, aggregate), the span and how it is supported, and the ultimate design forces: M at midspan (sagging), M over the support (hogging) and V at the support. **From Beams** or **From Slope-deflection** takes the largest M and V, the span and the support type from the structure on that page (its loads should be factored, e.g. 1.4Gk + 1.6Qk).

- **Results:** the bars at midspan and over the support, the links, and every check (pass or fail). The canvas draws each cross-section with its bars, links and dimensions.
- **Working:** design data → bending (K, z, As; compression steel when K > K′ = 0.156) → bar spacing (min hagg + 5, max 47 000/fs) → shear (v, vc from Table 3.8, links from Table 3.7, sv ≤ 0.75d) → deflection (basic span/d from Table 3.9 with the Table 3.10 and 3.11 factors) → summary.
- **Bars on auto** tries T16 to T40 and keeps the lightest bars that fit in one layer and pass spacing and deflection; you can also fix the bar size.
- BS 8110-1:1997 uses 0.95fy; the 1985 edition (0.87fy) can be picked under Materials.

Examples: simply supported, doubly reinforced, continuous (midspan and support) and cantilever. Designs autosave separately.

## Project layout

```
js/engine/   pure maths: truss model and solver, beam solver (beam.js), slope-deflection solver (frame.js), RC beam design (rc-beam.js) and their working sheets, method of sections, diagram data
js/render/   SVG drawing: viewport, grid, structure, symbols
js/ui/       editor tools, panel (properties / results / working), toolbar, file handling, KaTeX rendering, SVG diagrams
js/core/     state store with undo/redo, formatting helpers
examples/    worked examples as JSON (beams in examples/beams/, frames in examples/frames/, designs in examples/design/)
tests/       node --test suites (truss, beam and frame answers checked against hand-worked and closed-form results)
vendor/      KaTeX, stored locally so the app works offline
docs/        roadmap, course material, defence notes
```

Units: kN, m, kN/m² (E), m² (A), m⁴ (I). Axes: x right, y up.
