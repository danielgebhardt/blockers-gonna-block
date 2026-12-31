# Blockers Gonna Block

An original sliding-block puzzle for Android and iOS. Drag coloured blocks around a box and push each one out through a gate of its own colour. The gate has to be wide enough. The puzzle is the order: the blocks are in each other's way.

**Latest APK:** https://github.com/danielgebhardt/blockers-gonna-block/releases/download/latest/blockers-gonna-block.apk
(every push to `main` rebuilds it; it installs over the previous build and keeps your progress)

**Web app (iPhone, iPad, anything with a browser):** https://danielgebhardt.github.io/blockers-gonna-block/
(open it in Safari, then Share → Add to Home Screen; see [Install on iPhone / iPad](#install-on-iphone--ipad))

**Latest iOS build (unsigned, for sideloading):** https://github.com/danielgebhardt/blockers-gonna-block/releases/download/latest/blockers-gonna-block.ipa

## Rules

- A dragged block follows your finger cell by cell, in any direction and around corners, until other blocks or walls stop it. Dragging the same block again counts as the same move; a move ends when you drag a different block, or when a block leaves, peels or is repainted. Dragging a block straight back to where it started cancels the move.
- A block leaves when you push it against a gate of the same colour whose opening covers the block's whole width along that edge.
- Clear every block. There is no timer. Par is the shortest possible solution, proven by an exact solver.
- Stars: 3 for at most par + 1 moves, 2 for par + 20% (at least +2) + 2 more, otherwise 1. Using undo costs a star, and so does using a hint (each counts once per attempt). You always get at least 1 star.

370 levels in thirteen sets. Each set opens once you've cleared 5 levels of the set before it; inside a set, levels open two ahead of the furthest one you've cleared. Later waves of each set mix in the obstacles from earlier sets.

| Levels | Set | New obstacle |
|---|---|---|
| 1–10    | Basics | colours and gates |
| 11–40   | Stonework | stone walls inside the box, holes and notches in the board |
| 41–70   | One Way | blocks that slide only left/right or only up/down |
| 71–100  | Deep Freeze | frozen blocks: can't move until *n* other blocks have left |
| 101–130 | Layers | leaving through the shell colour peels the shell; the core stays and needs its own gate |
| 131–160 | Shifting Gates | gates change colour every time a block leaves |
| 161–190 | Lock & Key | a padlocked gate stays shut until a block of the padlock's colour (its core colour) has left |
| 191–220 | Pressure Plates | a barred gate opens only while *another* block stands on its plate (matching dots) |
| 221–250 | Closing Time | a gate's badge counts the exits it has left; once that many blocks have left the board (through any gate) it shuts for good |
| 251–280 | Colour Coded | tinted floor: only blocks of that colour can move onto it; everyone else goes round |
| 281–310 | Cracking Up | cracked floor: once a block that stopped on it moves off (or leaves from it), it gives way and leaves a hole for good; sliding straight across is safe |
| 311–340 | Paint Pots | a block that stops on a paint pot takes its colour and keeps it until it's repainted (a peel takes the paint with the shell); sliding over a pot does nothing |
| 341–370 | Go With the Flow | arrow floor: a block can only slide onto it the way it points, but can leave it any way |
| 371–400 | Running on Empty | a battery shows how many moves a block has left; leaving the box uses one too, and at zero the block is stuck |
| 401–430 | Ups and Downs | posts swap between up and down every time a block leaves; a raised post blocks the way, and one under a block stays down until the block moves off |

Levels have permanent ids (`stone-07`), so progress is saved per level and survives new levels being added.

## Code layout

```
src/core/      pure TypeScript rules: no Phaser
  engine.ts    board compilation, legal moves, exits/peels, ice, shifting gates
  solver.ts    exact A* (shortest solution) used for par, hints and stuck detection
  session.ts   move history, undo, star rules
  players.ts   simulated novice players (difficulty rating)
  audit.ts     "does every obstacle matter?" checks
src/game/      Phaser 4 scenes, procedural drawing, WebAudio synth, Capacitor wrappers
src/levels/    levels.json (shipped levels + solutions) and levels.lock.json (frozen hashes)
scripts/       level generator (tsx), icon generator, freeze tool
tests/         Vitest: rules, solver vs. brute force, every shipped level
e2e/           Playwright: plays levels on a Pixel 7 viewport with real touch drags
android/       Capacitor Android project (committed debug keystore)
ios/           Capacitor iOS project (Swift Package Manager; icon PNGs are generated, not committed)
```

## How levels are made

`npx tsx scripts/generate.ts [--only '^stone-'] [--climbs N] [--resume]`

For each of the 30 slots, the generator runs several simulated-annealing climbs in worker threads. Each candidate is scored by:

1. **Exact solve.** Par is the length of the shortest solution. We also measure how many moves are repositionings (not exits) and the longest run of setup moves before something can leave.
2. **Random play.** Hundreds of simulated novices: purely random, "eager" (always takes an exit when it can), and "one-move lookahead". A level is kept only when these usually fail within 1.5 × par + 2 moves. The thresholds tighten through each set of 5.
3. **Obstacle audit.** Each wall group, hole, one-way arrow, ice block, shell, shifting gate, padlock, pressure plate, closing gate, tinted, cracked or arrow patch, paint pot and battery is neutralised in turn and the level re-solved. If par doesn't change, the obstacle is decoration. A shell must cost more than its own peel move, and an arrow must play differently from a wall as well as from plain floor. Decorative obstacles are stripped and the level re-evaluated from scratch; only levels whose remaining obstacles all matter (and that still contain their set's obstacle) can ship.
4. **Variety.** Upper caps on par and setup length keep levels hard rather than tedious. Selection also penalises repeating a neighbour's shape mix, board size, or where in the solution the key moment falls.

Slot specs and targets live in `scripts/lib/slots.ts` (waves of five that ramp like the first release, with a small bump per wave). One exception: level 150 (`shift-20`) ships as a near miss of its own targets: 6 repositions where 7 were wanted, and a 4% lookahead-novice success rate against a 3% cap.

Shipped levels are frozen with `npx tsx scripts/freeze.ts`. The tests then fail if a frozen level changes, and the generator never regenerates a frozen slot.

## Develop

```bash
npm install
npm run dev          # browser, http://localhost:5173  (?level=12 jumps to a level)
npm test             # rules + solver + every level (replays, re-proves par, audits obstacles)
npm run e2e          # Playwright touch playthroughs (add --shots 1,6 for screenshots)
npm run build && npx cap sync android && (cd android && ./gradlew assembleDebug)
```

CI (`.github/workflows/android.yml`) runs the tests and the web build on every push. On `main` it also builds the APK and republishes the `latest` pre-release. `versionCode` comes from `GITHUB_RUN_NUMBER`.

On `main` the same web build is also deployed to GitHub Pages as an installable web app (manifest, icons and an offline service worker are generated by `scripts/lib/webapp.ts` during `vite build`; the service worker only registers in production browser builds, never inside the Android/iOS apps). Pages must be set to deploy from GitHub Actions (repo Settings → Pages → Source).

A separate job builds an unsigned `.ipa` on a macOS runner after every push (as a check). On `main` it attaches the `.ipa` to the same `latest` pre-release a few minutes after the APK. The iOS build number is also `GITHUB_RUN_NUMBER`.

## Install on iPhone / iPad

### Recommended: the web app (no Apple ID, never expires)

1. Open https://danielgebhardt.github.io/blockers-gonna-block/ in **Safari**.
2. Tap **Share** (the square with the arrow) → **Add to Home Screen** → **Add**.
3. Start the game from the new Home Screen icon. It opens full screen and works offline after the first launch.

It updates itself: each push to `main` is picked up the next time the app is opened with a connection. Progress is stored on the device. Use the Home Screen icon rather than a Safari tab, because the two keep separate progress. The only thing missing compared with a native build is haptics, which Safari doesn't allow web pages to use. The same link works on Android (Chrome menu → **Install app**), where vibration does work.

### Sideloading the native build

Without a paid Apple Developer account, iOS apps are signed with a free Apple ID. That signature lasts **7 days**: after that the app won't open until it is refreshed or reinstalled. Your progress is kept either way, as long as you don't delete the app. A free Apple ID can have at most 3 sideloaded apps on a device at once.

### Option A: Xcode on a Mac (simplest for your own device)

1. Install Xcode from the Mac App Store and Node 22.
2. Build and open the project:
   ```bash
   git clone https://github.com/danielgebhardt/blockers-gonna-block.git
   cd blockers-gonna-block
   npm ci
   npm run ios        # web build + icons + cap sync ios
   npm run ios:open   # opens ios/App in Xcode
   ```
3. In Xcode: **Settings → Accounts**, add your Apple ID. Then select the **App** target → **Signing & Capabilities** → Team: *(your name) (Personal Team)*. If Xcode says the bundle identifier is unavailable, add a suffix to it (e.g. `.family`).
4. Connect the iPhone/iPad by cable, tap **Trust** on the device, pick it as the run destination at the top of Xcode and press **Run** (▶).
5. The first time, the device asks you to turn on **Developer Mode** (Settings → Privacy & Security → Developer Mode, then restart). Then allow the app under Settings → General → **VPN & Device Management** → your Apple ID → Trust.

To refresh after 7 days (or to update to a newer build), `git pull`, `npm run ios`, and press Run again.

### Option B: AltStore with the CI build (better for family devices)

[AltStore](https://altstore.io) re-signs the `.ipa` from the releases page with your Apple ID and refreshes it automatically.

1. Install **AltServer** on the Mac and use it to install **AltStore** on each device (by cable, signing in with an Apple ID). Follow AltStore's own setup guide; it also covers Developer Mode.
2. On the device, open the `.ipa` link above in Safari, then share the downloaded file to AltStore (or in AltStore: **My Apps → +** and pick the file).
3. AltStore refreshes the app in the background while the device is on the same Wi-Fi as the Mac with AltServer running. If it lapses, open AltStore and tap **Refresh All**.

To update, install the new `.ipa` the same way: it replaces the old one and keeps your progress.

[SideStore](https://sidestore.io) is an AltStore fork that can refresh on the device without the Mac after the first setup.
