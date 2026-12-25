import { Component, lazy, Suspense, useMemo, type ReactNode } from 'react';
import { useLightweight } from '@/lib/lightweight';
import { detectWebgl } from '@/lib/webgl';
import { useQualityTier } from '@/workspace/environment/quality';
import { useReducedMotion } from '@/workspace/useMedia';
import { pickOverture } from './pick';
import { TitleCard } from './TitleCard';

const WorkspaceOverture = lazy(() =>
  import('./WorkspaceOverture').then((m) => ({ default: m.WorkspaceOverture })),
);

/** A 3D overture that fails (a blocklisted GPU, a chunk that does not load) falls back to the card. */
class Boundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch(error: unknown) {
    console.warn('The tour overture fell back to the title card:', error);
  }
  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/**
 * The tour's opening, first run only: a camera flight through the Living Workspace. Anything the machine cannot or
 * should not animate (no WebGL, reduced motion, Lightweight mode, a weak machine) gets the calm 2D card, and so does
 * a flight that fails to load.
 */
export function Overture({ onDone }: { onDone: () => void }) {
  const still = useReducedMotion() || useLightweight();
  const tier = useQualityTier();
  const kind = useMemo(() => pickOverture({ webgl: detectWebgl(), still, tier }), [still, tier]);
  const card = <TitleCard onDone={onDone} />;
  if (kind === 'card') return card;
  return (
    <Boundary fallback={card}>
      <Suspense fallback={null}>
        <WorkspaceOverture onDone={onDone} />
      </Suspense>
    </Boundary>
  );
}
