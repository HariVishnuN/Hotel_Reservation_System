import { useEffect } from 'react';

export function InteractiveAura() {
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return undefined;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    const finePointer = window.matchMedia?.('(pointer: fine)')?.matches;
    if (reduced || !finePointer) return undefined;

    const root = document.documentElement;
    let targetX = (window.innerWidth || 1280) * 0.5;
    let targetY = (window.innerHeight || 800) * 0.25;
    let currentX = targetX;
    let currentY = targetY;
    let rafId = 0;

    const tick = () => {
      currentX += (targetX - currentX) * 0.14;
      currentY += (targetY - currentY) * 0.14;
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 800;
      const nx = (currentX / vw - 0.5) * 2;
      const ny = (currentY / vh - 0.5) * 2;

      root.style.setProperty('--aura-cx', `${currentX.toFixed(1)}px`);
      root.style.setProperty('--aura-cy', `${currentY.toFixed(1)}px`);
      root.style.setProperty('--cursor-px', `${(nx * 22).toFixed(1)}px`);
      root.style.setProperty('--cursor-py', `${(ny * 18).toFixed(1)}px`);

      if (Math.abs(targetX - currentX) > 0.4 || Math.abs(targetY - currentY) > 0.4) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        rafId = 0;
      }
    };

    const onPointerMove = (event) => {
      targetX = event.clientX;
      targetY = event.clientY;
      if (!rafId) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <div className="pastel-aura-stage" aria-hidden="true">
      <div className="aura-blob aura-blob-mint" />
      <div className="aura-blob aura-blob-sky" />
      <div className="aura-blob aura-blob-lavender" />
      <div className="aura-blob aura-blob-peach" />
      <div className="aura-cursor-glow" />
    </div>
  );
}
