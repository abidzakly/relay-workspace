import { lazy, Suspense, useEffect, useState } from 'react';
import { DEFAULT_ENV } from '@/workspace/envFor';
import type { ObjectId } from '@/workspace/registry';
import { useWorkspaceSignals } from '@/workspace/useWorkspaceSignals';
import { useNarrow } from '@/workspace/useMedia';
import { easeSpring } from '@/workspace/layout';
import type { FlightStyle } from '@/workspace/world/cameraMachine';
import {
  lineAt,
  OVERTURE_LINES,
  OvertureControls,
  OvertureLines,
  useOvertureClock,
} from './TitleCard';

const WorkspaceCanvas = lazy(() =>
  import('@/workspace/WorkspaceCanvas').then((m) => ({ default: m.WorkspaceCanvas })),
);

/** Where the camera is on each line: the wide shot settling in, the MR monitor, then the release train. */
const STOPS: readonly (ObjectId | null)[] = [null, 'monitor', 'train'];

const noop = () => undefined;

/** The overture's flights: about two seconds a move (the workspace's own is 0.75) with a spring settle. */
const FLIGHT: FlightStyle = { scale: 2.7, ease: easeSpring };
/** Seconds per line: the flight (about 2 s) and then a moment to read. */
const LINE_SECONDS_B = 3.8;
/** How long the overture waits for the world before it starts anyway. */
const WAIT_MS = 5000;

/**
 * Overture B: a camera flight through the Living Workspace, in the tour's own full-screen overlay, so it works for
 * Classic users too. The flight is the workspace's own (`cameraMachine` through `WorkspaceCanvas`'s `focus`); the
 * first line is the world's one-time first look (`arrive`).
 */
export function WorkspaceOverture({ onDone }: { onDone: () => void }) {
  const data = useWorkspaceSignals();
  const narrow = useNarrow();
  const env = DEFAULT_ENV;
  const [ready, setReady] = useState(false);
  // The world may take a while to load on a cold start: the piece begins when it is in, or after a short wait.
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setWaited(true), WAIT_MS);
    return () => clearTimeout(id);
  }, []);
  const seconds = useOvertureClock(ready || waited);
  const at = lineAt(seconds, LINE_SECONDS_B);
  const done = at >= OVERTURE_LINES;
  useEffect(() => {
    if (done) onDone();
  }, [done, onDone]);
  const line = Math.min(at, OVERTURE_LINES - 1);
  // The clock starts at mount, but the world may take a moment: hold the first stop until it has loaded.
  const focus = ready ? (STOPS[line] ?? null) : null;
  return (
    <div className="fixed inset-0 z-[90] bg-background" role="dialog" aria-modal="true">
      <div
        className="absolute inset-0 transition-opacity duration-700"
        style={{ opacity: ready ? 1 : 0 }}
      >
        <Suspense fallback={null}>
          <WorkspaceCanvas
            data={data}
            env={env}
            hour={new Date().getHours()}
            focus={focus}
            instant={false}
            highlighted={null}
            tipFor={null}
            nudge={null}
            via={null}
            paused={false}
            reducedMotion={false}
            narrow={narrow}
            arrive
            flight={FLIGHT}
            onHover={noop}
            onProject={noop}
            onPick={noop}
            onArrive={noop}
            onWorldReady={() => setReady(true)}
          />
        </Suspense>
      </div>
      <OvertureLines plate at={line} />
      <OvertureControls onDone={onDone} last={at >= OVERTURE_LINES - 1} />
    </div>
  );
}
