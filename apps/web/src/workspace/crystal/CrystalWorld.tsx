import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useTranslation } from 'react-i18next';
import { Vector3, type Group } from 'three';
import { navLabel } from '@/i18n/labels';
import { OBJECTS, type ObjectId, type PickId } from '../registry';
import type { QualityTier } from '../environment/quality';
import type { EnvId } from '../envFor';
import { Interactive, type PickHandlers } from '../scene/Interactive';
import type { SceneData, Tone } from '../signals';
import { useWorldEvents } from '../world/useWorldEvents';
import type { WorldEventKind } from '../worldEvents';
import { Label, Motes, OrbitRing, PixelSprite } from './ambient';
import { InkBackdrop } from './ink/InkBackdrop';
import { OBJECT_ROCKS, useCrystalAssets, type CrystalAssets, type RockName } from './assets';
import { Crystal, seedOf, type BreakState } from './Crystal';
import { driftAt, driftPath, liveOffsets } from './drift';
import { CRYSTAL_CENTRE, CRYSTAL_LAYOUT as LAYOUT, HERO_ANCHOR, HERO_SCALE } from './layout';
import { placeOf, STAGE, useStageStore, wrap } from './stage';

export interface CrystalWorldProps {
  data: SceneData;
  env: EnvId;
  handlers: PickHandlers;
  quality: QualityTier;
  dark: boolean;
  animate: boolean;
  reducedMotion: boolean;
  /** Off-duty (sick, leave): everything slows down. */
  stowed: boolean;
  /** The object the camera is on (its page is opening or open). */
  focus: ObjectId | null;
  /** A big win is playing: every crystal bursts, then mends. */
  celebrating: boolean;
  /** Narrow screens: no labels, no pixel sprite. */
  narrow: boolean;
}

/** How long a pick may wait for its page before it counts as cancelled. */
const PICK_GRACE_MS = 900;

/** Which crystal a live event ripples: review traffic lives in the MR Inbox, a started review in Code Review. */
const EVENT_TARGET: Record<WorldEventKind, PickId[]> = {
  'review.requested': ['monitor'],
  'review.cleared': ['monitor'],
  'review.started': ['review'],
  'mr.comment': ['monitor'],
  'mr.approval': ['monitor', 'review'],
  'mr.merged': ['monitor', 'train'],
};

/** Hit box of one crystal at scale 1 (the stage scales it with the crystal). */
const HIT: [number, number, number] = [1.15, 1.25, 1.15];

/**
 * Remembers which crystal was opened, so it breaks while its page opens and comes back together when the visitor
 * returns to the world. Only the centre opens: a click on a crystal at the side turns the stage to it instead.
 */
function useBreaks(handlers: PickHandlers, focus: ObjectId | null, celebrating: boolean) {
  const [pressed, setPressed] = useState<PickId | null>(null);
  const [opened, setOpened] = useState<{ id: PickId; at: number } | null>(null);

  // Back in the world: the opened crystal reforms.
  useEffect(() => {
    if (!opened || focus !== null) return;
    const wait = Math.max(0, PICK_GRACE_MS - (performance.now() - opened.at));
    const timer = setTimeout(() => setOpened(null), wait);
    return () => clearTimeout(timer);
  }, [focus, opened]);

  const wrapped: PickHandlers = useMemo(
    () => ({
      ...handlers,
      onPress: (id) => setPressed(id),
      onPick: (id) => {
        setPressed(null);
        const stage = useStageStore.getState();
        if (stage.centre() !== id) {
          // A side crystal: bring it to the centre. Nothing opens yet.
          stage.setCentre(id, { chosen: true });
          return;
        }
        setOpened({ id, at: performance.now() });
        // The centre is already named on stage, so a tap opens it at once (no touch arming).
        handlers.onPick(id, false);
      },
    }),
    [handlers],
  );

  const stateOf = (id: PickId): BreakState =>
    celebrating || opened?.id === id || focus === id
      ? 'broken'
      : pressed === id
        ? 'pressed'
        : 'whole';
  return { handlers: wrapped, stateOf };
}

/** A counter per crystal, bumped by the live events that concern it. */
function usePulses(data: SceneData, env: EnvId, animate: boolean) {
  const [pulses, setPulses] = useState<Partial<Record<PickId, number>>>({});
  const onEvent = useCallback((kind: WorldEventKind) => {
    setPulses((p) => {
      const next = { ...p };
      for (const id of EVENT_TARGET[kind]) next[id] = (next[id] ?? 0) + 1;
      return next;
    });
  }, []);
  useWorldEvents({ env, animate, reviewKeys: data.reviews.keys, onEvent });
  return pulses;
}

type Motion = MutableRefObject<{ p: number; v: number }>;

/** The stage's turn, on a spring: `p` is where it stands now (in items), chasing the store's turn and drag. */
function useStageMotion(reducedMotion: boolean): Motion {
  const invalidate = useThree((s) => s.invalidate);
  const motion = useRef({ p: useStageStore.getState().turn, v: 0 });
  useEffect(() => useStageStore.subscribe(() => invalidate()), [invalidate]);
  useFrame((_, dt) => {
    const { turn, drag } = useStageStore.getState();
    const goal = turn + drag;
    const m = motion.current;
    if (reducedMotion) {
      m.p = goal;
      m.v = 0;
      return;
    }
    // Critically damped: no overshoot, about half a second a step.
    const w = 9;
    const h = Math.min(dt, 0.05);
    m.v += (w * w * (goal - m.p) - 2 * w * m.v) * h;
    m.p += m.v * h;
    if (Math.abs(goal - m.p) > 1e-4 || Math.abs(m.v) > 1e-4) invalidate();
  });
  return motion;
}

const tipAt = new Vector3();
const drift = new Vector3();

interface SlotCrystal {
  emblem: string;
  quality: QualityTier;
  dark: boolean;
  animate: boolean;
  tone: Tone;
  still: boolean;
  state: BreakState;
  pulse: number;
}

/** One crystal on the stage: placed, scaled and drifted each frame from its offset to the centre. */
function StageSlot({
  id,
  index,
  motion,
  rock,
  assets,
  handlers,
  crystal,
  label,
  speed,
}: {
  id: PickId;
  index: number;
  motion: Motion;
  rock: RockName;
  assets: CrystalAssets;
  handlers: PickHandlers;
  crystal: SlotCrystal;
  label: string | null;
  speed: number;
}) {
  const group = useRef<Group>(null);
  const seed = seedOf(id);
  const path = useMemo(() => driftPath(seed), [seed]);
  const clock = useRef(seed * 100);
  const anchor = id === 'bench' ? LAYOUT.bench.anchor : LAYOUT.anchors[id as ObjectId];
  const tip = id === 'bench' ? LAYOUT.bench.tip : LAYOUT.tipLift[id as ObjectId];
  useEffect(() => () => void liveOffsets.delete(id), [id]);

  useFrame((state, dt) => {
    const g = group.current;
    if (!g) return;
    if (crystal.animate) clock.current += Math.min(dt, 0.1) * speed;
    const d = wrap(index - motion.current.p);
    const place = placeOf(d, state.size.width / Math.max(1, state.size.height));
    // The hero barely drifts (it is the one being read); the ones waiting drift the most.
    driftAt(path, clock.current, 0.08 + Math.min(1, Math.abs(d)) * 0.35, drift);
    g.position.set(place.pos[0] + drift.x, place.pos[1] + drift.y, place.pos[2] + drift.z);
    g.scale.setScalar(place.scale);
    // Where its tooltip points now, relative to the layout anchor the Projector uses.
    tipAt.set(0, (CRYSTAL_CENTRE + 0.55) * place.scale, 0).add(g.position);
    let live = liveOffsets.get(id);
    if (!live) liveOffsets.set(id, (live = new Vector3()));
    live.set(tipAt.x - anchor[0], tipAt.y - anchor[1] - tip, tipAt.z - anchor[2]);
  });

  return (
    <group ref={group}>
      <Interactive
        id={id}
        pivot={[0, 0, 0]}
        handlers={handlers}
        hit={HIT}
        position={[0, 0, 0]}
        rotation={[0, 0, 0]}
      >
        <Crystal
          assets={assets}
          rock={rock}
          scale={1}
          centre={CRYSTAL_CENTRE}
          seed={seed}
          {...crystal}
        />
      </Interactive>
      {label && <Label text={label} dark={crystal.dark} y={CRYSTAL_CENTRE - 0.68} />}
    </group>
  );
}

/**
 * The revolving stage. Every page is a crystal wearing its tab's icon, on one orbit; the one in the centre is big and
 * opens on click or Enter, its two neighbours stand at the sides, and the rest wait small at the back in the fog.
 * Turning the stage (a click on a side crystal, ←/→, a drag, a search) brings another to the centre. Opening breaks
 * the hero apart; it mends when you come back.
 */
export function CrystalWorld({
  data,
  env,
  handlers: given,
  quality,
  dark,
  animate,
  reducedMotion,
  stowed,
  focus,
  celebrating,
  narrow,
}: CrystalWorldProps) {
  const { t, i18n } = useTranslation();
  const assets = useCrystalAssets();
  const { handlers, stateOf } = useBreaks(given, focus, celebrating);
  const pulses = usePulses(data, env, animate);
  const motion = useStageMotion(reducedMotion);
  const speed = stowed ? 0.3 : 1;
  // Labels for the two on stage at the sides (the centre has its caption in the page).
  const turn = useStageStore((s) => Math.round(s.turn));

  // A page opened by other means (the dock, a link): bring its crystal to the centre as the camera pushes in.
  useEffect(() => {
    if (focus) useStageStore.getState().setCentre(focus, { chosen: true });
  }, [focus]);

  const day = t(`shell.workspace.env.${env}`);
  const living = t('shell.workspace.living').replace(/<\/?\d>/g, '');
  const date = useMemo(
    () =>
      new Intl.DateTimeFormat(i18n.language, {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
      }).format(new Date()),
    [i18n.language],
  );

  return (
    <>
      <hemisphereLight
        args={[dark ? '#8f86ff' : '#fffaf2', dark ? '#120f26' : '#d8d3ca', dark ? 0.35 : 0.7]}
      />
      <directionalLight
        position={[4, 9, 6]}
        intensity={dark ? 0.8 : 1.4}
        color={dark ? '#d6d0ff' : '#fff4e6'}
      />
      <directionalLight
        position={[-6, 3, -4]}
        intensity={0.5}
        color={dark ? '#9b8cff' : '#e4ecff'}
      />

      <OrbitRing
        text={`${living}   ✦   ${day}   ✦   ${date}`}
        radius={HERO_SCALE * 0.85}
        centre={[...HERO_ANCHOR]}
        dark={dark}
        animate={animate}
      />
      <InkBackdrop quality={quality} dark={dark} enabled={animate && !reducedMotion} />
      <Motes quality={quality} dark={dark} animate={animate} />
      {!narrow && <PixelSprite texture={assets.pixel} animate={animate} />}

      {STAGE.map((id, index) => {
        const object = OBJECTS.find((o) => o.id === id);
        const side = Math.abs(wrap(index - turn)) === 1;
        const name = object ? navLabel(t, object.route, object.label) : t('nav.cockpit');
        return (
          <StageSlot
            key={id}
            id={id}
            index={index}
            motion={motion}
            rock={id === 'bench' ? 'shard-b' : OBJECT_ROCKS[index % OBJECT_ROCKS.length]!}
            assets={assets}
            handlers={handlers}
            speed={speed}
            label={!narrow && side ? name : null}
            crystal={{
              emblem: id,
              quality,
              dark,
              animate,
              tone: object ? data.signals[object.id].tone : 'idle',
              still: stowed,
              state: stateOf(id),
              pulse: pulses[id] ?? 0,
            }}
          />
        );
      })}
    </>
  );
}
