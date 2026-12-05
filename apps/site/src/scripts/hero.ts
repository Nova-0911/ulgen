// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The hero's camera: the pointer sets --px / --py (-1..1) on the hero and every layer moves
 * by its own depth in CSS, as one rigid piece. The values ease towards the pointer so the
 * motion stays calm. Only with a mouse, only while the hero is on screen, and never with
 * reduced motion; otherwise the picture simply stands still.
 */
export function startHero(): void {
  const hero = document.querySelector<HTMLElement>('[data-hero]');
  if (!hero || matchMedia('(prefers-reduced-motion: reduce)').matches || !matchMedia('(pointer: fine)').matches) return;

  const target = { x: 0, y: 0 };
  const look = { x: 0, y: 0 };
  let frame = 0;
  let visible = true;

  const tick = () => {
    frame = 0;
    const dx = target.x - look.x;
    const dy = target.y - look.y;
    if (Math.abs(dx) + Math.abs(dy) < 0.0008) return;
    look.x += dx * 0.06;
    look.y += dy * 0.06;
    hero.style.setProperty('--px', look.x.toFixed(4));
    hero.style.setProperty('--py', look.y.toFixed(4));
    if (visible) frame = requestAnimationFrame(tick);
  };
  const wake = () => {
    if (visible && !frame) frame = requestAnimationFrame(tick);
  };

  // The whole window steers, so the scene answers before the pointer reaches the picture.
  window.addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerType !== 'mouse') return;
      target.x = Math.max(-1, Math.min(1, (e.clientX / window.innerWidth) * 2 - 1));
      target.y = Math.max(-1, Math.min(1, (e.clientY / window.innerHeight) * 2 - 1));
      wake();
    },
    { passive: true },
  );
  document.documentElement.addEventListener('pointerleave', () => {
    target.x = 0;
    target.y = 0;
    wake();
  });
  new IntersectionObserver(([entry]) => {
    visible = entry!.isIntersecting;
    wake();
  }).observe(hero);
}
