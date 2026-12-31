import { describe, expect, it } from 'vitest';
import {
  DOODLE_ALL_WILD_TRIGGER_SCOLD_S,
  DOODLE_FIGHT_TRIGGER_SCOLD_S,
  DOODLE_POLITE_DURATION_S,
  RAMP_LAUNCH_VX,
  RAMP_LAUNCH_VY,
  SWEAR_CLOUDS,
  createDoodleSim,
  endDoodleDrag,
  fireToyGun,
  getRampX,
  getTrampolineX,
  launchOnRamp,
  moveDoodleDrag,
  resizeDoodleSim,
  spawnProp,
  startDoodleDrag,
  stepDoodleSim,
  tapDoodle,
  triggerAllWild,
  triggerFlikyScold,
} from '@/lib/footer-doodles';

describe('footer-doodles simulation', () => {
  it('initializes all 4 doodles evenly on desktop and mobile', () => {
    const desk = createDoodleSim(1200);
    expect(desk.entities.length).toBe(4);
    expect(desk.entities.map((e) => e.id)).toEqual(['pencil', 'eraser', 'trophy', 'ruler']);

    const mobile = createDoodleSim(380, { compact: true });
    expect(mobile.entities.length).toBe(4);
    for (const e of mobile.entities) {
      expect(e.x).toBeGreaterThanOrEqual(mobile.margin);
      expect(e.x).toBeLessThanOrEqual(mobile.width - mobile.margin);
    }
  });

  it('clamps doodles on resize and caps huge dt frames', () => {
    const sim = createDoodleSim(1000);
    resizeDoodleSim(sim, 420);
    expect(sim.width).toBe(420);
    for (const e of sim.entities) {
      expect(e.x).toBeGreaterThanOrEqual(sim.margin);
      expect(e.x).toBeLessThanOrEqual(420 - sim.margin);
    }

    const before = sim.entities[1]!.x;
    stepDoodleSim(sim, 10, () => 0.5);
    expect(Math.abs(sim.entities[1]!.x - before)).toBeLessThan(12);
  });

  it('triggers Fliky scold after a fight persists', () => {
    const sim = createDoodleSim(900);
    const a = sim.entities[0]!;
    const b = sim.entities[1]!;
    a.state = 'fight';
    b.state = 'fight';
    a.partnerId = b.id;
    b.partnerId = a.id;

    let scoldX: number | null = null;
    for (let i = 0; i < Math.ceil(DOODLE_FIGHT_TRIGGER_SCOLD_S / 0.04) + 5; i += 1) {
      const ev = stepDoodleSim(sim, 0.04, () => 0.5);
      if (ev.flikyScoldX !== null) {
        scoldX = ev.flikyScoldX;
        break;
      }
    }
    expect(scoldX).not.toBeNull();
    expect(a.state).toBe('scolded');
    expect(b.state).toBe('scolded');
  });

  it('fires playful toy gun foam dart that makes target play dead with dizzy stars', () => {
    const sim = createDoodleSim(900);
    const shooter = sim.entities[0]!;
    const target = sim.entities[1]!;
    shooter.x = 200;
    target.x = 290;
    fireToyGun(sim, shooter, target, () => 0.1);
    expect(shooter.state).toBe('gun_shoot');
    expect(SWEAR_CLOUDS).toContain(shooter.swearText);
    expect(sim.projectiles.length).toBe(1);

    let hit = false;
    for (let i = 0; i < 40; i += 1) {
      const ev = stepDoodleSim(sim, 0.03, () => 0.5);
      if (ev.pretendDeathHit) {
        hit = true;
        break;
      }
    }
    expect(hit).toBe(true);
    expect(target.state).toBe('play_dead');
    expect(target.bubble).toBe('stars');
  });

  it('magically spawns props with smoke puffs and launches higher & farther on ramp', () => {
    const sim = createDoodleSim(1000);
    expect(sim.trampoline.active).toBe(false);
    expect(sim.ramp.active).toBe(false);

    spawnProp(sim, 'trampoline', () => 0.4);
    expect(sim.trampoline.active).toBe(true);
    expect(sim.trampoline.puffTimer).toBeGreaterThan(0);

    const walker = sim.entities[0]!;
    walker.state = 'walk';
    walker.propCooldown = 0;
    walker.x = getTrampolineX(sim) - 2;
    walker.vx = 40;
    const ev1 = stepDoodleSim(sim, 0.03, () => 0.5);
    expect(ev1.trampolineHit).toBe(true);
    expect(walker.state).toBe('trampoline');

    spawnProp(sim, 'ramp', () => 0.6);
    expect(sim.ramp.active).toBe(true);
    expect(sim.ramp.puffTimer).toBeGreaterThan(0);

    const walker2 = sim.entities[2]!;
    walker2.state = 'walk';
    walker2.propCooldown = 0;
    walker2.x = getRampX(sim) - 2;
    walker2.facing = 1;
    walker2.vx = 40;
    const ev2 = stepDoodleSim(sim, 0.03, () => 0.5);
    expect(ev2.rampLaunch).toBe(true);
    expect(walker2.state).toBe('ramp');
    expect(walker2.vx).toBe(RAMP_LAUNCH_VX);

    // Approaching from the right hits the vertical wood wall and bonks back rightward.
    const wallHit = sim.entities[1]!;
    wallHit.state = 'walk';
    wallHit.propCooldown = 0;
    wallHit.x = getRampX(sim) + 18;
    wallHit.facing = -1;
    wallHit.vx = -40;
    const ev3 = stepDoodleSim(sim, 0.03, () => 0.5);
    expect(ev3.rampLaunch).toBe(false);
    expect(wallHit.state).not.toBe('ramp');
    expect(wallHit.facing).toBe(1);
    expect(wallHit.vx).toBeGreaterThan(0);

    // Direct launchOnRamp always launches up and rightward off the slope.
    const jumper = sim.entities[3]!;
    jumper.facing = -1;
    launchOnRamp(sim, jumper);
    expect(jumper.facing).toBe(1);
    expect(jumper.vy).toBe(RAMP_LAUNCH_VY);
    expect(jumper.vx).toBe(RAMP_LAUNCH_VX);
  });

  it('activates polite quiet turn-taking after Fliky scolds', () => {
    const sim = createDoodleSim(1000);
    spawnProp(sim, 'trampoline', () => 0.5);
    triggerFlikyScold(sim, 500);
    expect(sim.politeTimer).toBe(DOODLE_POLITE_DURATION_S);

    // Put one doodle actively bouncing on the trampoline.
    const a = sim.entities[0]!;
    const b = sim.entities[1]!;
    a.state = 'trampoline';
    a.liftY = -40;
    b.state = 'walk';
    b.propCooldown = 0;
    b.x = getTrampolineX(sim) - 2;
    b.vx = 40;

    // During polite mode, second doodle should wait politely instead of crowding the prop.
    const ev = stepDoodleSim(sim, 0.03, () => 0.5);
    expect(ev.isPoliteQuiet).toBe(true);
    expect(ev.trampolineHit).toBe(false);
    expect(b.state).not.toBe('trampoline');
  });

  it('all-wild chaos triggers dramatic Fliky scold across everyone', () => {
    const sim = createDoodleSim(960);
    triggerAllWild(sim, () => 0.2);
    expect(sim.isAllWild).toBe(true);

    let dramatic = false;
    for (let i = 0; i < Math.ceil(DOODLE_ALL_WILD_TRIGGER_SCOLD_S / 0.04) + 10; i += 1) {
      const ev = stepDoodleSim(sim, 0.04, () => 0.5);
      if (ev.flikyScoldX !== null) {
        dramatic = ev.flikyScoldDramatic;
        break;
      }
    }
    expect(dramatic).toBe(true);
    expect(sim.isAllWild).toBe(false);
    expect(sim.entities.every((e) => e.state === 'scolded')).toBe(true);
  });

  it('breaks up fights on drag, clamps edges, and responds to taps', () => {
    const sim = createDoodleSim(800);
    const a = sim.entities[0]!;
    const b = sim.entities[1]!;
    a.state = 'fight';
    b.state = 'fight';
    a.partnerId = b.id;
    b.partnerId = a.id;

    startDoodleDrag(sim, a.id);
    expect(a.state).toBe('drag');
    expect(b.state).toBe('scolded');

    moveDoodleDrag(sim, a.id, 9999);
    expect(a.x).toBe(800 - sim.margin);
    endDoodleDrag(sim, a.id);
    expect(a.state).toBe('sit');

    const mood = tapDoodle(sim, a.id, () => 0.1);
    expect(mood).toBe('happy');
    expect(a.state).toBe('happy');

    const wasDramatic = triggerFlikyScold(sim, 400);
    expect(wasDramatic).toBe(false);
  });
});
