/**
 * The level slots: board size, what may appear, and how hard it must be.
 *
 * Sets: Basics (10), then 30 each of Stonework, One Way, Deep Freeze, Layers,
 * Shifting Gates, Lock & Key, Pressure Plates, Closing Time, Colour Coded, Cracking Up, Paint Pots,
 * Go With the Flow, Running on Empty, Ups and Downs.
 * Positions 1-5 of the first six sets are the first release (frozen).
 * Later positions come in waves of five that ramp like the first five, with a
 * small bump per wave, and increasingly mix in obstacles from earlier sets.
 */
import { SETS, levelId, levelNumber } from '../../src/core/sets';
import { fnv1a, mulberry32 } from '../../src/core/rng';
import type { Spec } from './construct';

export interface Targets {
  minPar: number;
  maxPar: number;
  maxRepos: number;
  maxSetup: number;
  minRepos: number;
  minSetup: number;
  /** Max success rate of the one-move-lookahead novice. */
  maxLook: number;
  /** Max success rate of the eager novice. */
  maxEager: number;
  /** Max number of first moves that keep par reachable. */
  maxParFirst: number;
  /** Preferred position of the key moment (fraction of the solution). */
  keyAt: 'early' | 'late' | 'any';
}

export interface Slot {
  id: string;
  index: number;
  set: number;
  pos: number;
  name: string;
  tip?: string;
  spec: Spec;
  targets: Targets;
  /** Climbs to run, iterations each. */
  climbs: number;
  iters: number;
}

const NAMES: Record<string, string[]> = {
  basics: ['Opening Moves', 'Traffic Jam', 'Elbow Room', 'Gridlock', 'The Long Way Round',
    'Bottleneck', 'Tight Squeeze', 'Shuffle', 'Pile-Up', 'Knot'],
  stone: ['Pillars', 'Bitten Box', 'Courtyard', 'Keyhole', 'Fortress',
    'Rubble', 'Quarry', 'Cloister', 'Hedge Maze', 'Ruins', 'Bastion', 'Moat', 'Crypt', 'Archway', 'Cairn',
    'Battlements', 'Gatehouse', 'Labyrinth', 'Flagstones', 'Monolith', 'Rampart', 'Catacombs', 'Masonry',
    'Dry Stone', 'Henge', 'Ziggurat', 'Keep', 'Portcullis', 'Cornerstone', 'Citadel'],
  oneway: ['Tramlines', 'Cross Traffic', 'Rails', 'Junction', 'Switchyard',
    'Sidings', 'Monorail', 'Points', 'Shunting', 'Level Crossing', 'Turntable', 'Freight', 'Signal Box',
    'Branch Line', 'Gauge', 'Sleeper', 'Express', 'Roundhouse', 'Coupling', 'Viaduct', 'Buffers', 'Loop Line',
    'Marshalling Yard', 'Cable Car', 'Funicular', 'Conveyor', 'Lanes', 'Zip Line', 'Escalator', 'Terminus'],
  ice: ['Cold Start', 'Thaw', 'Permafrost', 'Ice Queue', 'Glacier',
    'Frostbite', 'Icicle', 'Hailstorm', 'Snowdrift', 'Black Ice', 'Floe', 'Tundra', 'Rime', 'Sleet',
    'Cold Snap', 'Iceberg', 'Avalanche', 'Blizzard', 'Hoarfrost', 'Polar Night', 'Meltwater', 'Igloo',
    'Snowplough', 'Crevasse', 'Ice Shelf', 'Whiteout', 'Frozen Lake', 'Deep Winter', 'Ice Breaker', 'Absolute Zero'],
  layers: ['Onion', 'Shell Game', 'Peel Order', 'Nesting', 'Matryoshka',
    'Husk', 'Zest', 'Nutshell', 'Pearl', 'Geode', 'Chrysalis', 'Eggshell', 'Artichoke', 'Kernel', 'Seed',
    'Bark', 'Rind', 'Cocoon', 'Wrapper', 'Gift Box', 'Gobstopper', 'Jawbreaker', 'Bonbon', 'Layer Cake',
    'Strata', 'Sediment', 'Parfait', 'Lasagne', 'Mille-Feuille', 'Core Memory'],
  shift: ['Turnstile', 'Carousel', 'Tidewater', 'Clockwork', 'Grand Rehearsal',
    'Revolving Door', 'Kaleidoscope', 'Lighthouse', 'Metronome', 'Pendulum', 'Tides', 'Seasons',
    'Traffic Lights', 'Merry-Go-Round', 'Rotation', 'Sundial', 'Moon Phases', 'Prism', 'Chameleon',
    'Mood Ring', 'Ferris Wheel', 'Spin Cycle', 'Roulette', 'Weathervane', 'Hourglass', 'Orbit', 'Equinox',
    'Perpetual Motion', 'Full Circle', 'Encore'],
  locks: ['Skeleton Key', 'Padlock', 'Deadbolt', 'Tumbler', 'Master Key',
    'Latch', 'Keyring', 'Strongbox', 'Lockpick', 'Combination', 'Vault', 'Chain Lock', 'Key Cutter',
    'Treasure Chest', 'Secret Door', 'Safe Cracker', 'Locksmith', 'Jailbreak', 'Bolt Cutter', 'Lock Box',
    'Diary', 'Cipher', 'Spare Key', 'Escape Room', 'Key Card', 'Pass Code', 'Turnkey', 'Unlocked',
    'Open Sesame', 'Key Master'],
  plates: ['Hold the Door', 'Doorstop', 'Counterweight', 'Tripwire', 'Floor Switch',
    'Seesaw', 'Lever', 'Relay', 'Booby Trap', 'Pressure Point', 'Doorman', 'Lookout', 'Footprint',
    'Heavy Step', 'Weigh Station', 'Spring Loaded', 'Stand Guard', 'Sentry', 'Airlock', 'Elevator',
    'Drawbridge', 'Floodgate', 'Sluice', 'Canal Lock', 'Toggle', 'Circuit', 'Dead Man’s Switch',
    'Standby', 'Changing of the Guard', 'Last One Out'],
  close: ['Last Orders', 'Final Call', 'Shutters', 'Curfew', 'Lights Out',
    'Last Train', 'Countdown', 'Deadline', 'Now or Never', 'Sunset', 'Last Chance', 'Boarding Call',
    'Gate Closing', 'Time’s Up', 'Rush Hour', 'Happy Hour', 'Early Closing', 'Half Day', 'Sold Out',
    'Final Whistle', 'Bell Lap', 'Photo Finish', 'Buzzer Beater', 'Lock-In', 'Night Bus', 'Graveyard Shift',
    'Last Waltz', 'Fire Sale', 'Stop the Clock', 'Kicking-Out Time'],
  tint: ['Members Only', 'Dress Code', 'Red Carpet', 'Bus Lane', 'Guest List',
    'Stained Glass', 'Paint by Numbers', 'VIP Lane', 'Private Road', 'Staff Only', 'Mosaic', 'Patchwork',
    'Colour Wheel', 'Spectrum', 'Palette', 'Swatch', 'Primary Colours', 'Fast Lane', 'Tartan', 'Harlequin',
    'Checkpoint', 'Velvet Rope', 'Turf War', 'Home Ground', 'Colour Guard', 'True Colours', 'Pick a Lane',
    'Tie-Dye', 'In the Pink', 'Colour Coded'],
  crack: ['Hairline', 'Eggshells', 'Fault Line', 'Sinkhole', 'Cave-In',
    'Rotten Boards', 'Rope Bridge', 'Stepping Stones', 'Crumble', 'Landslide', 'Quicksand', 'Pothole',
    'Brittle', 'Fragile', 'Rickety', 'Collapse', 'Mind the Gap', 'Weak Spot', 'Tightrope', 'Floorboards',
    'Earthquake', 'Aftershock', 'Rubble Run', 'Burnt Bridges', 'One Way Ticket', 'No Going Back',
    'Point of No Return', 'Shaky Ground', 'Tread Lightly', 'Rock Bottom'],
  paint: ['Wet Paint', 'Fresh Coat', 'Dip Dye', 'Touch Up', 'Change of Colour',
    'Primer', 'Undercoat', 'Brushstroke', 'Paint Job', 'Splash', 'Drip Tray', 'Roller', 'Masking Tape',
    'Second Coat', 'Gloss', 'Matt Finish', 'Spray Booth', 'Colour Match', 'Mixing Pot', 'Paint Shop',
    'Splatter', 'Pigment', 'Watercolour', 'Whitewash', 'Quick Dry', 'Disguise', 'Camouflage', 'Overcoat',
    'Final Coat', 'Masterpiece'],
  flow: ['Downstream', 'Current Affairs', 'Riptide', 'Upstream', 'Whirlpool', 'Drift', 'Eddy', 'Millrace', 'Tailwind', 'Headwind', 'Slipstream', 'Undertow', 'Rapids', 'Confluence', 'Meander', 'Tributary', 'Oxbow', 'Backwater', 'Estuary', 'Weir', 'Jet Stream', 'Log Flume', 'White Water', 'Crosscurrent', 'Gulf Stream', 'Against the Tide', 'Watershed', 'Spillway', 'Swept Away', 'Waterfall'],
  charge: ['Low Battery', 'Half Charge', 'Power Saver', 'Running Low', 'Last Legs', 'Trickle Charge', 'Fuel Gauge', 'Fumes', 'Reserve Tank', 'Dead Battery', 'Short Circuit', 'Jump Start', 'Energy Saver', 'Standby Mode', 'Brownout', 'Flat Out', 'Second Wind', 'Out of Puff', 'Rationed', 'Spare Change', 'Economy Mode', 'Burnout', 'Blackout', 'Final Push', 'One Percent', 'Winding Down', 'Out of Juice', 'Conserve', 'Power Cut', 'Empty'],
  posts: ['Bollards', 'Up Periscope', 'Whack-a-Mole', 'Pistons', 'Jack-in-the-Box', 'Pop-Up', 'Trampoline', 'Yo-Yo', 'Hopscotch', 'Pogo', 'High and Low', 'Rise and Fall', 'Stalagmites', 'Car Park', 'Bouncer', 'Swings', 'Roundabouts', 'Odds and Evens', 'Musical Chairs', 'Ebb and Flow', 'Organ Pipes', 'Picket Fence', 'Off-Beat', 'Syncopation', 'Duck and Cover', 'Alternating Current', 'Tick Tock', 'Flip-Flop', 'Mexican Wave', 'What Goes Up'],
};

const TIPS: Record<string, string> = {
  basics: 'Drag a block to slide it. Push it into a gate of the same colour to send it out. It has to fit: the gate must be at least as wide as the block. Clear the box in as few moves as you can. Dragging the same block again still counts as one move.',
  stone: 'Stone pillars and missing floor never move. Plan your routes around them.',
  oneway: 'Striped blocks with arrows only slide one way: left/right or up/down. They can only leave through a gate in that direction.',
  ice: 'Frozen blocks can’t move. Every block that leaves the box chips the ice down by one. The number shows how many more exits it needs.',
  layers: 'Layered blocks: send one out through its outer colour and only the shell leaves. The core stays where it stopped and needs its own gate.',
  shift: 'Shifting gates change colour every time a block leaves. The dots show the order of colours.',
  locks: 'A padlocked gate stays shut until a block of the padlock’s colour has left the box. Peeling a shell doesn’t count: the key is a block’s core colour.',
  plates: 'A barred gate opens only while another block is parked on its pressure plate (the dots match). The block going out can’t hold the door for itself.',
  tint: 'Tinted floor only lets blocks of its own colour onto it. Every other block has to go round, but a block of that colour can park there out of the way.',
  crack: 'Cracked floor holds a block that stops on it, but once that block moves off (or leaves the box from there) the floor gives way and leaves a hole for good. Sliding straight across without stopping is safe.',
  paint: 'A block that stops on a paint pot takes the pot’s colour and keeps it until it’s repainted. Sliding over a pot without stopping does nothing. Use pots to send a block out through a gate of another colour. Stopping on a pot ends your move.',
  flow: 'A block can only slide onto an arrow tile the way it points, but can leave it any way. Check there’s a way back before you go.',
  charge: 'A battery shows how many moves a block has left. Every move uses one, and so does leaving the box. At zero the block is stuck, so save one to get it out. Dragging the same block again is still one move.',
  posts: 'Posts swap between up and down every time a block leaves the box. Blocks can’t move onto a raised post. A post under a block stays down until the block moves off.',
  close: 'Closing gates shut for good once enough blocks have left the box, through any gate. The ticks show how many more can leave before it shuts. Get the right blocks out before the doors close.',
};

const SHAPES_ALL = { mono: 1, domino: 3, I3: 2, V3: 2, O4: 1.2, L4: 1.2, T4: 1, S4: 0.6, I4: 0.4 };
const SHAPE_PALETTES: Record<string, number>[] = [
  SHAPES_ALL,
  { mono: 2, domino: 4, I3: 2, V3: 3, O4: 0.5, L4: 0.5 }, // small pieces, many of them
  { domino: 2, I3: 1, O4: 2, L4: 2, T4: 2, S4: 1, I4: 1 }, // chunky
  { domino: 3, I3: 3, I4: 2, L4: 1, V3: 1 }, // long pieces
  { mono: 1, domino: 2, V3: 3, L4: 2, T4: 2, S4: 1 }, // bendy
];

/**
 * 0-based sets whose gates make exits non-monotone (shifting, plates, closing, posts):
 * no forced-exit pruning, so their boards stay small and their late waves keep
 * the base reposition minimum.
 */
const SMALL = [5, 7, 8, 14];

/** Base targets by position within a wave (0..4); `set` is 0-based. */
function targets(pos: number, set: number, keyAt: Targets['keyAt'], wave = 0): Targets {
  const ramp = Math.min(set, 4) * 0.5; // later sets a bit tougher
  const bump = Math.min(wave, 4); // later waves a bit tougher, in the same band
  return {
    minPar: [9, 11, 12, 13, 14][pos] + Math.floor(ramp) + Math.floor(bump / 2),
    maxPar: [16, 19, 21, 24, 27][pos] + Math.floor(ramp) + bump,
    maxRepos: [6, 8, 9, 11, 12][pos] + (set >= 2 ? 1 : 0) + bump,
    maxSetup: [4, 5, 6, 7, 8][pos] + Math.floor(bump / 2),
    // shifting-gate boards stay small (exact search without forced exits), so
    // their late waves keep the base reposition minimum
    minRepos: [3, 4, 5, 5, 6][pos] + (set >= 2 ? 1 : 0) + (SMALL.includes(set) ? 0 : Math.floor(bump / 2)),
    minSetup: [2, 2, 3, 3, 4][pos],
    maxLook: [0.45, 0.32, 0.22, 0.14, 0.08][pos] - Math.min(set, 5) * 0.01,
    maxEager: [0.15, 0.1, 0.06, 0.04, 0.02][pos],
    maxParFirst: [6, 6, 5, 5, 4][pos] + (SMALL.includes(set) && wave > 0 ? 1 : 0),
    keyAt,
  };
}

type SpecBody = Omit<Spec, 'index'>;

/** The first release: positions 1-5 of every set (frozen; kept for reference). */
const FIRST: SpecBody[][] = [
  [
    { w: 5, h: 6, colors: 3, blocks: [7, 9], shapes: { mono: 1, domino: 3, I3: 2, V3: 2, O4: 1 } },
    { w: 5, h: 7, colors: 3, blocks: [8, 10], shapes: SHAPES_ALL },
    { w: 6, h: 6, colors: 4, blocks: [8, 11], shapes: SHAPES_ALL },
    { w: 6, h: 7, colors: 4, blocks: [9, 12], shapes: SHAPES_ALL },
    { w: 6, h: 8, colors: 4, blocks: [10, 13], shapes: SHAPES_ALL },
  ],
  [
    { w: 5, h: 7, colors: 3, blocks: [7, 10], shapes: SHAPES_ALL, walls: [1, 3] },
    { w: 6, h: 7, colors: 4, blocks: [8, 11], shapes: SHAPES_ALL, voids: [2, 5] },
    { w: 6, h: 7, colors: 4, blocks: [8, 11], shapes: SHAPES_ALL, walls: [1, 3], voids: [0, 3] },
    { w: 6, h: 8, colors: 4, blocks: [9, 12], shapes: SHAPES_ALL, walls: [2, 4], voids: [0, 4] },
    { w: 7, h: 8, colors: 5, blocks: [10, 13], shapes: SHAPES_ALL, walls: [1, 4], voids: [2, 6] },
  ],
  [
    { w: 5, h: 7, colors: 3, blocks: [7, 10], shapes: SHAPES_ALL, oneway: [2, 3] },
    { w: 6, h: 7, colors: 4, blocks: [8, 11], shapes: SHAPES_ALL, oneway: [2, 4] },
    { w: 6, h: 7, colors: 4, blocks: [9, 11], shapes: SHAPES_ALL, oneway: [3, 5] },
    { w: 6, h: 8, colors: 4, blocks: [9, 12], shapes: SHAPES_ALL, oneway: [3, 5], walls: [0, 2] },
    { w: 7, h: 8, colors: 5, blocks: [10, 13], shapes: SHAPES_ALL, oneway: [3, 6], voids: [0, 3] },
  ],
  [
    { w: 5, h: 7, colors: 3, blocks: [7, 10], shapes: SHAPES_ALL, ice: [1, 2] },
    { w: 6, h: 7, colors: 4, blocks: [8, 11], shapes: SHAPES_ALL, ice: [2, 3] },
    { w: 6, h: 7, colors: 4, blocks: [9, 11], shapes: SHAPES_ALL, ice: [2, 3], oneway: [0, 1] },
    { w: 6, h: 8, colors: 4, blocks: [9, 12], shapes: SHAPES_ALL, ice: [2, 4], walls: [0, 2] },
    { w: 7, h: 8, colors: 5, blocks: [10, 13], shapes: SHAPES_ALL, ice: [3, 4], oneway: [0, 2] },
  ],
  [
    { w: 5, h: 7, colors: 3, blocks: [7, 9], shapes: SHAPES_ALL, layered: [1, 2] },
    { w: 6, h: 7, colors: 4, blocks: [8, 10], shapes: SHAPES_ALL, layered: [2, 3] },
    { w: 6, h: 7, colors: 4, blocks: [8, 11], shapes: SHAPES_ALL, layered: [2, 3], ice: [0, 1] },
    { w: 6, h: 8, colors: 4, blocks: [9, 11], shapes: SHAPES_ALL, layered: [2, 4], oneway: [0, 2] },
    { w: 6, h: 8, colors: 4, blocks: [10, 12], shapes: SHAPES_ALL, layered: [2, 3], walls: [0, 2] },
  ],
  [
    { w: 5, h: 6, colors: 3, blocks: [6, 8], shapes: SHAPES_ALL, shifting: [1, 1] },
    { w: 6, h: 6, colors: 4, blocks: [7, 9], shapes: SHAPES_ALL, shifting: [1, 2] },
    { w: 6, h: 7, colors: 4, blocks: [7, 10], shapes: SHAPES_ALL, shifting: [1, 2], ice: [1, 1], oneway: [0, 2] },
    { w: 6, h: 7, colors: 4, blocks: [8, 10], shapes: SHAPES_ALL, shifting: [1, 2], layered: [1, 2], walls: [0, 2] },
    { w: 6, h: 8, colors: 5, blocks: [8, 11], shapes: SHAPES_ALL, shifting: [1, 2], layered: [1, 1], ice: [1, 1], oneway: [1, 2], voids: [0, 3] },
  ],
];

/** Board sizes per set for new levels (portrait phone friendly). */
const SIZES: [number, number][][] = [
  [[5, 6], [5, 7], [6, 6], [6, 7], [6, 8]],
  [[5, 7], [6, 6], [6, 7], [6, 8], [7, 7], [7, 8]],
  [[5, 7], [6, 6], [6, 7], [6, 8], [7, 7], [7, 8]],
  [[5, 7], [6, 6], [6, 7], [6, 8], [7, 7], [7, 8]],
  [[5, 7], [6, 6], [6, 7], [6, 8]], // layers: big boards came out too easy
  [[5, 6], [5, 7], [6, 6], [6, 7]], // shifting: keep the exact search tractable
  [[5, 7], [6, 6], [6, 7], [6, 8], [7, 7]], // locks: monotone, search stays fast
  [[5, 6], [5, 7], [6, 6], [6, 7]], // plates: no forced exits, like shifting
  [[5, 6], [5, 7], [6, 6], [6, 7]], // closing: no forced exits either
  [[5, 7], [6, 6], [6, 7], [6, 8], [7, 7]], // tints: static, search stays fast
  [[5, 7], [6, 6], [6, 7], [6, 8], [7, 7]], // cracks: forced exits stay sound
  [[5, 7], [6, 6], [6, 7], [6, 8]], // paint: forced exits stay sound, but paint multiplies the states
  [[5, 7], [6, 6], [6, 7], [6, 8], [7, 7]], // flow: static, forced exits stay sound
  [[5, 7], [6, 6], [6, 7], [6, 8]], // charge: forced exits stay sound, but moves used multiply the states
  [[5, 6], [5, 7], [6, 6], [6, 7]], // posts: no forced exits, like shifting
];

/** The obstacle each set introduces, as a spec fragment. */
function ownObstacle(set: number, wave: number, rng: () => number): Partial<SpecBody> {
  const w = Math.min(wave, 4);
  switch (set) {
    case 2: {
      const r = rng();
      if (r < 0.35) return { walls: [2, 4 + (w >> 1)] };
      if (r < 0.65) return { voids: [3, 6 + w] };
      return { walls: [1, 3], voids: [2, 5] };
    }
    case 3:
      return { oneway: [2, 4 + (w >> 1)] };
    case 4:
      return { ice: [1 + (w >> 2), 3 + (w >> 1)] };
    case 5:
      return { layered: [1 + (w >> 2), 3] };
    case 6:
      return { shifting: [1, 2] };
    case 7:
      return { locks: [1 + (w >> 2), 2 + (w >> 1)] };
    case 8:
      return { plates: [1, 1 + (w >> 2)] };
    case 9:
      // a spare gate of some colour gives a slower way round a gate that has shut
      return { closing: [1, w >= 1 ? 2 : 1], extraGates: [0, 1] };
    case 10:
      return { tints: [2 + (w >> 1), 4 + w] };
    case 11:
      return { cracks: [2 + (w >> 1), 4 + w] };
    case 12:
      // pots of gate colours; the first wave always has a block no gate takes until it is repainted
      return { paints: [1 + (w >> 2), 3 + (w >> 1)], orphans: w === 0 ? [1, 1] : [0, 2] };
    case 13:
      return { flows: [2 + (w >> 1), 4 + w] };
    case 14:
      return { charged: [1 + (w >> 2), 3 + (w >> 1)] };
    case 15:
      return { posts: [2, 4 + (w >> 1)] };
  }
  return {};
}

/** Earlier sets' obstacles mixed in (each must still matter: the audit checks). */
function mixes(set: number, wave: number, rng: () => number): Partial<SpecBody> {
  // shifting gates (6) are never mixed in: they make the exact search too slow.
  // Padlocks (7) don't mix with paint (a block's final colour would be ambiguous).
  const pool = [2, 3, 4, 5, 7, 10].filter((s) => s < set && !(set === 12 && s === 7));
  if (!pool.length || wave === 0) return {};
  const chance = [0, 0.45, 0.65, 0.75, 0.85, 0.9][Math.min(wave, 5)];
  let n = rng() < chance ? 1 : 0;
  if (n && wave >= 3 && rng() < 0.4) n = 2;
  const out: Partial<SpecBody> = {};
  for (const s of pool.sort(() => rng() - 0.5).slice(0, n)) {
    if (s === 2) Object.assign(out, rng() < 0.5 ? { walls: [1, 3] } : { voids: [2, 4] });
    if (s === 3) out.oneway = [1, 2];
    if (s === 4) out.ice = [1, 2];
    if (s === 5) out.layered = [1, 2];
    if (s === 7) out.locks = [1, 1];
    if (s === 10) out.tints = [1, 3];
  }
  return out;
}

function newSpec(set: number, pos: number): SpecBody {
  const rng = mulberry32(parseInt(fnv1a(levelId(set, pos)), 16));
  const wave = Math.floor((pos - 1) / 5);
  const p = (pos - 1) % 5;
  const sizes = SIZES[set - 1];
  // bigger boards toward the end of a wave, with some randomness
  const k = Math.min(sizes.length - 1, Math.max(0, Math.round((p / 4) * (sizes.length - 1) + (rng() - 0.5) * 2)));
  const [w, h] = sizes[k];
  const area = w * h;
  // posts: 6x7 boards with 8 blocks came out too open (par 12-16, up to 41 par-first moves), so those are denser
  const sparse = set === 6 || set === 8 || set === 9 || (set === 15 && area < 42);
  const lo = Math.round(area / (sparse ? 5.2 : 4.6));
  const colors = Math.min(set >= 5 ? 4 : 5, 3 + (area >= 36 ? 1 : 0) + (area >= 49 ? 1 : 0));
  return {
    w,
    h,
    colors,
    blocks: [lo, lo + 3],
    shapes: SHAPE_PALETTES[Math.floor(rng() * SHAPE_PALETTES.length)],
    ...mixes(set, wave, rng),
    ...ownObstacle(set, wave, rng),
  };
}

const KEYS: Targets['keyAt'][] = ['early', 'any', 'late'];

/**
 * Hand overrides for slots whose derived spec proved infeasible (no candidate
 * passed in 10 climbs). Only for unfrozen slots.
 */
const SPEC_OVERRIDES: Record<string, SpecBody> = {
  // small pieces + walls + layers left its shifting gate decorative every time
  'shift-20': { w: 6, h: 7, colors: 4, blocks: [8, 11], shapes: SHAPES_ALL, layered: [1, 2], shifting: [1, 2] },
  // its mixed-in shell was decoration in every climb; the plate and padlock both matter
  'plates-25': { w: 6, h: 7, colors: 4, blocks: [8, 11], shapes: SHAPES_ALL, locks: [1, 1], plates: [1, 2] },
  // too open in all 4 climbs (par 9-13 < 14, up to 17 par-first moves): two more blocks
  'close-08': { w: 6, h: 6, colors: 4, blocks: [9, 12], shapes: SHAPES_ALL, closing: [1, 2], extraGates: [0, 1] },
  'close-09': { w: 6, h: 7, colors: 4, blocks: [9, 12], shapes: SHAPES_ALL, oneway: [1, 2], closing: [1, 2], extraGates: [0, 1] },
  // 7x7 came out too open in all 10 climbs (repos 4-8 < 9, up to 13 par-first moves): denser 6x7
  'crack-25': { w: 6, h: 7, colors: 4, blocks: [10, 13], shapes: SHAPES_ALL, walls: [1, 3], cracks: [4, 8] },
  // same on 7x7, and its one-way block kept being stripped as decoration: denser 6x7, no voids
  'crack-30': { w: 6, h: 7, colors: 4, blocks: [10, 13], shapes: SHAPES_ALL, oneway: [1, 2], cracks: [4, 8] },
  // same on 7x7 (7 climbs, none close: repos 3-8 < 9 in most, shell or arrows stripped as decoration): denser 6x7
  'flow-30': { w: 6, h: 7, colors: 4, blocks: [10, 13], shapes: SHAPES_ALL, layered: [1, 2], flows: [4, 8] },
};

export const SLOTS: Slot[] = SETS.flatMap((setDef, si) => {
  const set = si + 1;
  return Array.from({ length: setDef.size }, (_, k) => {
    const pos = k + 1;
    const id = levelId(set, pos);
    const index = levelNumber(set, pos);
    const wave = Math.floor((pos - 1) / 5);
    const body =
      pos <= 5 && si < FIRST.length ? FIRST[si][pos - 1] : (SPEC_OVERRIDES[levelId(set, pos)] ?? newSpec(set, pos));
    const keyAt =
      pos <= 5 && si < FIRST.length ? (['early', 'any', 'late', 'any', 'late'] as const)[pos - 1] : KEYS[(pos + set) % 3];
    const heavy =
      set >= 5 || !!body.layered || !!body.shifting || !!body.plates || !!body.closing || !!body.tints || !!body.cracks || !!body.paints || !!body.flows;
    return {
      id,
      index,
      set,
      pos,
      name: NAMES[setDef.key][pos - 1],
      tip: pos === 1 ? TIPS[setDef.key] : undefined,
      spec: { index, ...body },
      targets: targets((pos - 1) % 5, si, keyAt, wave),
      climbs: 4,
      iters: set === 6 || set === 8 || set === 9 || set === 15 ? 300 : heavy ? 380 : 450,
    };
  });
});

export const slotById = (id: string) => SLOTS.find((s) => s.id === id);
