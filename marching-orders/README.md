# Marching Orders

An original ant-picnic puzzle for phones, in the same family as conveyor
colour-sort games. It's a browser game that installs to the Home Screen on
iPhone/iPad (Safari: Share, then **Add to Home Screen**) and Android (Chrome:
**Install app**), and it works offline once installed.

## How it plays

- A pixel-art picnic treat sits on a plate, made of coloured crumbs. A dirt
  trail runs round the plate.
- Below ground, squads of ants wait in tunnels. Each squad has a colour and a
  number: how many crumbs it still has to carry.
- **Tap** the front squad of a tunnel to send it out. It marches one lap round
  the plate. At every row and column it passes, it looks straight in. If the
  first crumb it sees is its colour, it picks it up.
- A squad that has carried all its crumbs goes home for good.
- A squad that finishes its lap still hungry rests in one of a few
  **chambers**. Tap it to send it out again.
- A hungry squad that comes home to full chambers causes a **traffic jam**,
  and you lose (or dig a spare chamber for a star).
- Clear the plate to win. Stars: 3 at par (the fewest taps possible), 2 within
  par + 2, else 1. Each hint or spare chamber costs a star.
- You can send several squads at once; they march in single file, 3 stations
  apart, and the leader picks first. The par and the hints assume one squad at
  a time, which is always possible.
- Later levels hide some squads (`?`) until they reach the front of their tunnel.

## Tech

- TypeScript + Vite, drawn with plain **Canvas 2D**: no game engine. The whole
  game is about 42 KB of JavaScript (16 KB gzipped). Menus and dialogs are
  HTML/CSS over the canvas.
- No image or audio files: ants and crumbs are canvas paths (`src/game/draw.ts`),
  sounds are synthesised with WebAudio (`src/game/audio.ts`), and the app icons
  are rasterised at build time (`scripts/lib/iconart.ts`).
- Installable web app: `scripts/lib/webapp.ts` (a Vite plugin) emits the
  manifest, icons and a service worker (network-first page, cache-first hashed
  assets) into every build.
- `src/core` is pure TypeScript with no DOM: the rules (`game.ts`), the plate
  and trail geometry (`board.ts`) and an exact A* solver (`solver.ts`).

## Commands

```bash
npm install
npm run dev          # local dev server (also on your LAN with --host)
npm test             # rules, solver, and every shipped level
npm run build        # dist/ is the deployable web app
npx tsx scripts/generate.ts --tries 300   # regenerate src/levels/levels.json
npx tsx scripts/preview.ts                # print the pictures in a terminal
npx tsx scripts/hint-check.ts             # how fast hints are along each solution
```

Browser checks (Playwright, iPhone 13 size, real touch taps), against
`npx vite preview --port 4173`:

```bash
npx tsx e2e/play.ts 1-10 [--shots]   # each level clears in exactly par
npx tsx e2e/flows.ts                 # jam + rescue, hint, unlocking, saving
npx tsx e2e/menus.ts                 # title and album screenshots
```

Add `?level=N`, `?all` (or `#all`) to unlock everything, or `?speed=4` to the URL while testing.

## Levels

Pictures live in `scripts/lib/art.ts` (letters are crumb colours from
`src/core/palette.ts`). `scripts/generate.ts` splits each picture's colours
into squads, deals them into tunnels, solves every candidate exactly, and keeps
the one closest to that level's difficulty targets:

- a **random** player's clear rate (how forgiving it is), and
- a **greedy** player's clear rate: someone who always makes the obvious move
  (send a squad that will fill up, else re-send a resting one, else whatever
  takes most). From level 7 on, the obvious play usually fails.
