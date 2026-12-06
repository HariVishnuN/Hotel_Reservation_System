import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';

const COLORS = ['#0f766e', '#14b8a6', '#38bdf8', '#a78bfa', '#fb923c', '#99f6e4', '#bae6fd', '#ddd6fe'];

export function MagicConfetti({ triggerKey = 0 }) {
  const [visible, setVisible] = useState(false);

  const particles = useMemo(
    () =>
      Array.from({ length: 28 }, (_, idx) => {
        const angle = ((idx / 28) * Math.PI * 2) + (idx % 3) * 0.14;
        const distance = 65 + (idx % 5) * 28;
        return {
          id: idx,
          x: Math.cos(angle) * distance,
          y: Math.sin(angle) * distance - 24,
          rotate: ((idx % 2 === 0 ? 1 : -1) * (120 + idx * 19)),
          size: 6 + (idx % 4) * 2,
          color: COLORS[idx % COLORS.length],
          isRound: idx % 3 === 0
        };
      }),
    []
  );

  useEffect(() => {
    if (!triggerKey) return undefined;
    setVisible(true);
    const timer = setTimeout(() => setVisible(false), 1400);
    return () => clearTimeout(timer);
  }, [triggerKey]);

  return (
    <AnimatePresence>
      {visible && (
        <div className="magic-confetti-layer" aria-hidden="true">
          {particles.map((p) => (
            <motion.span
              key={p.id}
              initial={{ opacity: 1, x: 0, y: 0, scale: 0.4, rotate: 0 }}
              animate={{
                opacity: [1, 1, 0],
                x: p.x,
                y: p.y + 38,
                scale: [0.5, 1.15, 0.7],
                rotate: p.rotate
              }}
              exit={{ opacity: 0 }}
              transition={{ duration: 1.15, ease: [0.22, 1, 0.36, 1] }}
              style={{
                position: 'absolute',
                left: '50%',
                top: '42%',
                width: `${p.size}px`,
                height: `${p.isRound ? p.size : Math.round(p.size * 0.65)}px`,
                borderRadius: p.isRound ? '999px' : '2px',
                background: p.color,
                boxShadow: `0 2px 8px ${p.color}55`
              }}
            />
          ))}
        </div>
      )}
    </AnimatePresence>
  );
}
