import { useEffect, useRef, useState } from 'react';
import type { IslandPhase } from './voiceState';
import { micLevel, playbackLevel } from './voiceLevel';

const ACTIVE: ReadonlySet<IslandPhase> = new Set(['listening', 'thinking', 'speaking']);

/** The level the glow shows for a phase at time `t` (ms): live audio, or a slow breath when there is none. */
function levelFor(phase: IslandPhase, t: number): number {
  const breath = 0.35 + 0.25 * Math.sin(t / 650);
  if (phase === 'listening') return Math.max(0.15, micLevel());
  if (phase === 'speaking') return Math.max(0.2, playbackLevel() ?? breath + 0.15);
  return breath;
}

/**
 * A Siri-style glow around the edges of the window while Jarvis listens (blue), thinks (purple) and talks (teal).
 * It swells with your voice and with Jarvis's reply. Clicks pass through; reduced motion keeps it still.
 */
export function VoiceAura({ phase }: { phase: IslandPhase }) {
  const ref = useRef<HTMLDivElement>(null);
  const active = ACTIVE.has(phase);
  // Keeps the last colour while it fades out, instead of flashing back to blue.
  const [tint, setTint] = useState(phase);
  if (active && tint !== phase) setTint(phase);

  useEffect(() => {
    const el = ref.current;
    if (!el || !active) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      el.style.setProperty('--aura-level', '0.5');
      return;
    }
    let raf = 0;
    const tick = (t: number) => {
      el.style.setProperty('--aura-level', levelFor(phase, t).toFixed(3));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [active, phase]);

  return (
    <div
      ref={ref}
      aria-hidden
      data-phase={tint}
      className="voice-aura pointer-events-none fixed inset-0 z-[59]"
      style={{ opacity: active ? 1 : 0 }}
    />
  );
}
