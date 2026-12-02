import { MotionConfig } from 'motion/react';
import type { ReactNode } from 'react';
import { useLightweight } from '@/lib/lightweight';
import { SPRING } from './presets';

/**
 * The reduced-motion path for all `motion` components: transforms stop, fades stay. Lightweight mode forces it on,
 * and its CSS (`html[data-lite]`) stops the rest.
 */
export function MotionProvider({ children }: { children: ReactNode }) {
  const lite = useLightweight();
  return (
    <MotionConfig reducedMotion={lite ? 'always' : 'user'} transition={SPRING.settle}>
      {children}
    </MotionConfig>
  );
}
