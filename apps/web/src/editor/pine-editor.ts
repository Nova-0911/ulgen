// SPDX-License-Identifier: AGPL-3.0-or-later

import { autocompletion, closeBrackets, closeBracketsKeymap, completeFromList, completionKeymap } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { HighlightStyle, bracketMatching, indentOnInput, indentUnit, syntaxHighlighting } from '@codemirror/language';
import { type Diagnostic, lintGutter, setDiagnostics } from '@codemirror/lint';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { EditorState } from '@codemirror/state';
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from '@codemirror/view';
import { tags as t } from '@lezer/highlight';
import type { ExternalIndicatorEntry, IndicatorHandle, Vela } from '@luxalgo/vela';
import { BUILTIN_FUNCTIONS, BUILTIN_VARS, NAMESPACES, pineLanguage } from './pine-language.ts';
import { locateError, scriptTitle } from './pine-meta.ts';
import type { PineScript, ScriptStore } from './script-store.ts';
import { PINE_TEMPLATES } from './templates.ts';
import { bindText, type MessageKey } from '../i18n/dom.ts';
import { M } from '../i18n/messages.ts';
import { t as tx } from '../i18n/t.ts';

/** What the editor needs from the shell (a Vela WidgetContext satisfies it). */
export interface EditorHost {
  /** The active chart, read at each use (a workspace may switch cells). */
  readonly chart: Vela;
  addIndicator(entry: ExternalIndicatorEntry): void;
  toast(message: string, kind?: 'info' | 'success' | 'error'): void;
}

const MIN_HEIGHT = 140;
const DEFAULT_HEIGHT = 300;
const SAVE_DEBOUNCE_MS = 400;

/** Colours are CSS variables (index.css), so the code follows the dark and light themes. */
const pineHighlight = HighlightStyle.define([
  { tag: t.keyword, color: 'var(--ulgen-code-keyword)' },
  { tag: [t.typeName, t.namespace], color: 'var(--ulgen-code-type)' },
  { tag: [t.atom, t.bool, t.number], color: 'var(--ulgen-code-number)' },
  { tag: t.string, color: 'var(--ulgen-code-string)' },
  { tag: t.comment, color: 'var(--ulgen-code-comment)', fontStyle: 'italic' },
  { tag: t.meta, color: 'var(--ulgen-code-meta)' },
  { tag: [t.function(t.propertyName), t.function(t.variableName), t.standard(t.function(t.variableName))], color: 'var(--ulgen-code-function)' },
  { tag: t.standard(t.variableName), color: 'var(--ulgen-code-builtin)' },
  { tag: t.propertyName, color: 'var(--ulgen-code-property)' },
  { tag: t.operator, color: 'var(--ulgen-code-builtin)' },
]);

const editorTheme = EditorView.theme(
  {
    '&': { height: '100%', backgroundColor: 'var(--vela-bg)', color: 'var(--vela-fg)', fontSize: '13px' },
    '.cm-scroller': { fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace', lineHeight: '1.55' },
    '.cm-gutters': { backgroundColor: 'var(--vela-bg)', color: 'var(--vela-fg-muted)', border: 'none' },
    '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'color-mix(in srgb, var(--vela-fg) 5%, transparent)' },
    '&.cm-focused .cm-cursor': { borderLeftColor: 'var(--vela-accent)' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': {
      backgroundColor: 'color-mix(in srgb, var(--vela-accent) 28%, transparent) !important',
    },
    '.cm-tooltip': { backgroundColor: 'var(--vela-surface)', border: '1px solid var(--vela-border-strong)' },
  },
  { dark: true },
);

/** Autocomplete from the names the tokenizer knows. */
const pineCompletions = completeFromList([
  ...[...NAMESPACES].map((label) => ({ label, type: 'namespace' })),
  ...[...BUILTIN_VARS].map((label) => ({ label, type: 'variable' })),
  ...[...BUILTIN_FUNCTIONS].map((label) => ({ label, type: 'function' })),
]);

/**
 * The Pine editor docked under the charts: a script list (IndexedDB), CodeMirror,
 * "Add to chart" / "Update on chart", and engine errors marked at their line.
 *
 * Each script remembers the chart indicator it was last added as (for this page's
 * life): while that indicator is on the chart the button updates it in place
 * (`updateCode`, which keeps the old code running if the new one fails); otherwise
 * it adds a new one. Opening a chart script from its legend row binds to that row.
 */
export class PineEditor {
  readonly el = document.createElement('div');
  private readonly host: EditorHost;
  private readonly store: ScriptStore;
  private readonly view: EditorView;
  private readonly picker = document.createElement('select');
  private readonly nameInput = document.createElement('input');
  private readonly applyBtn = document.createElement('button');
  private readonly status = document.createElement('span');
  private readonly offText: () => void;
  /** Script id → the chart indicator it runs as. */
  private readonly bound = new Map<string, string>();
  private script: PineScript;
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private offError: (() => void) | undefined;
  private onClose: () => void = () => {};

  constructor(host: EditorHost, store: ScriptStore) {
    this.host = host;
    this.store = store;
    this.script = store.open ?? store.list()[0] ?? this.createFromTemplate(PINE_TEMPLATES[0]!.id);
    store.setOpen(this.script.id);

    this.el.className = 'ulgen-pe';
    this.el.style.height = `${store.height ?? DEFAULT_HEIGHT}px`;
    const resize = document.createElement('div');
    resize.className = 'ulgen-pe-resize';
    resize.dataset.tTitle = 'pineResize';
    resize.addEventListener('pointerdown', (e) => this.startResize(e, resize));

    const bar = document.createElement('div');
    bar.className = 'ulgen-pe-bar';
    this.picker.className = 'ulgen-pe-picker';
    this.picker.dataset.tAria = 'pineOpenScript';
    this.picker.addEventListener('change', () => this.onPick(this.picker.value));
    this.nameInput.className = 'ulgen-pe-name';
    this.nameInput.spellcheck = false;
    this.nameInput.dataset.tAria = 'pineScriptName';
    this.nameInput.addEventListener('change', () => {
      const s = this.store.update(this.script.id, { name: this.nameInput.value });
      if (s) this.script = s;
      this.renderPicker();
    });
    const del = this.button('pineDelete', 'pineDeleteHint', () => this.deleteScript());
    del.classList.add('ulgen-pe-quiet');
    this.status.className = 'ulgen-pe-status';
    this.status.setAttribute('role', 'status');
    this.applyBtn.className = 'ulgen-pe-apply';
    this.applyBtn.title = 'Ctrl+Enter';
    this.applyBtn.addEventListener('click', () => void this.apply());
    const close = this.button(undefined, 'pineClose', () => this.onClose());
    close.textContent = '×';
    close.classList.add('ulgen-pe-close');
    const spacer = document.createElement('span');
    spacer.style.flex = '1';
    bar.append(this.picker, this.nameInput, del, spacer, this.status, this.applyBtn, close);

    const body = document.createElement('div');
    body.className = 'ulgen-pe-body';
    this.el.append(resize, bar, body);
    this.offText = bindText(this.el);

    this.view = new EditorView({
      parent: body,
      state: this.stateFor(this.script.source),
    });
    this.renderPicker();
    this.renderButton();
  }

  /** Called when the user closes the editor from its own button. */
  setOnClose(fn: () => void): void {
    this.onClose = fn;
  }

  focus(): void {
    this.view.focus();
  }

  /** Opens a chart script's source (a legend row's "Edit"), bound to that indicator. */
  openFromChart(source: string, indicatorId: string, title: string): void {
    this.flushSave();
    const existing = this.store.findBySource(source);
    // The declared title first: Vela's row title is a generic "Indicator" for scripts added without a name.
    const s = existing ?? this.store.create(scriptTitle(source) || title || tx(M.pineChartScript), source);
    this.bound.set(s.id, indicatorId);
    this.show(s);
  }

  destroy(): void {
    this.offText();
    this.flushSave();
    this.offError?.();
    this.view.destroy();
    this.el.remove();
  }

  // ---- scripts ------------------------------------------------------------------------

  private stateFor(doc: string): EditorState {
    return EditorState.create({
      doc,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        history(),
        drawSelection(),
        indentOnInput(),
        indentUnit.of('    '),
        bracketMatching(),
        closeBrackets(),
        highlightSelectionMatches(),
        autocompletion({ override: [pineCompletions] }),
        lintGutter(),
        pineLanguage,
        syntaxHighlighting(pineHighlight),
        editorTheme,
        keymap.of([
          { key: 'Mod-Enter', run: () => (void this.apply(), true), preventDefault: true },
          { key: 'Mod-s', run: () => (this.flushSave(), this.setStatus(tx(M.pineSaved), 'ok'), true), preventDefault: true },
          ...closeBracketsKeymap,
          ...defaultKeymap,
          ...searchKeymap,
          ...historyKeymap,
          ...completionKeymap,
          indentWithTab,
        ]),
        EditorView.updateListener.of((u) => {
          if (!u.docChanged) return;
          this.view.dispatch(setDiagnostics(this.view.state, []));
          this.setStatus('', 'idle');
          this.scheduleSave();
        }),
      ],
    });
  }

  private show(s: PineScript): void {
    this.script = s;
    this.store.setOpen(s.id);
    this.view.setState(this.stateFor(s.source));
    this.setStatus('', 'idle');
    this.renderPicker();
    this.renderButton();
  }

  private onPick(value: string): void {
    this.flushSave();
    if (value.startsWith('template:')) this.show(this.createFromTemplate(value.slice('template:'.length)));
    else {
      const s = this.store.get(value);
      if (s) this.show(s);
    }
  }

  private createFromTemplate(id: string): PineScript {
    const tpl = PINE_TEMPLATES.find((x) => x.id === id) ?? PINE_TEMPLATES[0]!;
    return this.store.create(scriptTitle(tpl.source) ?? tx(tpl.label), tpl.source);
  }

  private deleteScript(): void {
    if (!confirm(tx(M.pineConfirmDelete, { name: this.script.name }))) return;
    this.bound.delete(this.script.id);
    this.store.remove(this.script.id);
    this.show(this.store.open ?? this.createFromTemplate(PINE_TEMPLATES[0]!.id));
  }

  private scheduleSave(): void {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.flushSave(), SAVE_DEBOUNCE_MS);
  }

  private flushSave(): void {
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    const source = this.view.state.doc.toString();
    if (source === this.script.source) return;
    const s = this.store.update(this.script.id, { source });
    if (s) this.script = s;
  }

  private renderPicker(): void {
    const mine = document.createElement('optgroup');
    mine.label = tx(M.pineMyScripts);
    for (const s of this.store.list()) {
      const o = new Option(s.name, s.id, false, s.id === this.script.id);
      mine.append(o);
    }
    const fresh = document.createElement('optgroup');
    fresh.label = tx(M.pineFromTemplate);
    for (const tpl of PINE_TEMPLATES) fresh.append(new Option(tx(tpl.label), `template:${tpl.id}`));
    this.picker.replaceChildren(mine, fresh);
    this.picker.value = this.script.id;
    this.nameInput.value = this.script.name;
  }

  // ---- chart --------------------------------------------------------------------------

  /** The chart indicator this script runs as, if it is still on the chart. */
  private boundHandle(): IndicatorHandle | undefined {
    const id = this.bound.get(this.script.id);
    const all = this.host.chart.indicators();
    if (id !== undefined) return all.find((h) => h.id === id);
    // A script added in an earlier visit came back with its layout under the id we gave it.
    const restored = all.find((h) => h.id.startsWith(`ulgen-pine-${this.script.id.slice(0, 8)}-`));
    if (restored) this.bound.set(this.script.id, restored.id);
    return restored;
  }

  private renderButton(): void {
    const on = this.boundHandle() !== undefined;
    this.applyBtn.textContent = tx(on ? M.pineUpdate : M.pineAdd);
  }

  private async apply(): Promise<void> {
    this.flushSave();
    const source = this.view.state.doc.toString();
    const script = this.script;
    const handle = this.boundHandle();
    if (handle) {
      this.setStatus(tx(M.pineUpdating), 'busy');
      const r = await handle.updateCode(source);
      if (script !== this.script) return; // switched scripts meanwhile
      if (r.ok) this.setStatus(tx(M.pineUpdated), 'ok');
      else this.showError(r.error ?? new Error('update failed'), source, tx(M.pinePrevRunning));
      return;
    }
    const id = `ulgen-pine-${script.id.slice(0, 8)}-${Date.now().toString(36)}`;
    this.setStatus(tx(M.pineAdding), 'busy');
    this.host.addIndicator({ name: script.name, script: source, id, language: 'pine' });
    const added = this.host.chart.indicators().find((h) => h.id === id);
    if (!added) {
      this.setStatus(tx(M.pineNotTaken), 'error');
      return;
    }
    this.bound.set(script.id, id);
    this.renderButton();
    this.offError?.();
    const offs = [
      added.on('error', ({ error }) => {
        if (this.script === script) this.showError(error, source, tx(M.pineNotRunning));
      }),
      added.on('ready', () => {
        if (this.script === script) this.setStatus(tx(M.pineAdded), 'ok');
      }),
    ];
    this.offError = () => offs.forEach((off) => off());
  }

  private showError(error: Error, source: string, suffix: string): void {
    const msg = error.message.replace(/^Failed to transpile Pine Script version \d+:\s*/, '');
    const span = locateError(source, error.message);
    const diags: Diagnostic[] = span ? [{ from: span.from, to: span.to, severity: 'error', message: msg }] : [];
    if (this.view.state.doc.toString() === source) this.view.dispatch(setDiagnostics(this.view.state, diags));
    this.setStatus(`${span ? tx(M.pineLine, { line: span.line }) : ''}${msg} (${suffix})`, 'error');
  }

  private setStatus(text: string, kind: 'idle' | 'busy' | 'ok' | 'error'): void {
    this.status.textContent = text;
    this.status.title = text;
    this.status.dataset.kind = kind;
    if (kind !== 'error' && kind !== 'busy') this.renderButton();
  }

  // ---- chrome -------------------------------------------------------------------------

  private button(label: MessageKey | undefined, title: MessageKey, onClick: () => void): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ulgen-pe-btn';
    if (label) b.dataset.t = label;
    b.dataset.tTitle = title;
    b.addEventListener('click', onClick);
    return b;
  }

  private startResize(e: PointerEvent, handle: HTMLElement): void {
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    const startY = e.clientY;
    const startH = this.el.getBoundingClientRect().height;
    const max = () => Math.max(MIN_HEIGHT, window.innerHeight * 0.8);
    const move = (ev: PointerEvent) => {
      this.el.style.height = `${Math.min(max(), Math.max(MIN_HEIGHT, startH + startY - ev.clientY))}px`;
    };
    const up = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      this.store.setHeight(this.el.getBoundingClientRect().height);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
  }
}
