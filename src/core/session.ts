/**
 * A play session for one level: current state, history for unlimited undo,
 * move count, and the star rules.
 *
 * Stars:
 *   at most par + 1                3
 *   within par + 20% (min +2) + 2  2
 *   otherwise                  1
 *   then -1 if undo was used, -1 if a hint was used (never below 1).
 * Restarting gives a clean attempt (undo flag cleared). Hints stay counted for
 * the rest of the visit to the level, since a hint's knowledge survives a restart.
 */
import {
  type Compiled,
  type IMove,
  type State,
  applyMove,
  blockColor,
  checkMove,
  cloneState,
  compile,
  initialState,
  isWon,
} from './engine';
import type { LevelDef } from './types';

export interface MoveRecord {
  move: IMove;
  before: State;
  /** The move repainted its block (on a paint pot): like a peel, that ends it. */
  painted?: boolean;
}

export function starsFor(moves: number, par: number, usedUndo: boolean, usedHint: boolean): number {
  let s = moves <= par + 1 ? 3 : moves <= par + Math.max(2, Math.ceil(par * 0.2)) + 2 ? 2 : 1;
  if (usedUndo) s--;
  if (usedHint) s--;
  return Math.max(1, s);
}

export class Session {
  readonly level: LevelDef;
  readonly c: Compiled;
  state: State;
  history: MoveRecord[] = [];
  usedUndo = false;
  usedHint = false;

  constructor(level: LevelDef) {
    this.level = level;
    this.c = compile(level);
    this.state = initialState(this.c);
  }

  get moves() {
    return this.history.length;
  }

  get won() {
    return isWon(this.state);
  }

  /**
   * Apply a drag after validating it. Returns false if illegal.
   *
   * Consecutive drags of the same block are one move: if the previous move
   * only repositioned this block, the drag extends that move (dragging it
   * back where it started cancels the move). A move ends when a block leaves
   * or peels, or when a block stops on a paint pot that changes its colour.
   * Par is unaffected: one drag can always reach anywhere two consecutive
   * drags of the same block could (nothing else moved; stopping on a crack in
   * between only makes a hole) unless the first one repainted it, and that
   * ends the move. A battery pays for a move once, however many drags it
   * takes, and gets the charge back if the move is cancelled.
   */
  play(m: IMove): boolean {
    const from = this.stateFor(m.b);
    if (this.won || checkMove(this.c, from, m)) return false;
    const last = this.history[this.history.length - 1];
    const before = this.state;
    if (this.extends(m.b)) {
      last.move = m;
      this.state = applyMove(this.c, from, m);
      last.painted = this.repainted(before, m);
      // back to where the move started: it never happened (unless a crack gave way meanwhile)
      if (
        m.g < 0 &&
        last.before.pos[m.b] === m.a &&
        last.before.crumbled === this.state.crumbled &&
        last.before.paint[m.b] === this.state.paint[m.b]
      )
        this.state = this.history.pop()!.before;
      return true;
    }
    this.history.push({ move: m, before: cloneState(this.state) });
    this.state = applyMove(this.c, this.state, m);
    this.history[this.history.length - 1].painted = this.repainted(before, m);
    return true;
  }

  /**
   * The state as block b's next drag sees it: if that drag carries on the
   * current move, its battery has the charge that move used back (so a block
   * put down with its last charge can still be carried on).
   */
  stateFor(b: number): State {
    if (this.c.blocks[b].charge < 0 || !this.extends(b)) return this.state;
    const s = cloneState(this.state);
    s.used[b]--;
    return s;
  }

  /** The block with a battery whose current move can still be carried on, or -1. */
  get freeBlock(): number {
    const last = this.history[this.history.length - 1];
    return last && this.c.blocks[last.move.b].charge >= 0 && this.extends(last.move.b) ? last.move.b : -1;
  }

  /** The drag that would cancel the current move (block straight back home), or null. */
  cancelMove(): IMove | null {
    const last = this.history[this.history.length - 1];
    if (!last || !this.extends(last.move.b)) return null;
    const m = { b: last.move.b, a: last.before.pos[last.move.b], g: -1 };
    const from = this.stateFor(m.b);
    if (checkMove(this.c, from, m)) return null;
    const home = applyMove(this.c, from, m);
    return home.crumbled === last.before.crumbled && home.paint[m.b] === last.before.paint[m.b] ? m : null;
  }

  /** Did reposition m (from state `before`) change its block's colour? */
  private repainted(before: State, m: IMove): boolean {
    return m.g < 0 && blockColor(this.c, before, m.b) !== blockColor(this.c, this.state, m.b);
  }

  /** Whether a drag of block b right now would extend the current move. */
  extends(b: number): boolean {
    const last = this.history[this.history.length - 1];
    return !!last && last.move.g < 0 && last.move.b === b && !last.painted;
  }

  undo(): MoveRecord | null {
    const r = this.history.pop();
    if (!r) return null;
    this.usedUndo = true;
    this.state = r.before;
    return r;
  }

  restart() {
    this.history = [];
    this.usedUndo = false;
    this.state = initialState(this.c);
  }

  stars(): number {
    return starsFor(this.moves, this.level.par, this.usedUndo, this.usedHint);
  }
}
