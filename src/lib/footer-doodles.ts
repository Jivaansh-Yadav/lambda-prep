export type DoodleId = 'pencil' | 'eraser' | 'trophy' | 'ruler';

export type DoodleState =
  | 'sit'
  | 'walk'
  | 'work'
  | 'sleep'
  | 'play'
  | 'fight'
  | 'trampoline'
  | 'ramp'
  | 'gun_shoot'
  | 'play_dead'
  | 'scolded'
  | 'drag'
  | 'happy';

export type DoodleMood = 'calm' | 'happy' | 'sleepy' | 'wild' | 'scolded' | 'dead';

export type DoodleBubble =
  | 'scribble'
  | 'heart'
  | 'zzz'
  | 'sparkle'
  | 'anger'
  | 'swear'
  | 'sweat'
  | 'music'
  | 'stars'
  | 'laugh'
  | null;

export interface DoodleProjectile {
  id: number;
  x: number;
  vx: number;
  fromId: DoodleId;
  targetId: DoodleId;
  color: string;
  age: number;
}

export interface DoodlePropState {
  active: boolean;
  /** Relative X (0..1) inside usable width. */
  frac: number;
  /** Seconds remaining while active (or cooldown while hidden). */
  timer: number;
  /** Brief smoke/dust puff timer (seconds) on spawn/despawn. */
  puffTimer: number;
  /** Bounce visual timer (used by trampoline). */
  bounce: number;
}

export interface DoodleEntity {
  id: DoodleId;
  name: string;
  /** Center X position along the ledge in CSS pixels. */
  x: number;
  /** Horizontal speed in CSS pixels/second. */
  vx: number;
  /** -1 looking left, 1 looking right. */
  facing: -1 | 1;
  state: DoodleState;
  mood: DoodleMood;
  stateTimer: number;
  partnerId: DoodleId | null;
  bobPhase: number;
  bubble: DoodleBubble;
  /** Comic censored text when bubble === 'swear'. */
  swearText: string;
  /** Vertical bounce offset (negative = jumped up). */
  liftY: number;
  /** Vertical velocity for trampoline/ramp arcs. */
  vy: number;
  /** Current tilt angle override in degrees (e.g. play_dead = 88). */
  angleDeg: number;
  /** Brief flash after a drag drop. */
  dropReactionTimer: number;
  /** Cooldown before interacting with props again. */
  propCooldown: number;
  /** Stride tracker for plumpy footstep sounds. */
  lastStrideStep: number;
  /** Internal timer for shooting follow-up / swear cycling. */
  actionCooldown: number;
}

export interface DoodleSimState {
  entities: DoodleEntity[];
  projectiles: DoodleProjectile[];
  width: number;
  margin: number;
  /** Dynamic trampoline prop that magically appears/disappears with smoke. */
  trampoline: DoodlePropState;
  /** Dynamic skate ramp prop that magically appears/disappears with smoke. */
  ramp: DoodlePropState;
  /** Accumulates excitement when multiple doodles play wildly on props. */
  propWildMeter: number;
  /** After Fliky GRRs, doodles go quiet and take turns politely one by one. */
  politeTimer: number;
  /** Seconds until another spontaneous fight can start. */
  fightCooldown: number;
  /** Seconds until another playful gun duel can start. */
  gunCooldown: number;
  /** Seconds until another all-out wild chaos can happen. */
  allWildCooldown: number;
  /** True while all doodles are going wild together. */
  isAllWild: boolean;
  /** Elapsed time of the current active fight/chaos (triggers Fliky scold). */
  fightElapsed: number;
  /** Remaining duration of Fliky's scold state. */
  scoldTimer: number;
  /** Center X of the active scold target. */
  scoldTargetX: number | null;
  /** Next unique projectile ID. */
  nextProjId: number;
}

export interface DoodleSimEvents {
  /** Fired once when Fliky steps in to scold fighting/wild doodles. */
  flikyScoldX: number | null;
  /** True when Fliky's scold is extra dramatic (all-out wild chaos). */
  flikyScoldDramatic: boolean;
  /** True while two or more doodles are actively fighting/chaotic. */
  isFighting: boolean;
  /** True while doodles are quietly taking turns after Fliky scolded them. */
  isPoliteQuiet: boolean;
  /** Center X of fighting doodles if any. */
  fightCenterX: number | null;
  /** ID of doodle that just started a wholesome moment. */
  wholesomeTriggered: boolean;
  /** Plumpy footstep IDs emitted this frame. */
  footstepIds: DoodleId[];
  /** True when a doodle just bounced on the trampoline. */
  trampolineHit: boolean;
  /** True when a doodle just launched high & far off the ramp. */
  rampLaunch: boolean;
  /** True when a prop magically spawned with a smoke dust cloud. */
  propSpawned: boolean;
  /** True when a playful toy gun fired this frame. */
  gunFired: boolean;
  /** True when a foam dart hit a doodle and triggered play_dead. */
  pretendDeathHit: boolean;
}

export const DOODLE_MARGIN = 44;
export const DOODLE_MIN_GAP = 50;
export const DOODLE_FIGHT_TRIGGER_SCOLD_S = 3.8;
export const DOODLE_ALL_WILD_TRIGGER_SCOLD_S = 4.2;
export const DOODLE_SCOLD_DURATION_S = 3.1;
export const DOODLE_POLITE_DURATION_S = 14;
export const DOODLE_MAX_DT_S = 0.05;
export const DOODLE_TRAMPOLINE_FRAC = 0.27;
export const DOODLE_RAMP_FRAC = 0.73;

/** Higher & farther skate ramp arc physics! */
export const RAMP_LAUNCH_VY = -295;
export const RAMP_LAUNCH_VX = 195;
export const GRAVITY_GROUND = 640;
export const GRAVITY_RAMP = 460;

export const SWEAR_CLOUDS: readonly string[] = [
  '$@#%!',
  '!@*#?',
  '#&%$!',
  '@!*$%',
  '&%$#!',
  '*@#&!',
];

const ALL_IDS: readonly DoodleId[] = ['pencil', 'eraser', 'trophy', 'ruler'];
const DOODLE_NAMES: Record<DoodleId, string> = {
  pencil: 'Pip',
  eraser: 'Mochi',
  trophy: 'Goldie',
  ruler: 'Remy',
};

const WALK_SPEED: Record<DoodleId, number> = {
  pencil: 40,
  eraser: 29,
  trophy: 34,
  ruler: 36,
};

const DART_COLORS: Record<DoodleId, string> = {
  pencil: '#FB923C',
  eraser: '#F472B6',
  trophy: '#FACC15',
  ruler: '#34D399',
};

function clamp(val: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.max(min, Math.min(max, val));
}

function pickSwear(rand: () => number): string {
  return SWEAR_CLOUDS[Math.floor(rand() * SWEAR_CLOUDS.length) % SWEAR_CLOUDS.length]!;
}

function moodForState(state: DoodleState): DoodleMood {
  switch (state) {
    case 'fight':
    case 'gun_shoot':
      return 'wild';
    case 'play_dead':
      return 'dead';
    case 'scolded':
      return 'scolded';
    case 'sleep':
      return 'sleepy';
    case 'play':
    case 'happy':
    case 'trampoline':
    case 'ramp':
      return 'happy';
    default:
      return 'calm';
  }
}

function bubbleForState(state: DoodleState, id: DoodleId, rand: () => number = Math.random): DoodleBubble {
  switch (state) {
    case 'work':
      return id === 'pencil' ? 'scribble' : id === 'trophy' ? 'sparkle' : id === 'eraser' ? 'sparkle' : 'music';
    case 'sleep':
      return 'zzz';
    case 'play':
    case 'happy':
      return 'heart';
    case 'trampoline':
    case 'ramp':
      return 'sparkle';
    case 'fight':
      return rand() < 0.72 ? 'swear' : 'anger';
    case 'gun_shoot':
      return 'swear';
    case 'play_dead':
      return 'stars';
    case 'scolded':
      return 'sweat';
    default:
      return null;
  }
}

export function getTrampolineX(sim: DoodleSimState): number {
  return sim.margin + Math.max(60, sim.width - sim.margin * 2) * sim.trampoline.frac;
}

export function getRampX(sim: DoodleSimState): number {
  return sim.margin + Math.max(60, sim.width - sim.margin * 2) * sim.ramp.frac;
}

/** Spawns a prop magically with a swirling smoke/dust cloud and delights nearby doodles. */
export function spawnProp(
  sim: DoodleSimState,
  kind: 'trampoline' | 'ramp',
  rand: () => number = Math.random,
): void {
  const prop = kind === 'trampoline' ? sim.trampoline : sim.ramp;
  prop.active = true;
  prop.frac = kind === 'trampoline' ? 0.18 + rand() * 0.24 : 0.58 + rand() * 0.24;
  prop.timer = 20 + rand() * 10;
  prop.puffTimer = 0.95;
  prop.bounce = 0;

  const propX = kind === 'trampoline' ? getTrampolineX(sim) : getRampX(sim);
  // Delight the calm doodles so they turn happily toward the newly conjured toy!
  for (const e of sim.entities) {
    if (e.state === 'sit' || e.state === 'walk' || e.state === 'sleep' || e.state === 'work') {
      e.mood = 'happy';
      e.bubble = rand() < 0.55 ? 'sparkle' : 'heart';
      if (sim.politeTimer <= 0) {
        e.state = 'walk';
        const dir: -1 | 1 = propX >= e.x ? 1 : -1;
        e.facing = dir;
        e.vx = dir * WALK_SPEED[e.id] * 1.15;
        e.stateTimer = 3.2;
      }
    }
  }
}

/** Creates the initial balanced layout of doodles along the success card bottom border. */
export function createDoodleSim(
  width: number,
  options?: { compact?: boolean },
): DoodleSimState {
  const safeW = Math.max(260, width);
  const margin = Math.min(DOODLE_MARGIN, Math.max(24, safeW * 0.07));
  const usable = Math.max(140, safeW - margin * 2);

  const entities: DoodleEntity[] = ALL_IDS.map((id, idx) => {
    const frac = (idx + 0.5) / ALL_IDS.length;
    const initialState: DoodleState = idx % 2 === 0 ? 'sit' : 'walk';
    const facing: -1 | 1 = idx < ALL_IDS.length / 2 ? 1 : -1;
    return {
      id,
      name: DOODLE_NAMES[id],
      x: margin + usable * frac,
      vx: initialState === 'walk' ? facing * WALK_SPEED[id] * 0.78 : 0,
      facing,
      state: initialState,
      mood: moodForState(initialState),
      stateTimer: 2.0 + idx * 0.9,
      partnerId: null,
      bobPhase: idx * 1.4,
      bubble: bubbleForState(initialState, id),
      swearText: SWEAR_CLOUDS[idx % SWEAR_CLOUDS.length]!,
      liftY: 0,
      vy: 0,
      angleDeg: 0,
      dropReactionTimer: 0,
      propCooldown: 1.5 + idx * 0.6,
      lastStrideStep: 0,
      actionCooldown: 0,
    };
  });

  return {
    entities,
    projectiles: [],
    width: safeW,
    margin,
    // Start props hidden briefly so users actually see them puff into existence magically!
    trampoline: {
      active: false,
      frac: DOODLE_TRAMPOLINE_FRAC,
      timer: options?.compact ? 3.5 : 3.0,
      puffTimer: 0,
      bounce: 0,
    },
    ramp: {
      active: false,
      frac: DOODLE_RAMP_FRAC,
      timer: options?.compact ? 7.5 : 6.5,
      puffTimer: 0,
      bounce: 0,
    },
    propWildMeter: 0,
    politeTimer: 0,
    fightCooldown: 8.5,
    gunCooldown: 11.5,
    allWildCooldown: 26,
    isAllWild: false,
    fightElapsed: 0,
    scoldTimer: 0,
    scoldTargetX: null,
    nextProjId: 1,
  };
}

/** Re-clamps all doodles inside the updated footer width without losing state. */
export function resizeDoodleSim(sim: DoodleSimState, nextWidth: number): void {
  const safeW = Math.max(260, nextWidth);
  const prevUsable = Math.max(1, sim.width - sim.margin * 2);
  const margin = Math.min(DOODLE_MARGIN, Math.max(24, safeW * 0.07));
  const nextUsable = Math.max(1, safeW - margin * 2);

  for (const e of sim.entities) {
    const rel = clamp((e.x - sim.margin) / prevUsable, 0, 1);
    e.x = clamp(margin + rel * nextUsable, margin, safeW - margin);
  }
  sim.width = safeW;
  sim.margin = margin;
}

function releasePartner(sim: DoodleSimState, entity: DoodleEntity, nextState: DoodleState = 'walk'): void {
  if (!entity.partnerId) return;
  const partner = sim.entities.find((item) => item.id === entity.partnerId);
  entity.partnerId = null;
  if (partner && partner.partnerId === entity.id) {
    partner.partnerId = null;
    if (partner.state !== 'drag' && partner.state !== 'play_dead') {
      partner.state = nextState;
      partner.mood = moodForState(nextState);
      partner.bubble = nextState === 'scolded' ? 'sweat' : null;
      partner.stateTimer = nextState === 'scolded' ? 1.9 : 2.5;
      const awayDir: -1 | 1 = partner.x >= entity.x ? 1 : -1;
      partner.facing = awayDir;
      partner.vx = nextState === 'walk' ? awayDir * WALK_SPEED[partner.id] * 0.8 : 0;
    }
  }
}

export function launchOnTrampoline(sim: DoodleSimState, entity: DoodleEntity): void {
  entity.state = 'trampoline';
  entity.mood = 'happy';
  entity.bubble = 'sparkle';
  entity.vy = -255;
  entity.liftY = -4;
  entity.stateTimer = 1.25;
  entity.propCooldown = sim.politeTimer > 0 ? 5.2 : 3.4;
  entity.vx = entity.facing * WALK_SPEED[entity.id] * 0.35;
  sim.trampoline.bounce = 1;
}

/** Launches a doodle higher & farther off the left sloped side of the mini skate ramp. */
export function launchOnRamp(sim: DoodleSimState, entity: DoodleEntity): void {
  entity.facing = 1;
  entity.state = 'ramp';
  entity.mood = 'happy';
  entity.bubble = 'sparkle';
  entity.vy = RAMP_LAUNCH_VY;
  entity.vx = RAMP_LAUNCH_VX;
  entity.liftY = -6;
  entity.angleDeg = -24;
  entity.stateTimer = 1.5;
  entity.propCooldown = sim.politeTimer > 0 ? 5.8 : 3.8;
}

export function fireToyGun(
  sim: DoodleSimState,
  shooter: DoodleEntity,
  target: DoodleEntity,
  rand: () => number = Math.random,
): void {
  const dir: -1 | 1 = target.x >= shooter.x ? 1 : -1;
  shooter.facing = dir;
  shooter.state = 'gun_shoot';
  shooter.mood = 'wild';
  shooter.bubble = 'swear';
  shooter.swearText = pickSwear(rand);
  shooter.stateTimer = 1.25;
  shooter.vx = -dir * 18;
  shooter.liftY = -3;
  shooter.actionCooldown = 0.85;
  sim.projectiles.push({
    id: sim.nextProjId++,
    x: shooter.x + dir * 20,
    vx: dir * 260,
    fromId: shooter.id,
    targetId: target.id,
    color: DART_COLORS[shooter.id],
    age: 0,
  });
}

export function triggerAllWild(sim: DoodleSimState, rand: () => number = Math.random): void {
  sim.isAllWild = true;
  sim.politeTimer = 0;
  sim.propWildMeter = 0;
  sim.fightElapsed = 0;
  sim.allWildCooldown = 38;
  sim.fightCooldown = 26;
  for (let i = 0; i < sim.entities.length; i += 1) {
    const e = sim.entities[i]!;
    if (e.state === 'drag') continue;
    e.partnerId = null;
    e.state = i % 2 === 0 ? 'fight' : 'gun_shoot';
    e.mood = 'wild';
    e.bubble = 'swear';
    e.swearText = pickSwear(rand);
    e.stateTimer = DOODLE_ALL_WILD_TRIGGER_SCOLD_S + 1;
    e.vy = -80 - rand() * 70;
    e.facing = i < sim.entities.length / 2 ? 1 : -1;
    e.vx = e.facing * (48 + rand() * 28);
    e.actionCooldown = 0.35 + i * 0.28;
  }
}

export function startDoodleDrag(sim: DoodleSimState, id: DoodleId): void {
  const entity = sim.entities.find((item) => item.id === id);
  if (!entity) return;
  const wasFighting = entity.state === 'fight' || entity.state === 'gun_shoot';
  releasePartner(sim, entity, wasFighting ? 'scolded' : 'sit');
  if (wasFighting) {
    sim.fightElapsed = 0;
    sim.isAllWild = false;
    sim.fightCooldown = Math.max(sim.fightCooldown, 12);
  }
  entity.state = 'drag';
  entity.mood = 'happy';
  entity.bubble = null;
  entity.vx = 0;
  entity.vy = 0;
  entity.angleDeg = -8;
  entity.liftY = -12;
}

export function moveDoodleDrag(sim: DoodleSimState, id: DoodleId, clientRelativeX: number): void {
  const entity = sim.entities.find((item) => item.id === id);
  if (!entity || entity.state !== 'drag') return;
  const nextX = clamp(clientRelativeX, sim.margin, sim.width - sim.margin);
  if (Math.abs(nextX - entity.x) > 0.6) {
    entity.facing = nextX >= entity.x ? 1 : -1;
  }
  entity.x = nextX;
}

export function endDoodleDrag(sim: DoodleSimState, id: DoodleId): void {
  const entity = sim.entities.find((item) => item.id === id);
  if (!entity || entity.state !== 'drag') return;
  entity.x = clamp(entity.x, sim.margin, sim.width - sim.margin);
  if (sim.trampoline.active && Math.abs(entity.x - getTrampolineX(sim)) < 36) {
    launchOnTrampoline(sim, entity);
    entity.dropReactionTimer = 0.55;
    return;
  }
  if (sim.ramp.active && Math.abs(entity.x - getRampX(sim)) < 36) {
    launchOnRamp(sim, entity);
    entity.dropReactionTimer = 0.55;
    return;
  }
  entity.state = 'sit';
  entity.mood = 'happy';
  entity.bubble = 'sparkle';
  entity.stateTimer = 2.0;
  entity.vx = 0;
  entity.vy = 0;
  entity.angleDeg = 0;
  entity.liftY = -4;
  entity.dropReactionTimer = 0.55;
}

/** Triggers Fliky's scold: silences the chaos and starts polite one-by-one turn taking! */
export function triggerFlikyScold(sim: DoodleSimState, centerX: number): boolean {
  const wasAllWild = sim.isAllWild || sim.propWildMeter >= 3;
  sim.scoldTimer = wasAllWild ? DOODLE_SCOLD_DURATION_S + 0.5 : DOODLE_SCOLD_DURATION_S;
  sim.politeTimer = DOODLE_POLITE_DURATION_S;
  sim.propWildMeter = 0;
  sim.scoldTargetX = centerX;
  sim.fightElapsed = 0;
  sim.isAllWild = false;
  sim.fightCooldown = 22;
  sim.projectiles = [];

  for (const e of sim.entities) {
    if (e.state === 'fight' || e.state === 'gun_shoot' || wasAllWild) {
      if (e.state === 'drag') continue;
      e.partnerId = null;
      e.state = 'scolded';
      e.mood = 'scolded';
      e.bubble = 'sweat';
      e.stateTimer = sim.scoldTimer;
      e.vx = 0;
      e.vy = 0;
      e.angleDeg = 0;
      e.liftY = 0;
      e.facing = e.x < centerX ? -1 : 1;
    }
  }
  return wasAllWild;
}

export function tapDoodle(sim: DoodleSimState, id: DoodleId, rand: () => number = Math.random): DoodleMood {
  const entity = sim.entities.find((item) => item.id === id);
  if (!entity) return 'happy';
  if (entity.state === 'play_dead') {
    entity.state = 'happy';
    entity.mood = 'happy';
    entity.bubble = 'laugh';
    entity.angleDeg = 0;
    entity.vy = -140;
    entity.stateTimer = 1.6;
    return 'happy';
  }
  if (entity.state === 'fight' || entity.state === 'gun_shoot') {
    entity.swearText = pickSwear(rand);
    entity.bubble = 'swear';
    entity.vy = -110;
    return 'wild';
  }
  entity.state = 'happy';
  entity.mood = 'happy';
  entity.bubble = rand() < 0.5 ? 'heart' : 'sparkle';
  entity.vy = -135;
  entity.stateTimer = 1.4;
  return 'happy';
}

function updatePropLifecycle(
  sim: DoodleSimState,
  kind: 'trampoline' | 'ramp',
  dt: number,
  rand: () => number,
): boolean {
  const prop = kind === 'trampoline' ? sim.trampoline : sim.ramp;
  if (prop.puffTimer > 0) prop.puffTimer = Math.max(0, prop.puffTimer - dt);
  if (prop.bounce > 0) prop.bounce = Math.max(0, prop.bounce - dt * 3.6);
  prop.timer -= dt;
  if (prop.timer <= 0) {
    if (prop.active) {
      // Disappear in a smoke dust puff!
      prop.active = false;
      prop.puffTimer = 0.75;
      prop.timer = 11 + rand() * 11;
      return false;
    }
    spawnProp(sim, kind, rand);
    return true;
  }
  return false;
}

/** Advances the footer doodle simulation by `rawDtSeconds`. Pure & deterministic given `rand()`. */
export function stepDoodleSim(
  sim: DoodleSimState,
  rawDtSeconds: number,
  rand: () => number = Math.random,
): DoodleSimEvents {
  const dt = clamp(rawDtSeconds, 0, DOODLE_MAX_DT_S);
  const events: DoodleSimEvents = {
    flikyScoldX: null,
    flikyScoldDramatic: false,
    isFighting: false,
    isPoliteQuiet: sim.politeTimer > 0,
    fightCenterX: null,
    wholesomeTriggered: false,
    footstepIds: [],
    trampolineHit: false,
    rampLaunch: false,
    propSpawned: false,
    gunFired: false,
    pretendDeathHit: false,
  };
  if (dt <= 0) return events;

  if (sim.fightCooldown > 0) sim.fightCooldown = Math.max(0, sim.fightCooldown - dt);
  if (sim.gunCooldown > 0) sim.gunCooldown = Math.max(0, sim.gunCooldown - dt);
  if (sim.allWildCooldown > 0) sim.allWildCooldown = Math.max(0, sim.allWildCooldown - dt);
  if (sim.politeTimer > 0) sim.politeTimer = Math.max(0, sim.politeTimer - dt);
  if (sim.propWildMeter > 0) sim.propWildMeter = Math.max(0, sim.propWildMeter - dt * 0.28);
  if (sim.scoldTimer > 0) {
    sim.scoldTimer = Math.max(0, sim.scoldTimer - dt);
    if (sim.scoldTimer === 0) sim.scoldTargetX = null;
  }

  // Random magical spawn/despawn lifecycle for Trampoline & Mini Skate Ramp!
  if (updatePropLifecycle(sim, 'trampoline', dt, rand)) events.propSpawned = true;
  if (updatePropLifecycle(sim, 'ramp', dt, rand)) events.propSpawned = true;

  const trampX = getTrampolineX(sim);
  const rampX = getRampX(sim);
  const isPropBusy = sim.entities.some((item) => item.state === 'trampoline' || item.state === 'ramp');

  // Update foam dart projectiles & detect playful hits.
  for (let i = sim.projectiles.length - 1; i >= 0; i -= 1) {
    const p = sim.projectiles[i]!;
    p.x += p.vx * dt;
    p.age += dt;
    let hit = false;
    for (const target of sim.entities) {
      if (target.id === p.fromId || target.state === 'drag' || target.state === 'play_dead') continue;
      if (Math.abs(target.x - p.x) < 22 && Math.abs(target.liftY) < 48) {
        releasePartner(sim, target, 'sit');
        target.state = 'play_dead';
        target.mood = 'dead';
        target.bubble = 'stars';
        target.stateTimer = 2.6;
        target.vx = p.vx > 0 ? 32 : -32;
        target.vy = -125;
        target.angleDeg = p.vx > 0 ? 88 : -88;
        events.pretendDeathHit = true;
        hit = true;
        break;
      }
    }
    if (hit || p.age > 2.2 || p.x < -30 || p.x > sim.width + 30) {
      sim.projectiles.splice(i, 1);
    }
  }

  // Update each entity's local state timer, physics, props, and footsteps.
  for (const e of sim.entities) {
    const speedFactor =
      e.state === 'fight' || e.state === 'gun_shoot'
        ? 11.5
        : e.state === 'walk'
          ? 7.2
          : e.state === 'play'
            ? 5.4
            : 2.3;
    e.bobPhase += dt * speedFactor;

    if (e.propCooldown > 0) e.propCooldown = Math.max(0, e.propCooldown - dt);
    if (e.actionCooldown > 0) e.actionCooldown = Math.max(0, e.actionCooldown - dt);
    if (e.dropReactionTimer > 0) e.dropReactionTimer = Math.max(0, e.dropReactionTimer - dt);

    if (e.state === 'drag') continue;

    // Gravity arc when airborne (ramp uses floatier gravity so they soar MUCH higher & farther!).
    if (e.liftY < 0 || e.vy < 0) {
      const grav = e.state === 'ramp' ? GRAVITY_RAMP : GRAVITY_GROUND;
      e.vy += grav * dt;
      e.liftY += e.vy * dt;
      if (e.liftY >= 0) {
        e.liftY = 0;
        if (
          e.state === 'trampoline' &&
          sim.trampoline.active &&
          Math.abs(e.x - trampX) < 34 &&
          e.vy > 120 &&
          sim.politeTimer <= 0 &&
          rand() < 0.45
        ) {
          e.vy = -225;
          sim.trampoline.bounce = 1;
          events.trampolineHit = true;
        } else {
          e.vy = 0;
          if (e.state === 'trampoline' || e.state === 'ramp') {
            e.angleDeg = 0;
            e.state = 'walk';
            e.mood = 'happy';
            e.bubble = sim.politeTimer > 0 ? null : 'sparkle';
            e.stateTimer = 2.4;
            e.vx = (e.facing || 1) * WALK_SPEED[e.id] * 0.82;
          }
        }
      }
    }

    e.stateTimer -= dt;

    if (e.state === 'walk') {
      e.x += e.vx * dt;
      const stride = Math.floor(e.bobPhase / Math.PI);
      if (stride !== e.lastStrideStep) {
        e.lastStrideStep = stride;
        events.footstepIds.push(e.id);
      }
      if (e.x <= sim.margin) {
        e.x = sim.margin;
        e.facing = 1;
        e.vx = Math.abs(e.vx || WALK_SPEED[e.id] * 0.8);
      } else if (e.x >= sim.width - sim.margin) {
        e.x = sim.width - sim.margin;
        e.facing = -1;
        e.vx = -Math.abs(e.vx || WALK_SPEED[e.id] * 0.8);
      }

      // If in polite turn-taking mode, wait politely if another doodle is already airborne on a prop!
      const canUseProp = e.propCooldown <= 0 && (sim.politeTimer <= 0 || !isPropBusy);

      if (canUseProp && sim.trampoline.active && Math.abs(e.x - trampX) < 22) {
        launchOnTrampoline(sim, e);
        events.trampolineHit = true;
        if (sim.politeTimer <= 0) sim.propWildMeter += 1.05;
        continue;
      }
      if (sim.ramp.active && Math.abs(e.x - rampX) < 25) {
        // Right side of the ramp is a solid vertical wood wall: bonk leftward walkers back.
        if ((e.vx < 0 || e.facing === -1) && e.x >= rampX - 4) {
          e.x = clamp(rampX + 25, sim.margin, sim.width - sim.margin);
          e.facing = 1;
          e.vx = WALK_SPEED[e.id] * 0.9;
          e.vy = -80;
          e.liftY = -2;
          e.angleDeg = 0;
          e.bubble = sim.politeTimer > 0 ? null : 'sweat';
          e.propCooldown = Math.max(e.propCooldown, 0.8);
          continue;
        }
        // Only the left curved slope launches (left → right).
        if (canUseProp && e.vx > 0 && e.x >= rampX - 18 && e.x <= rampX + 8) {
          launchOnRamp(sim, e);
          events.rampLaunch = true;
          if (sim.politeTimer <= 0) sim.propWildMeter += 1.15;
          continue;
        }
      }
    } else if (e.state === 'trampoline' || e.state === 'ramp') {
      e.x = clamp(e.x + e.vx * dt, sim.margin, sim.width - sim.margin);
      if (e.state === 'trampoline') {
        e.angleDeg = Math.sin(e.bobPhase * 1.4) * 14;
      } else {
        // Gentle mid-air flip tilt curving smoothly with vertical velocity
        e.angleDeg = clamp((e.vy / 280) * (e.facing === 1 ? 26 : -26), -28, 28);
      }
    } else if (e.state === 'play_dead') {
      e.x = clamp(e.x + e.vx * dt, sim.margin, sim.width - sim.margin);
      e.vx *= Math.pow(0.08, dt);
      if (e.stateTimer <= 0) {
        e.state = 'happy';
        e.mood = 'happy';
        e.bubble = 'heart';
        e.angleDeg = 0;
        e.vy = -110;
        e.vx = 0;
        e.stateTimer = 1.6;
      }
    } else if (e.state === 'fight') {
      const partner = e.partnerId ? sim.entities.find((p) => p.id === e.partnerId) : null;
      if (partner) {
        const dir: -1 | 1 = partner.x >= e.x ? 1 : -1;
        e.facing = dir;
        const dist = Math.abs(partner.x - e.x);
        if (dist > 44) {
          e.x += dir * 74 * dt;
        } else {
          e.x += Math.sin(e.bobPhase * 2.4) * 34 * dt;
        }
      } else {
        e.x += Math.sin(e.bobPhase * 2.0) * 52 * dt;
      }
      e.liftY = Math.min(e.liftY, -Math.abs(Math.sin(e.bobPhase * 1.5)) * 10);
      e.x = clamp(e.x, sim.margin, sim.width - sim.margin);
      if (e.actionCooldown <= 0) {
        e.bubble = rand() < 0.78 ? 'swear' : 'anger';
        e.swearText = pickSwear(rand);
        e.actionCooldown = 0.75 + rand() * 0.55;
      }
    } else if (e.state === 'gun_shoot') {
      e.x = clamp(e.x + e.vx * dt, sim.margin, sim.width - sim.margin);
      e.vx *= Math.pow(0.15, dt);
      if (e.actionCooldown <= 0 && sim.isAllWild) {
        const others = sim.entities.filter((o) => o.id !== e.id && o.state !== 'drag');
        if (others.length > 0) {
          const tgt = others[Math.floor(rand() * others.length) % others.length]!;
          fireToyGun(sim, e, tgt, rand);
          events.gunFired = true;
        }
        e.actionCooldown = 1.0 + rand() * 0.5;
      }
    } else if (e.state === 'play' || e.state === 'happy') {
      if (e.liftY === 0) e.liftY = -Math.abs(Math.sin(e.bobPhase)) * 4.2;
    }

    if (e.stateTimer <= 0 && e.state !== 'fight' && e.state !== 'play_dead' && !sim.isAllWild) {
      if (e.state === 'play') releasePartner(sim, e, 'walk');
      const roll = rand();
      let next: DoodleState;
      if (e.state === 'scolded') {
        next = roll < 0.62 ? 'walk' : 'sit';
      } else if (sim.politeTimer > 0) {
        // Quiet, well-behaved turn taking!
        next = roll < 0.55 ? 'sit' : 'walk';
      } else if (roll < 0.5) {
        next = 'walk';
      } else if (roll < 0.66) {
        next = 'sit';
      } else if (roll < 0.86) {
        next = 'work';
      } else {
        next = 'sleep';
      }
      e.state = next;
      e.mood = moodForState(next);
      e.bubble = sim.politeTimer > 0 ? null : bubbleForState(next, e.id, rand);
      e.angleDeg = 0;
      if (next === 'walk') {
        const dir: -1 | 1 = rand() < 0.5 ? -1 : 1;
        e.facing = dir;
        e.vx = dir * WALK_SPEED[e.id] * (sim.politeTimer > 0 ? 0.7 : 0.82 + rand() * 0.45);
        e.stateTimer = 3.0 + rand() * 3.8;
      } else if (next === 'sleep') {
        e.vx = 0;
        e.stateTimer = 3.4 + rand() * 3.0;
      } else if (next === 'work') {
        e.vx = 0;
        e.stateTimer = 2.4 + rand() * 2.2;
      } else {
        e.vx = 0;
        e.stateTimer = 2.0 + rand() * 2.2;
      }
    }
  }

  // When doodles get overly wild playing on the trampoline/ramp -> trigger all-wild chaos -> Fliky GRRs!
  if (sim.politeTimer <= 0 && !sim.isAllWild && sim.propWildMeter >= 3.2) {
    triggerAllWild(sim, rand);
    events.isFighting = true;
    events.fightCenterX = sim.width / 2;
  }

  // Pair fights, toy gun duels & spontaneous all-wild chaos (suppressed while politeTimer > 0!).
  let fightSumX = 0;
  let fightCount = 0;
  for (const e of sim.entities) {
    if (e.state === 'fight' || (sim.isAllWild && e.state === 'gun_shoot')) {
      fightSumX += e.x;
      fightCount += 1;
    }
  }

  if (fightCount > 0) {
    const centerX = fightSumX / fightCount;
    events.isFighting = true;
    events.fightCenterX = centerX;
    sim.fightElapsed += dt;
    const scoldLimit = sim.isAllWild ? DOODLE_ALL_WILD_TRIGGER_SCOLD_S : DOODLE_FIGHT_TRIGGER_SCOLD_S;
    if (sim.fightElapsed >= scoldLimit) {
      events.flikyScoldDramatic = triggerFlikyScold(sim, centerX);
      events.flikyScoldX = centerX;
      events.isFighting = false;
      events.isPoliteQuiet = true;
      events.fightCenterX = null;
    }
  } else {
    sim.fightElapsed = 0;
    if (sim.scoldTimer <= 0 && sim.politeTimer <= 0) {
      if (sim.allWildCooldown <= 0 && rand() < 0.004) {
        triggerAllWild(sim, rand);
        events.isFighting = true;
        events.fightCenterX = sim.width / 2;
        events.gunFired = true;
      } else if (sim.gunCooldown <= 0 && rand() < 0.015) {
        const candidates = sim.entities.filter(
          (e) => e.state === 'walk' || e.state === 'sit' || e.state === 'work',
        );
        if (candidates.length >= 2) {
          const shooter = candidates[Math.floor(rand() * candidates.length) % candidates.length]!;
          const targets = candidates.filter((c) => c.id !== shooter.id);
          const target = targets[Math.floor(rand() * targets.length) % targets.length]!;
          if (Math.abs(shooter.x - target.x) > 55) {
            fireToyGun(sim, shooter, target, rand);
            sim.gunCooldown = 12 + rand() * 8;
            events.gunFired = true;
          }
        }
      } else {
        outer: for (let i = 0; i < sim.entities.length; i += 1) {
          const a = sim.entities[i]!;
          if (a.state !== 'walk' && a.state !== 'sit') continue;
          if (a.partnerId) continue;
          for (let j = i + 1; j < sim.entities.length; j += 1) {
            const b = sim.entities[j]!;
            if (b.state !== 'walk' && b.state !== 'sit') continue;
            if (b.partnerId) continue;
            const dist = Math.abs(a.x - b.x);
            if (dist < 66 && dist > 10) {
              if (sim.fightCooldown <= 0 && rand() < 0.055) {
                a.state = 'fight';
                b.state = 'fight';
                a.mood = 'wild';
                b.mood = 'wild';
                a.bubble = 'swear';
                b.bubble = 'anger';
                a.swearText = pickSwear(rand);
                b.swearText = pickSwear(rand);
                a.partnerId = b.id;
                b.partnerId = a.id;
                a.stateTimer = DOODLE_FIGHT_TRIGGER_SCOLD_S + 1;
                b.stateTimer = DOODLE_FIGHT_TRIGGER_SCOLD_S + 1;
                a.actionCooldown = 0.7;
                b.actionCooldown = 0.9;
                a.vx = 0;
                b.vx = 0;
                a.facing = a.x <= b.x ? 1 : -1;
                b.facing = b.x < a.x ? 1 : -1;
                sim.fightElapsed = 0;
                events.isFighting = true;
                events.fightCenterX = (a.x + b.x) / 2;
                break outer;
              }
              if (rand() < 0.025) {
                a.state = 'play';
                b.state = 'play';
                a.mood = 'happy';
                b.mood = 'happy';
                a.bubble = 'heart';
                b.bubble = 'heart';
                a.partnerId = b.id;
                b.partnerId = a.id;
                a.stateTimer = 2.6 + rand() * 1.4;
                b.stateTimer = a.stateTimer;
                a.vx = 0;
                b.vx = 0;
                a.facing = a.x <= b.x ? 1 : -1;
                b.facing = b.x < a.x ? 1 : -1;
                events.wholesomeTriggered = true;
                break outer;
              }
            }
          }
        }
      }
    }
  }

  // Gentle soft separation so calm doodles never pile on top of each other.
  const sorted = [...sim.entities].sort((a, b) => a.x - b.x);
  for (let i = 0; i < sorted.length - 1; i += 1) {
    const left = sorted[i]!;
    const right = sorted[i + 1]!;
    if (left.state === 'drag' || right.state === 'drag') continue;
    const minGap = left.state === 'fight' && right.partnerId === left.id ? 38 : DOODLE_MIN_GAP;
    const overlap = minGap - (right.x - left.x);
    if (overlap > 0) {
      const push = Math.min(overlap * 0.5, 42 * dt);
      left.x = clamp(left.x - push, sim.margin, sim.width - sim.margin);
      right.x = clamp(right.x + push, sim.margin, sim.width - sim.margin);
    }
  }

  return events;
}
