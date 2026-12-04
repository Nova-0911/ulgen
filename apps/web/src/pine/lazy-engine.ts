// SPDX-License-Identifier: AGPL-3.0-or-later

import type {
  BarsChangeReason,
  ContextSelect,
  EngineCapabilities,
  EngineContextSnapshot,
  ExecutionHandlers,
  ExecutionRequest,
  ExecutionSession,
  InputValue,
  PreparedScript,
  ScriptingEngine,
  VisibleBarRange,
} from '@luxalgo/vela/plugin';

/**
 * A ScriptingEngine that loads the real one on first use.
 *
 * The Pine addon (PineTS plus its inlined worker) is large and most visits add no
 * script before the chart is up, so it must not sit in the startup bundle. Vela always
 * awaits `prepare` before it calls `execute`, so by the time a script runs the real
 * engine is there; a call that comes earlier anyway gets a session that queues its
 * calls and replays them once the engine has loaded.
 *
 * `capabilities` must be known synchronously and match the real engine exactly (the
 * core routes on them without re-checking): a test pins them to the addon's.
 */
export class LazyEngine implements ScriptingEngine {
  readonly language: string;
  readonly capabilities: EngineCapabilities;
  private readonly load: () => Promise<ScriptingEngine>;
  private loading: Promise<ScriptingEngine> | undefined;
  private engine: ScriptingEngine | undefined;

  constructor(language: string, capabilities: EngineCapabilities, load: () => Promise<ScriptingEngine>) {
    this.language = language;
    this.capabilities = capabilities;
    this.load = load;
  }

  /** The real engine, loading it on the first call. A failed load is retried on the next call. */
  ready(): Promise<ScriptingEngine> {
    this.loading ??= this.load().then(
      (e) => (this.engine = e),
      (err: unknown) => {
        this.loading = undefined;
        throw err;
      },
    );
    return this.loading;
  }

  async prepare(source: string, instanceId: string): Promise<PreparedScript> {
    return (await this.ready()).prepare(source, instanceId);
  }

  execute(req: ExecutionRequest, handlers: ExecutionHandlers): ExecutionSession {
    if (this.engine) return this.engine.execute(req, handlers);
    return new QueuedSession(this.ready(), req, handlers);
  }
}

/** A session started before the engine loaded: records calls, then hands over to the real session. */
class QueuedSession implements ExecutionSession {
  private real: ExecutionSession | undefined;
  private stopped = false;
  private inputs: { inputs: Record<string, InputValue>; props?: Record<string, InputValue> } | undefined;
  private range: VisibleBarRange | undefined;
  /** Bar notifications: only the latest reason matters, the real run reads the bars then. */
  private bars: { reason: BarsChangeReason | undefined } | undefined;

  constructor(engine: Promise<ScriptingEngine>, req: ExecutionRequest, handlers: ExecutionHandlers) {
    engine.then(
      (e) => {
        if (this.stopped) return;
        const s = e.execute(req, handlers);
        this.real = s;
        if (this.inputs) s.update(this.inputs.inputs, this.inputs.props);
        if (this.range) s.setVisibleRange(this.range);
        if (this.bars) s.notifyBars(this.bars.reason);
      },
      (err: unknown) => {
        if (!this.stopped) handlers.onError?.(err instanceof Error ? err : new Error(String(err)));
      },
    );
  }

  getContext(select?: ContextSelect): Promise<EngineContextSnapshot | null> {
    return this.real?.getContext ? this.real.getContext(select) : Promise.resolve(null);
  }

  stop(): void {
    this.stopped = true;
    this.real?.stop();
  }

  update(inputs: Record<string, InputValue>, props?: Record<string, InputValue>): void {
    if (this.real) this.real.update(inputs, props);
    else this.inputs = props === undefined ? { inputs } : { inputs, props };
  }

  setVisibleRange(range: VisibleBarRange): void {
    if (this.real) this.real.setVisibleRange(range);
    else this.range = range;
  }

  notifyBars(reason?: BarsChangeReason): void {
    if (this.real) this.real.notifyBars(reason);
    // 'complete' outranks a later live tick: the real run must still learn history is done.
    else if (this.bars?.reason !== 'complete') this.bars = { reason };
  }
}
