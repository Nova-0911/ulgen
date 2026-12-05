// SPDX-License-Identifier: AGPL-3.0-or-later

import { M } from '../i18n/messages.ts';
import { t } from '../i18n/t.ts';
import type { AlertSound } from '@ulgen/alerts';
import { BRAND } from '@ulgen/core';

/**
 * How a fired alert reaches the user: a sound (synthesised, our own: no audio files),
 * an in-app toast, a desktop notification while the tab is in the background, and a
 * blinking tab title until the user comes back.
 */

let audio: AudioContext | undefined;

/** Browsers start audio only after a user gesture: unlock it on the first one. */
function unlockAudio(): void {
  const resume = (): void => {
    audio ??= new AudioContext();
    void audio.resume();
    removeEventListener('pointerdown', resume, true);
    removeEventListener('keydown', resume, true);
  };
  addEventListener('pointerdown', resume, true);
  addEventListener('keydown', resume, true);
}
if (typeof window !== 'undefined') unlockAudio();

/** One note: `freq` Hz for `dur` s, starting `at` s from now. */
function tone(ctx: AudioContext, freq: number, at: number, dur: number, type: OscillatorType, peak: number): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  const t0 = ctx.currentTime + at;
  gain.gain.setValueAtTime(0, t0);
  gain.gain.linearRampToValueAtTime(peak, t0 + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(gain).connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

export function playSound(sound: AlertSound): void {
  if (sound === 'none') return;
  audio ??= new AudioContext();
  const ctx = audio;
  if (ctx.state !== 'running') void ctx.resume();
  switch (sound) {
    case 'chime':
      tone(ctx, 880, 0, 0.45, 'sine', 0.25);
      tone(ctx, 1318.5, 0.16, 0.6, 'sine', 0.2);
      break;
    case 'ping':
      tone(ctx, 1567.98, 0, 0.25, 'triangle', 0.25);
      break;
    case 'alarm':
      for (let i = 0; i < 3; i++) tone(ctx, 988, i * 0.22, 0.14, 'square', 0.08);
      break;
  }
}

/** Asks for desktop notifications, once, from a user action (creating an alert). */
export function requestNotifications(): void {
  if (typeof Notification === 'undefined' || Notification.permission !== 'default') return;
  void Notification.requestPermission();
}

function notify(title: string, body: string): void {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  try {
    const n = new Notification(title, { body, tag: `${BRAND.slug}-alert`, silent: true });
    n.onclick = () => {
      window.focus();
      n.close();
    };
  } catch {
    /* some browsers allow notifications only from a service worker */
  }
}

let baseTitle: string | undefined;
let blink: ReturnType<typeof setInterval> | undefined;

function flashTitle(text: string): void {
  baseTitle ??= document.title;
  if (blink !== undefined) clearInterval(blink);
  let on = false;
  blink = setInterval(() => {
    on = !on;
    document.title = on ? `🔔 ${text}` : baseTitle!;
  }, 1_000);
  const stop = (): void => {
    if (document.visibilityState !== 'visible') return;
    clearInterval(blink);
    blink = undefined;
    document.title = baseTitle!;
    document.removeEventListener('visibilitychange', stop);
  };
  document.addEventListener('visibilitychange', stop);
}

/** Announces one fired alert. `toast` is the shell's in-app notice. */
export function deliver(text: string, sound: AlertSound, toast: (message: string) => void): void {
  playSound(sound);
  toast(`🔔 ${text}`);
  if (document.visibilityState !== 'visible') {
    notify(t(M.notifyTitle, { name: BRAND.name }), text);
    flashTitle(text);
  }
}
