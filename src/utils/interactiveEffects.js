export function mountKineticCursorEffects() {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }

  const reducedMotionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const finePointerQuery = window.matchMedia?.('(pointer: fine)');
  if (reducedMotionQuery?.matches || (finePointerQuery && !finePointerQuery.matches)) {
    return () => {};
  }

  const root = document.documentElement;
  let rafId = 0;
  let latestEvent = null;

  const flush = () => {
    rafId = 0;
    if (!latestEvent) return;
    const { clientX, clientY, target } = latestEvent;
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const nx = ((clientX / vw) - 0.5) * 2;
    const ny = ((clientY / vh) - 0.5) * 2;
    root.style.setProperty('--cursor-px', `${(nx * 18).toFixed(1)}px`);
    root.style.setProperty('--cursor-py', `${(ny * 14).toFixed(1)}px`);

    const card = target instanceof Element ? target.closest('.spotlight-card') : null;
    if (card instanceof HTMLElement) {
      const rect = card.getBoundingClientRect();
      card.style.setProperty('--spot-x', `${(clientX - rect.left).toFixed(1)}px`);
      card.style.setProperty('--spot-y', `${(clientY - rect.top).toFixed(1)}px`);
    }
  };

  const onPointerMove = (event) => {
    latestEvent = event;
    if (!rafId) {
      rafId = window.requestAnimationFrame(flush);
    }
  };

  window.addEventListener('pointermove', onPointerMove, { passive: true });
  return () => {
    window.removeEventListener('pointermove', onPointerMove);
    if (rafId) {
      window.cancelAnimationFrame(rafId);
    }
  };
}
