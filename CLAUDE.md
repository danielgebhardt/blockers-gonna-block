# Blockers Gonna Block — notes for Claude

An original Android sliding-block puzzle game.

- Repo: https://github.com/danielgebhardt/blockers-gonna-block
- `main` is the source of truth. Work on your session's own branch, started from the latest `main`.
- Latest APK (rebuilt by CI on every push to main): https://github.com/danielgebhardt/blockers-gonna-block/releases/download/latest/blockers-gonna-block.apk
- Web app (GitHub Pages, deployed by CI from main; the recommended way onto iPhone/iPad, via Add to Home Screen): https://danielgebhardt.github.io/blockers-gonna-block/
- Latest unsigned iOS build (same release, sideloaded with a free Apple ID; see README): https://github.com/danielgebhardt/blockers-gonna-block/releases/download/latest/blockers-gonna-block.ipa

Read `README.md` for the rules, layout and level pipeline.

## Stack / workflow (keep exactly)
- TypeScript, Phaser 4 and Vite, wrapped with Capacitor 8 for Android and iOS (`@capacitor/preferences`, `haptics`, `status-bar`). Vitest for tests; scripts run with `tsx`.
- iOS (`ios/`, Swift Package Manager) is for sideloading only, no App Store. `npm run ios` = web build + `scripts/icon.ts` + `cap sync ios`. The iOS icon/splash PNGs are rasterised by `scripts/icon.ts` from the same shapes as the Android vectors and are gitignored.
- No image or audio files committed. Everything is drawn with Phaser Graphics (`src/game/draw.ts`), and sounds are synthesised with WebAudio (`src/game/audio.ts`).
- Renders at devicePixelRatio, portrait only, and respects safe-area insets.
- App id `com.danielgebhardt.blockersgonnablock`. The debug keystore is committed (`android/keystore`). `versionCode` comes from `GITHUB_RUN_NUMBER`.
- CI (`.github/workflows/android.yml`): every push runs the tests and the web build, then an unsigned `.ipa` build on `macos-26`. Pushes to main also build the APK, republish the `latest` pre-release, attach the `.ipa` to it, and deploy `dist/` to GitHub Pages.
- Web app: `scripts/lib/webapp.ts` (Vite plugin) emits the manifest, icons and `sw.js` into every build. `src/main.ts` registers the service worker only in production browser builds (never native). It's network-first for page loads and cache-first for hashed assets. Saves use localStorage via the Preferences web fallback. Haptics fall back to `navigator.vibrate` (Android only). iOS Home Screen web apps report `vibrate` in navigator but leave it undefined; calling it threw mid-drag and froze block animations, so `buzz()` checks it is a function and swallows errors (tests/platform.test.ts).
- Commit work to the branch. Fast-forward main (`git push origin HEAD:main`) only when all tests pass and the touch playthrough clears every new level in exactly par; the user has authorised pushing main this way.
- Don't open PRs unless asked.

## Game rules (pure TS in `src/core`, no Phaser)
- **Dragging:** a dragged block follows the finger through free cells and around corners.
- **Moves:** consecutive drags of the same block are ONE move. A move ends when you drag a different block, or when a block leaves, peels or is repainted. Dragging a block straight back home cancels the move (only if its paint is unchanged too).
- **Leaving:** a block leaves through a gate of its colour if its width along that edge fits the gate.
- **Sets:**

| Levels | Set | Obstacle |
|---|---|---|
| 1–10 | Basics | none |
| 11–40 | Stonework | walls and holes |
| 41–70 | One Way | blocks that slide on one axis |
| 71–100 | Deep Freeze | ice that thaws as blocks leave |
| 101–130 | Layers | the shell peels; the core stays |
| 131–160 | Shifting Gates | gate colour cycles on each exit |
| 161–190 | Lock & Key | padlock opens once a block of that FINAL colour has left |
| 191–220 | Pressure Plates | barred gate opens only while ANOTHER block stands on its plate |
| 221–250 | Closing Time | gate shuts for good once `close` blocks have left (any gate; peels don't count) |
| 251–280 | Colour Coded | tinted floor (`tints` [x,y,colour]): only blocks of that outer colour may move onto it (a just-peeled core may step off) |
| 281–310 | Cracking Up | cracked floor (`cracks` [x,y]): collapses into a hole once a block RESTING on it moves off or leaves; passing over mid-drag is safe |
| 311–340 | Paint Pots | paint pots (`paints` [x,y,colour]): a block that ENDS a move resting on one takes that colour (its current outer layer) until repainted; a peel takes the paint with the shell, and a core uncovered on a pot is painted at once; passing over does nothing |
| 341–370 | Go With the Flow | arrow floor (`flows` [x,y,side]): a block may only slide onto one in the direction it points, and may leave it any way; only the cells a step newly covers are checked, so a block half over one can carry on or back off |
| 371–400 | Running on Empty | batteries (`charge` on a block): moves the block has left; every move, peel and exit uses one, and at zero it is stuck. A move is paid once however many drags it takes, and refunded if cancelled |
| 401–430 | Ups and Downs | posts (`posts` [x,y,phase], 0 starts down, 1 starts up): every exit swaps them all (peels don't); a raised post blocks its cell; one under a block is held down until the block has moved off (the drag that moves it off may still cross it) |

- **Stars:** 3 at most par + 1, 2 within par + 20% (minimum +2) + 2, otherwise 1. Using undo costs 1 star and using a hint costs 1 star, with a minimum of 1.
- **Unlocking:** a set opens after 5 clears in the previous set. Within a set, levels open 2 ahead of the furthest one cleared.
- **IDs and saves:** levels have permanent ids (e.g. `stone-07`), and saves are keyed by id (save v2; v1 saves migrate). Display numbers are fixed by `src/core/sets.ts`.

## Key code
- `src/core/engine.ts`: compile, moves, exits.
  - `gateOpen()` checks closing (`gateShut`), padlocks and plates.
  - `State.crumbled` is a bitmask of collapsed cracks; `fillOccupancy` marks them `HOLE` (-1), so every fit check treats them as blocked. `crumbleAfter()` applies collapses; the solver Zobrist-hashes each crack bit.
  - Tints are checked in `reachable`, `dragPath` and exit sweeps against the block's current outer colour.
  - `mayDeadEnd` (non-monotone gates, tints, cracks, paint, arrows, batteries or posts) turns on the in-game stuck warning. Tints and cracks keep forced-exit pruning (still sound).
  - `nonMonotone` (shifting, plate or closing gates, posts) disables the solver's forced-exit pruning and enables the in-game dead-end check.
  - `relaxedClear()` is the heuristic.
  - `reachable()` is the solver's hottest path: keep closures out of it (tsx wraps every named closure with `__name`, which cost 40% of solve time).
  - `State.paint` per block (-1 = own colour; normalised, never equal to the layer's own colour). `blockColor()` is the current outer colour: use it wherever a colour is checked. `paintAfter()` gives the paint after a move. `compile()` rejects a block that could cover two paint colours, a block starting on a pot, pots on tints/cracks/plates, and paint with padlocks (a block's final colour would be ambiguous).
  - Arrow floor is static: `compile()` precomputes `CBlock.stepAt` (allowed step directions per anchor) and drops exits that would sweep an arrow the wrong way. `reachable` and `dragPath` read `stepAt`; anything else that steps a block one cell must ask `arrowsAllow()` (`PlayScene.onMove` does: the neighbour may be reachable only by another route). It sets `mayDeadEnd` but not `nonMonotone`. `compile()` rejects a block starting on an arrow, and arrows on tints/cracks/pots/plates.
  - Posts add no state: `postUp()` follows from the exit count. `fillOccupancy` marks raised, uncovered posts `HOLE`, so every fit check sees them; `relaxedClear` passes `postsDown` to stay a lower bound. They set `nonMonotone` and `mayDeadEnd`, and can't sit on tints, cracks, pots or plates.
  - Batteries: `State.used` counts moves per battery block; `chargeLeft()` is what the badge shows. `compile()` needs a charge for every layer (1–9). They set `mayDeadEnd` but not `nonMonotone` (leaving now never costs more than leaving later).
- `src/core/solver.ts`: exact A* (Zobrist hashing, lazy refinement, pathmax, "same block twice" pruning). It's cross-checked against brute force in `tests/solver.test.ts`.
  - With pots, a block's code also carries its paint (P = 11 values; without pots P = 1, so other levels hash exactly as before). "Same block twice" pruning is skipped after a repaint, and the heuristic adds one move per block whose colour no gate shows (it needs a repaint first).
  - `colorsCanLeave()` runs before every search: a block with a remaining layer colour that no gate it can reach shows (and no pot colour such a gate shows) makes the puzzle unsolvable at 0 nodes. Without it the audit called an orphan's only pot "decorative" whenever proving the no-pot variant unsolvable ran out of budget.
  - With batteries, a block's code also carries moves used (Q = largest charge + 1, 1 otherwise). A move that leaves fewer charges than layers is never made, and a position already reached no later with at least as much charge everywhere drops the worse one. `SolveOptions.free` is the block whose last drag can still be carried on at no charge.
- `src/core/audit.ts`: every obstacle must change par when neutralised. A shell must cost more than its own peel. An arrow patch must play differently from plain floor AND from a wall, so every arrow's direction matters (the wall variant only asks for a solution of par length: `SolveOptions.maxLength`).
  - Posts are audited per patch of one phase (removed), plus `posts-swap`: all posts stuck as they start must change par, so the swapping itself matters.
- `src/core/session.ts`: move merging (a repaint ends the move, like a peel), undo and stars.
  - A flat block can still be carried on until another block moves: ask `session.stateFor(b)`, not `session.state`, whether a block may move. `freeBlock` and `cancelMove()` (drag it home for a refund) keep the stuck warning and hints honest.
- `src/core/levelhash.ts`: new gate and plate fields are hashed only when present, so old hashes stay valid.
- `src/game/scenes`:
  - `MenuScene`
  - `LevelSelectScene`: set overview plus a per-set grid.
  - `PlayScene`: drag input, hints via a solver worker, the stuck warning, and plate rings drawn above blocks.
- `src/game/debug.ts`: on-device diagnostics panel (DOM, not Phaser): loop, tweens, dragged block, page events, captured errors. Open with `?debug` or 5 quick taps in the top-left corner below the status bar; tap the panel to close; never persisted. It found the iOS `navigator.vibrate` bug.
- `scripts/generate.ts` takes `--only '<id regex>' --climbs N --resume --select-only`. Helpers live in `scripts/lib/{slots,construct,mutate,climb,evaluate,finish,worker}.ts`.
  - Specs take `paints` (pot cells) and `orphans` (blocks in a colour no gate has, so they must be repainted). With pots, `hasFittingGate`/`staticOk` accept any pot colour, `pruneGates` keeps gates of pot colours, and `paintsOk` (a compile) rejects ambiguous layouts. Padlocks are never mixed into set 12.
  - Specs take `flows` (arrow cells, laid only on free floor: `flowsOk`). Candidate levels with arrows take about 1 to 5 minutes per climb.
  - Specs take `posts`. Climbs take 1 to 8 minutes. 6x7 boards need about area/4.6 blocks: with 8 they came out too open.
  - Specs take `charged` (blocks with a battery, never on an iced block: both draw a counter). Less charge is always harder, so the climber drifts to batteries that only pay for leaving; `chargesOk` allows at most one of those per level and `violations` wants at least one with a move to spare.
  - `finish.ts` strips decorative obstacles and re-evaluates the level.
  - `slots.ts` has `SPEC_OVERRIDES` for `shift-20`, `plates-25`, `close-08`, `close-09`, `crack-25`, `crack-30` and `flow-30`.
- `scripts/freeze.ts '<regex>'` pins level hashes in `src/levels/levels.lock.json`.
- `scripts/repair.ts` strips decorative obstacles from existing candidates.
- `e2e/play.ts <numbers> [--shots a,b]`: Playwright at Pixel 7 size with real CDP touch drags. It asserts that each level clears in exactly par. On a set's first level it waits for the tip to really open before closing it (scene time lags in software GL, and closing early cancels the tip unseen, which is how the 221 tip crash slipped through). Exits 1 if any level fails.
- `e2e/flows.ts`: tests merged moves, undo, hint, the stuck warning, that a repaint ends the move and undo takes it back, that arrows stop a block coming the wrong way, battery charges, refunds and stranding, and that posts swap, spring up behind a block and come back on undo.
- `e2e/tips.ts [--shots]`: opens each set's first level with a fresh save and checks the "New: <set>" tip opens without errors and the game loop keeps running. A new set needs an emblem in `drawSetEmblem` (`src/game/draw.ts`), shared by the tip and the set overview; `tests/emblems.test.ts` checks every set has one.
- For Playwright, use `executablePath /opt/pw-browsers/chromium` if it exists.

## Level pipeline (per set)
1. Generate with 4 climbs per slot on 4 worker threads. Launch long jobs detached with `nohup`.
2. Re-run weak slots (any `WARN` or no candidate) with `--climbs 10 --resume`. If one still misses, change its spec in `SPEC_OVERRIDES` and delete its old candidates; don't loosen the targets. `npm test` does not check difficulty targets, so never freeze a level with a `WARN`: ask the user before shipping a near miss.
3. Run `--select-only`, then diff the levels against HEAD. Re-run the touch playthrough for any level whose pick changed.
4. Run `npm test`, then `e2e/play.ts` on every new level, then freeze, then commit and push main.

The cloud container restarts often (anywhere from 20 minutes to a few hours). Candidates persist in `scripts/out/` (gitignored), so resume with `--resume`. Check progress every 15 minutes rather than waiting hours.

## State
- All 430 levels are generated, frozen and shipped, and 1818 tests pass.
- Arrow floor, batteries and posts (sets 13–15) aren't mixed with each other. A set opens from clears in the set before it, so ship new sets in number order.
- Level 150 (`shift-20`) ships as a documented near miss of its targets.
- The generator doesn't target dead-end "traps", so the Shifting Gates, Pressure Plates and Closing Time sets test move order more than traps (Cracking Up makes real traps possible, but they aren't targeted either). Adding a trap target is a possible next improvement.
- All automated testing has been in Chromium at Pixel 7 size. The iOS build is only compile-checked in CI; it's tested on the user's devices. The user plays on a real phone and gives feedback.

## Rules for future work
- **Never change a frozen level.** Names and tips may change, since they aren't hashed.
- **Append new sets after the last set** in `src/core/sets.ts`, so existing numbering and saves are untouched.
