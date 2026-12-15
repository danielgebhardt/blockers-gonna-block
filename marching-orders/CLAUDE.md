# Marching Orders: notes for Claude

An original ant-picnic puzzle (genre: conveyor colour-sort, like Colony Flow,
but its own name, art and rules). It's an installable web app for iPhone/iPad
and Android. Read `README.md` for the rules and commands.

- Lives in `marching-orders/` on branch `claude/sleepy-davinci-6j00bx` of
  the blockers-gonna-block repo for now. It's self-contained (own package.json),
  so it can move to its own repo as is; `.github/workflows/pages.yml` is ready
  for that.
- Stack: TypeScript, Vite, Canvas 2D (no engine), Vitest, Playwright (pinned to
  1.63.0 to match the browser preinstalled in cloud sessions). No image or audio
  files. Portrait, devicePixelRatio, safe-area insets.
- `src/core` stays pure (no DOM). `Game` is deterministic and stepped one
  station at a time. The UI passes `walkSteps` so tapped squads walk to the door;
  tests use 0.
- Solver and par assume one squad on the trail at a time. Concurrency is allowed
  in play and can only differ in rare cases; the dead-end check is a soft hint,
  not a loss, for that reason.
- After changing rules or pictures: `npx tsx scripts/generate.ts`, `npm test`,
  `npm run build`, then `npx tsx e2e/play.ts 1-10` and `e2e/flows.ts` against
  `npx vite preview --port 4173`.
- Level ids are permanent (saves are keyed by id). Don't rename them.
