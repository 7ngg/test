# Floor Plan Generator

Describe a home in plain language, draw the site, and get scored 2D floor plans
with walls, doors and windows — in the vein of Finch3D, Maket.ai and TestFit.

A language model reads the brief into a structured room schedule. Every piece of
geometry after that is produced by a deterministic, seeded solver, so the same
brief and seed always give the same drawing.

## Running it

```bash
npm install
cp .env.example .env.local        # then paste your Google AI Studio key
npm run dev                       # http://localhost:3000
```

The key is optional. Without it the app falls back to a built-in keyword parser
and everything else works unchanged.

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server |
| `npm run build` | Production build |
| `npm test` | Unit and invariant tests (123) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run solve -- …` | Headless solver harness → SVG on disk |

### Headless harness

The fastest way to work on the solver — no browser, no API key, no network:

```bash
npm run solve -- --brief "3 bed 2 bath 120m2 open kitchen" --w 12 --h 10
npm run solve -- --brief "4br ensuite study" --shape l --seeds 12 --sheet
```

| Flag | Default | Meaning |
| --- | --- | --- |
| `--brief` | a 3-bed brief | The brief to parse |
| `--w`, `--h` | 12, 10 | Site width and depth in metres |
| `--shape` | `rect` | `rect`, `l`, `u` or `t` |
| `--seed`, `--seeds` | 1, 1 | First seed, and how many to run |
| `--out` | `scratch/plan.svg` | Where to write |
| `--sheet` | off | Contact sheet of all variants instead of one plan |

## How it works

```
brief ──► /api/parse-brief ──► BriefExtraction ──┐
          (Gemini, schema-constrained)           │
                                                 ├──► buildProgram ──► ProgramSpec
site outline ──────────────────────────────────► │
                                                 ▼
                                    solver.worker.ts (seeded, pure TS)
                                                 │
                  decompose site ──► slicing tree ──► simulated annealing
                                                 │
                    walls ─► doors ─► windows ─► score ─► constraint report
                                                 ▼
                                        SVG plan + variant gallery
```

**A layout is a slicing tree** — a normalized Polish expression over room ids
with `H`/`V` cut operators (Wong & Liu, 1986), sized by proportional top-down
splits. Rooms therefore tile the site exactly: overlaps and gaps are impossible
by construction rather than checked for afterwards. The cost is that only
guillotine-cuttable layouts are reachable, so some adjacency graphs cannot be
expressed — which is why adjacency is a scored soft constraint and the
constraint report names whatever it could not satisfy.

**Simulated annealing** searches that space using the three Wong–Liu moves plus
an area-reallocation move. Half the seeds start from a staircase layout and half
from a double-loaded corridor, chosen by seed parity so a batch always explores
both basins.

**Circulation is checked on the resulting geometry**, not assumed from the
program: the room adjacency graph is built from shared walls long enough to take
a door, then BFS from the front door establishes reachability, and removing each
private room in turn establishes whether you would have to walk through it.

**Everything is reported.** The constraint panel lists each stated requirement
with what the plan achieved — "Master bedroom is 11.2 m², 2.8 m² under target"
rather than a silently mediocre drawing.

## Layout

```
app/                     Next.js routes; api/parse-brief is the only server code
components/              React UI; useSolver.ts owns the worker
lib/
  types.ts               Data model and shared constants (metres throughout)
  roomDefaults.ts        Per-room-type minimums — the numbers the LLM never invents
  parse/                 Zod schema, prompt, offline parser, program builder
  geom/                  Rect primitives, rectilinear decomposition
  solver/                RNG, slicing tree, cost, annealing, circulation
  build/                 Walls, doors, windows
  render/                SVG generator shared by the app and the CLI
  score.ts               0-100 score + plain-language constraint report
workers/solver.worker.ts Runs the search off the main thread
scripts/solve.ts         Headless harness
tests/                   123 tests, including geometric invariants
```

Everything under `lib/` is pure TypeScript with no DOM and no React, which is
what lets the same code run in the browser worker, in Node tests, and in the CLI.

## Notes and limits

- **Units are metres**, areas m², grid 0.5 m in the editor and 0.1 m internally.
- **Room minimums** in `roomDefaults.ts` are conventional residential figures,
  not a substitute for a local building code. The constraint report states what
  the plan achieved so a designer can check it against whichever code applies.
- **Wall allowance**: targets are fitted to the site less a 10% estimate for
  wall thickness, so "18 m² bedroom" means 18 m² of floor you can stand on.
- **Guillotine limitation**: one hall cannot touch nine rooms in a slicing
  layout. Expect adjacency to be the axis that scores lowest on large programs;
  it is reported rather than papered over.
- **Not yet built**: manual wall/room editing, 3D extrusion, and DXF/PDF/glTF
  export.

## Security

`GEMINI_API_KEY` is read only in `app/api/parse-brief/route.ts`, never imported
into a client component or the worker, and `.env.local` is gitignored. Rotate
the key at <https://aistudio.google.com/apikey> if it has been shared anywhere.
