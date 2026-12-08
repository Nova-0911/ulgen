// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The hero's camera: the pointer sets --px / --py (-1..1) on the hero and every layer moves
 * by its own depth in CSS, as one rigid piece. The values ease towards the pointer so the
 * motion stays calm. On a phone the tilt steers instead: left and right from the roll,
 * up and down from the pitch measured against how the phone was held at first. Only while
 * the hero is on screen, and never with reduced motion; otherwise the picture stands still.
 */
export function startHero(): void {
  const hero = document.querySelector<HTMLElement>('[data-hero]');
  if (!hero || matchMedia('(prefers-reduced-motion: reduce)').matches) return;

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

  // Tilt: about 25 degrees either way reaches the edge.
  const clamp = (v: number) => Math.max(-1, Math.min(1, v));
  let rest: number | undefined;
  const onTilt = (e: DeviceOrientationEvent) => {
    if (e.beta === null || e.gamma === null) return;
    // In landscape the phone's axes swap against the screen's.
    const angle = screen.orientation?.angle ?? 0;
    const side = angle === 90 ? e.beta : angle === 270 || angle === -90 ? -e.beta : e.gamma;
    const pitch = angle === 90 ? -e.gamma : angle === 270 || angle === -90 ? e.gamma : e.beta;
    rest ??= pitch;
    // The rest drifts slowly towards how the phone is held now, so a new grip recentres.
    rest += (pitch - rest) * 0.01;
    target.x = clamp(side / 25);
    target.y = clamp((pitch - rest) / 20);
    wake();
  };
  const listen = () => window.addEventListener('deviceorientation', onTilt, { passive: true });
  if (!matchMedia('(pointer: fine)').matches && 'DeviceOrientationEvent' in window) {
    // Most phones send the events at once. iOS (and browsers copying its API) sends them
    // only after a permission asked from a tap: ask on the first one. Adding the same
    // listener twice is a no-op, so both paths can run.
    listen();
    const ask = (DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> }).requestPermission;
    if (typeof ask === 'function') {
      const once = () => {
        ask.call(DeviceOrientationEvent).then((r) => r === 'granted' && listen(), () => {});
      };
      document.addEventListener('touchend', once, { once: true, passive: true });
    }
  }

  new IntersectionObserver(([entry]) => {
    visible = entry!.isIntersecting;
    wake();
  }).observe(hero);
}
