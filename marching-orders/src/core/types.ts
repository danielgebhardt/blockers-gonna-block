/** A squad of ants: one colour, and how many crumbs it still has to carry. */
export interface Squad {
  c: number;
  n: number;
  /** Shown as "?" until it reaches the front of its tunnel. */
  hidden?: boolean;
}

export interface LevelDef {
  id: string;
  name: string;
  /** Shown on the level's banner. */
  tip?: string;
  /** Rows of crumb letters, '.' for an empty spot. */
  art: string[];
  /** Number of resting chambers. */
  slots: number;
  /** Tunnels of squads, front (next out) first. */
  columns: Squad[][];
  /** Fewest taps that clear the level. */
  par: number;
  /** One shortest solution: "t<col>" sends a tunnel's front squad, "r<colour>:<n>" re-sends a resting one. */
  solution: string[];
}
