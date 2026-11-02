import { useEffect, useState } from 'react';

const motionQuery = '(prefers-reduced-motion: reduce)';

/** Disable Recharts' JavaScript animation when the user requests reduced motion. */
export function useChartMotion() {
  const [animate, setAnimate] = useState(() =>
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    !window.matchMedia(motionQuery).matches);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia(motionQuery);
    const sync = () => setAnimate(!media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);
  return animate;
}
