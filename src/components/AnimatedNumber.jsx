import { useEffect, useRef, useState } from 'react';
import { animate } from 'framer-motion';

export function AnimatedNumber({ value, decimals = 0, duration = 0.65, prefix = '', suffix = '' }) {
  const numeric = Number(value) || 0;
  const prevRef = useRef(0);
  const [display, setDisplay] = useState(numeric);

  useEffect(() => {
    const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    if (prefersReduced) {
      prevRef.current = numeric;
      setDisplay(numeric);
      return undefined;
    }

    const durationSec = duration > 10 ? duration / 1000 : duration;
    const fromVal = prevRef.current;
    const controls = animate(fromVal, numeric, {
      duration: durationSec,
      ease: [0.22, 1, 0.36, 1],
      onUpdate(latest) {
        setDisplay(latest);
      },
      onComplete() {
        prevRef.current = numeric;
      }
    });

    return () => {
      prevRef.current = numeric;
      controls.stop();
    };
  }, [numeric, duration]);

  const formatted = decimals > 0 ? display.toFixed(decimals) : Math.round(display).toLocaleString();
  return (
    <span className="tabular-nums">
      {prefix}
      {formatted}
      {suffix}
    </span>
  );
}
