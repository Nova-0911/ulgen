// SPDX-License-Identifier: AGPL-3.0-or-later

import type { WidgetContext } from '@luxalgo/vela';
import { lowerTimeframeTicks } from '@luxalgo/vela';
import type { WorkspaceReplay, WorkspaceWidgetContext } from '@luxalgo/vela/workspace';
import { M } from '../i18n/messages.ts';
import type { MessageKey } from '../i18n/dom.ts';
import { currentLang, t } from '../i18n/t.ts';
import { DEFAULT_SPEED_MS, REPLAY_SPEEDS_MS, formatCursor, fromLocalInput, speedLabel, tickTimeframe, toLocalInput, validTimeZone } from './model.ts';

/** Lucide-style glyphs (24 grid) for the strip's icon buttons. */
const ICON = {
  play: '<path d="M7 4.5v15l12-7.5z" fill="currentColor" stroke="none"/>',
  pause: '<rect x="6" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none"/><rect x="14" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none"/>',
  step: '<path d="M5 5v14l10-7z" fill="currentColor" stroke="none"/><path d="M19 5v14"/>',
  tick: '<path d="M6 7l5 5-5 5M13 7l5 5-5 5"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
} as const;
const svg = (name: keyof typeof ICON): string =>
  `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name]}</svg>`;

let replaying = false;
/** Whether a bar replay is running: paper orders stay off meanwhile (they fill at live prices). */
export const replayActive = (): boolean => replaying;

/** The workspace's replay, when the action runs inside a workspace (it always does in the app). */
export function workspaceReplay(ctx: WidgetContext): WorkspaceReplay | undefined {
  return 'replay' in ctx ? (ctx as WorkspaceWidgetContext).replay : undefined;
}

/**
 * The bar replay strip, docked under the charts. Vela replays (`workspace.replay`) and
 * draws the "Replay" watermark; this strip is the control surface: pick the start (a click
 * on a bar, or a date), play/pause, step, speed, intrabar ticks, exit.
 */
export class ReplayStrip {
  readonly el = document.createElement('div');
  private readonly ctx: WidgetContext;
  private readonly replay: WorkspaceReplay;
  private readonly onClose: () => void;
  private readonly offs: Array<() => void> = [];
  private offPick: (() => void) | undefined;
  private speed = DEFAULT_SPEED_MS;
  private ticks = true;
  private note: MessageKey | undefined = 'replayPick';

  private readonly pickBtn: HTMLButtonElement;
  private readonly date = document.createElement('input');
  private readonly playBtn: HTMLButtonElement;
  private readonly stepBtn: HTMLButtonElement;
  private readonly tickBtn: HTMLButtonElement;
  private readonly speedSel = document.createElement('select');
  private readonly ticksBox = document.createElement('input');
  private readonly time = document.createElement('span');
  private readonly status = document.createElement('span');

  constructor(ctx: WidgetContext, replay: WorkspaceReplay, onClose: () => void) {
    this.ctx = ctx;
    this.replay = replay;
    this.onClose = onClose;
    this.el.className = 'ulgen-rp';
    this.el.setAttribute('role', 'toolbar');
    this.el.setAttribute('aria-label', t(M.replayTitle));

    const title = document.createElement('b');
    title.className = 'ulgen-rp-title';
    title.textContent = t(M.replayTitle);
    this.pickBtn = this.button('replayPickBar', 'replayPickHint', () => this.arm());
    this.date.type = 'datetime-local';
    this.date.className = 'ulgen-rp-date';
    this.date.title = t(M.replayDateHint);
    this.date.addEventListener('change', () => {
      const from = fromLocalInput(this.date.value, this.timeZone());
      if (from !== undefined) void this.startAt(from);
    });
    this.playBtn = this.iconButton('play', 'replayPlay', 'replayPlayHint', () => this.togglePlay());
    this.playBtn.classList.add('ulgen-rp-play');
    this.stepBtn = this.iconButton('step', 'replayStep', 'replayStepHint', () => this.replay.step());
    this.tickBtn = this.iconButton('tick', 'replayStepTick', 'replayStepTickHint', () => this.replay.stepUpdate());
    for (const ms of REPLAY_SPEEDS_MS) this.speedSel.append(new Option(speedLabel(ms), String(ms), false, ms === this.speed));
    this.speedSel.title = t(M.replaySpeed);
    this.speedSel.addEventListener('change', () => {
      this.speed = Number(this.speedSel.value);
      if (this.replay.state.playing) this.replay.play(this.speed);
    });
    const ticksLabel = document.createElement('label');
    ticksLabel.className = 'ulgen-rp-ticks';
    ticksLabel.title = t(M.replayTicksHint);
    this.ticksBox.type = 'checkbox';
    this.ticksBox.checked = this.ticks;
    this.ticksBox.addEventListener('change', () => {
      this.ticks = this.ticksBox.checked;
      this.applyTicks();
    });
    ticksLabel.append(this.ticksBox, document.createTextNode(t(M.replayTicks)));
    this.time.className = 'ulgen-rp-time';
    this.status.className = 'ulgen-rp-status';
    const exit = this.iconButton('close', 'replayExit', 'replayExit', () => this.onClose());
    exit.classList.add('ulgen-rp-exit');

    const sep = () => Object.assign(document.createElement('span'), { className: 'ulgen-rp-sep' });
    this.el.append(title, this.pickBtn, this.date, sep(), this.playBtn, this.stepBtn, this.tickBtn, this.speedSel, ticksLabel, sep(), this.time, this.status, exit);

    for (const ev of ['replay:start', 'replay:step', 'replay:tick', 'replay:play', 'replay:pause'] as const) {
      this.offs.push(this.replay.on(ev, () => this.render()));
    }
    this.offs.push(
      this.replay.on('replay:end', ({ reason }) => {
        this.note = reason === 'finished' ? 'replayFinished' : reason === 'market' ? 'replayMarketEnded' : 'replayPick';
        this.render();
      }),
    );
    const onKey = (e: KeyboardEvent) => this.onKey(e);
    window.addEventListener('keydown', onKey, true);
    this.offs.push(() => window.removeEventListener('keydown', onKey, true));
    this.applyTicks();
    this.arm();
  }

  destroy(): void {
    this.disarm();
    for (const off of this.offs.splice(0)) off();
    if (this.replay.state.active) this.replay.stop();
    for (const cell of this.cells()) cell.chart.replay.setTicks(null);
    replaying = false;
    this.el.remove();
  }

  /** Waits for a click on a bar of the active chart; that bar is where the replay starts. */
  private arm(): void {
    this.disarm();
    if (this.replay.state.playing) this.replay.pause();
    this.note = 'replayPick';
    this.el.classList.add('is-picking');
    this.offPick = this.ctx.chart.renderer.onClick((e) => {
      if (e.time === null) return;
      this.disarm();
      void this.startAt(e.time);
    });
    this.render();
  }

  private disarm(): void {
    this.offPick?.();
    this.offPick = undefined;
    this.el.classList.remove('is-picking');
  }

  private async startAt(from: number): Promise<void> {
    this.disarm();
    this.note = undefined;
    this.applyTicks();
    try {
      await this.replay.start({ from });
    } catch {
      this.note = 'replayNoData';
    }
    if (!this.replay.state.active) this.note ??= 'replayNoData';
    this.render();
  }

  private togglePlay(): void {
    if (!this.replay.state.active) return;
    if (this.replay.state.playing) this.replay.pause();
    else this.replay.play(this.speed);
  }

  /**
   * Intrabar ticks: each revealed bar plays from a finer timeframe (`tickTimeframe`),
   * fetched through the chart's own data provider. Read at each bar, so a timeframe
   * switch mid-replay picks the right one. Vela plays ticks only in a single-chart layout.
   */
  private applyTicks(): void {
    for (const cell of this.cells()) {
      const chart = cell.chart;
      chart.replay.setTicks(
        this.ticks
          ? (bar, opts) => {
              const ltf = tickTimeframe(chart.market.timeframe);
              return ltf ? lowerTimeframeTicks(chart, ltf)(bar, opts) : [];
            }
          : null,
      );
    }
  }

  private cells(): ReadonlyArray<{ readonly chart: WidgetContext['chart'] }> {
    return 'cells' in this.ctx ? (this.ctx as WorkspaceWidgetContext).cells : [{ chart: this.ctx.chart }];
  }

  private onKey(e: KeyboardEvent): void {
    const target = e.target as HTMLElement | null;
    if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
    if (e.key === 'Escape' && this.offPick) {
      this.disarm();
      this.note = undefined;
      this.render();
      return;
    }
    if (!e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || !this.replay.state.active) return;
    if (e.key === 'ArrowDown') this.replay.step();
    else if (e.key === 'ArrowRight') this.togglePlay();
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  private render(): void {
    const s = this.replay.state;
    replaying = s.active;
    this.el.classList.toggle('is-active', s.active);
    this.playBtn.innerHTML = svg(s.playing ? 'pause' : 'play');
    this.playBtn.setAttribute('aria-label', t(s.playing ? M.replayPause : M.replayPlay));
    this.playBtn.setAttribute('aria-pressed', String(s.playing));
    for (const b of [this.playBtn, this.stepBtn, this.tickBtn]) b.disabled = !s.active;
    const tz = this.timeZone();
    this.time.textContent = s.cursorTime !== null ? formatCursor(s.cursorTime, currentLang() === 'tr' ? 'tr-TR' : 'en-GB', tz) : '';
    if (s.cursorTime !== null && document.activeElement !== this.date) this.date.value = toLocalInput(s.cursorTime, tz);
    const note = this.offPick ? 'replayPick' : this.note;
    this.status.textContent = note ? t(M[note]) : s.active ? t(M.replayRemaining, { n: String(s.remaining) }) : '';
  }

  /** The time zone the chart's time axis shows (chart settings), so the strip reads the same clock. */
  private timeZone(): string | undefined {
    const config = this.ctx.chart.renderer.getConfig() as { timeScale?: { timezone?: unknown } } | null;
    return validTimeZone(config?.timeScale?.timezone);
  }

  /** A square button with a glyph; its name is read out and shown on hover. */
  private iconButton(icon: keyof typeof ICON, label: MessageKey, title: MessageKey, run: () => void): HTMLButtonElement {
    const b = this.button(undefined, title, run);
    b.className = 'ulgen-rp-icon';
    b.innerHTML = svg(icon);
    b.setAttribute('aria-label', t(M[label]));
    return b;
  }

  private button(label: MessageKey | undefined, title: MessageKey, run: () => void): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    if (label) b.textContent = t(M[label]);
    b.title = t(M[title]);
    b.addEventListener('click', run);
    return b;
  }
}
