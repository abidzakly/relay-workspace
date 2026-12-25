import { buildWorldLayout, observatoryPoses, type ObjectSpot } from '../environment/placement';
import type { EnvLayout, Pose, V3 } from '../layout';
import { OBJECTS, type ObjectId } from '../registry';
import { CENTRE_SLOT, HERO_CENTRE } from './stage';

/**
 * The crystal world (Paper & Ink), the revolving stage: every page is a crystal on one orbit (`stage.ts` places them
 * each frame). Only the crystal in the centre ever opens, so every object's close-up, anchor and tooltip point are the
 * centre slot: opening a page is always the camera pushing in on the hero. Metres; +z faces the camera.
 */

/** A crystal's rock is 1 m tall at scale 1; it hangs with its centre this far above its base. */
export const CRYSTAL_CENTRE = 0.6;
/** The hero's scale on stage (see `stage.ts`). */
export const HERO_SCALE = 2.4;

const WORLD: Pose = { pos: [0, 2.3, 11.5], look: [0, 0.9, 0], fov: 38 };
const WORLD_NARROW: Pose = { pos: [0, 3, 17], look: [0, 0.9, 0], fov: 50 };

const HERO: ObjectSpot = {
  at: [CENTRE_SLOT[0], CENTRE_SLOT[2]],
  y: CENTRE_SLOT[1],
  rotY: 0,
  height: HERO_CENTRE,
  tip: HERO_SCALE * 0.55,
  focus: { dist: 6.2, up: 0.3, fov: 38 },
};

const spots = Object.fromEntries(OBJECTS.map((o) => [o.id, HERO])) as Record<ObjectId, ObjectSpot>;

const BASE = buildWorldLayout({
  world: WORLD,
  worldNarrow: WORLD_NARROW,
  // The stage turns, not the camera: a little look-around, a zoom, never behind the stage.
  orbit: { yaw: [-0.5, 0.5], elevation: [0.02, 0.6], zoom: [0.6, 1.4] },
  clip: [0.1, 200],
  ground: () => CENTRE_SLOT[1],
  spots,
});

/** The hero's centre, in world metres. */
export const HERO_ANCHOR: V3 = [CENTRE_SLOT[0], CENTRE_SLOT[1] + HERO_CENTRE, CENTRE_SLOT[2]];

export const CRYSTAL_LAYOUT: EnvLayout = {
  ...BASE,
  bench: {
    place: { pos: [...CENTRE_SLOT] as V3, rotY: 0 },
    anchor: HERO_ANCHOR,
    tip: HERO_SCALE * 0.55,
    hit: [1.2, 1.1, 1.2],
  },
  observatory: {
    ...observatoryPoses({ pivot: [0, 2.6, 7.5], ship: HERO_ANCHOR, world: WORLD, shipDist: 6.2 }),
    place: { pos: [...CENTRE_SLOT] as V3, rotY: 0 },
    anchor: HERO_ANCHOR,
    tip: HERO_SCALE * 0.55,
    hit: [3, 3, 3],
  },
};
