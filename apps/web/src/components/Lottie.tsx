import { useEffect, useRef } from 'react';
import type { AnimationItem } from 'lottie-web';

/** Licensed LottieFiles animations (Lottie Simple License, credits in README). Expressions were stripped. */
export type LottieName = 'approved' | 'cafe' | 'chef' | 'wok' | 'waiting' | 'pickup' | 'door';

const reduce = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Plays one animation. lottie-web's light build is used: it cannot evaluate expressions. */
export function Lottie({ name, className }: { name: LottieName; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let anim: AnimationItem | undefined;
    let cancelled = false;
    Promise.all([import('lottie-web/build/player/lottie_light'), import(`../assets/lottie/${name}.json`)]).then(([lib, data]) => {
      if (cancelled || !ref.current) return;
      anim = lib.default.loadAnimation({
        container: ref.current,
        renderer: 'svg',
        loop: true,
        autoplay: !reduce,
        animationData: structuredClone((data as { default: unknown }).default),
        rendererSettings: { preserveAspectRatio: 'xMidYMid meet' },
      });
    });
    return () => {
      cancelled = true;
      anim?.destroy();
    };
  }, [name]);
  return <div ref={ref} className={className} aria-hidden="true" />;
}
