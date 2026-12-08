// SPDX-License-Identifier: AGPL-3.0-or-later

import type { WidgetContext } from '@luxalgo/vela';
import { registerIcon, registerWidgetAction } from '@luxalgo/vela/plugin';
import { Dialog, DropdownMenu } from '@luxalgo/vela/ui';
import type { VelaWorkspace } from '@luxalgo/vela/workspace';
import { DEFAULT_TIMEFRAME } from '../boot-keys.ts';
import { DEFAULT_SYMBOL } from '../feed/boot.ts';
import { bareTicker } from '../panels/watchlist/format.ts';
import { chartSymbol } from '../panels/watchlist/register.ts';
import { saveSymbol, saveTimeframe } from '../prefs.ts';
import { type Layout, type LayoutState } from '../shell/layout-storage.ts';
import { layouts } from '../shell/layouts.ts';
import { idb } from '../storage/idb.ts';
import { afterFirstPaint } from '../startup.ts';
import { askText } from '../ui/ask-text.ts';
import { M } from '../i18n/messages.ts';
import { onLangChange, t } from '../i18n/t.ts';
import { DEFAULT_LAYOUT_NAME } from '../shell/layout-storage.ts';
import { fromVelaTimeframe, toVelaTimeframe } from '../timeframes.ts';
import { LayoutLibrary, MAX_LAYOUT_FILE_BYTES, layoutFile, layoutMarket, parseLayoutFile } from './library.ts';
import { LayoutSync, httpLayoutApi } from './sync.ts';
import { accountUser, onAccountChange } from '../account/register.ts';

export const LAYOUT_ACTION = 'ulgen.layout';

/** Our own icon: two panes side by side. */
const LAYOUT_ICON =
  '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round">' +
  '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M11 4.5v15M11 12h9.5"/></svg>';

export const library = new LayoutLibrary(idb);

type ApplyState = Parameters<VelaWorkspace['applyState']>[0];

let workspace: VelaWorkspace | undefined;
let sync: LayoutSync | undefined;
let menu: DropdownMenu | undefined;

/** Mirrors every write of the open layout into the library, a second after the last one. */
function mirror(): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let next: Layout | undefined;
  const flush = (): Promise<void> => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    const l = next;
    next = undefined;
    return l ? library.put(l) : Promise.resolve();
  };
  layouts.onWrite((l) => {
    next = l;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => void flush(), 1_000);
  });
  // Leaving the page: save, and send what the account server has not seen yet.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void flush().then(() => sync?.flush());
  });
  addEventListener('pagehide', () => void flush());
}

/** Writes the shell's current state now (Vela debounces its own writes) and saves it. */
async function saveNow(): Promise<void> {
  if (!workspace) return;
  layouts.adapter().set('', JSON.stringify(workspace.getState()));
  await library.put(layouts.current());
}

const FILE_ERROR = { 'too-large': M.layoutFileTooLarge, 'not-json': M.layoutFileNotJson, 'not-layout': M.layoutFileNotLayout } as const;

/** The default name is stored as is; it reads in the interface language. */
const displayName = (name: string): string => (name === DEFAULT_LAYOUT_NAME ? t(M.layoutUnnamed) : name);

function refreshLabel(): void {
  registerAction();
  workspace?.refreshActions();
}

/** Opens `layout` in the shell (after saving the one that was open). */
async function switchTo(layout: Layout): Promise<void> {
  const ws = workspace;
  if (!ws) return;
  await saveNow();
  // Scripts belong to their layout; Vela's own indicators converge to the new document.
  for (const cell of ws.cells()) for (const h of cell.chart.indicators()) if (h.nativeType === undefined && h.language === 'pine') h.remove();
  layouts.open(layout);
  ws.applyState(layouts.document(layout) as unknown as ApplyState);
  const market = firstChart(layout.state);
  if (market?.symbol) saveSymbol(bareTicker(market.symbol));
  const tf = market?.timeframe ? fromVelaTimeframe(market.timeframe) : undefined;
  if (tf) saveTimeframe(tf);
  await library.put(layouts.current());
  refreshLabel();
}

/** Shows a newer version of the open layout (from another device); nothing is saved first. */
function replaceOpen(layout: Layout): void {
  const ws = workspace;
  if (!ws) return;
  for (const cell of ws.cells()) for (const h of cell.chart.indicators()) if (h.nativeType === undefined && h.language === 'pine') h.remove();
  layouts.open(layout);
  ws.applyState(layouts.document(layout) as unknown as ApplyState);
  const market = firstChart(layout.state);
  if (market?.symbol) saveSymbol(bareTicker(market.symbol));
  const tf = market?.timeframe ? fromVelaTimeframe(market.timeframe) : undefined;
  if (tf) saveTimeframe(tf);
  refreshLabel();
}

function firstChart(state: LayoutState): { symbol?: string; timeframe?: string } | undefined {
  const c: unknown = Array.isArray(state.charts) ? state.charts[0] : undefined;
  if (c === null || typeof c !== 'object') return undefined;
  const { symbol, timeframe } = c as Record<string, unknown>;
  return { ...(typeof symbol === 'string' ? { symbol } : {}), ...(typeof timeframe === 'string' ? { timeframe } : {}) };
}

/** A fresh chart: the default market, volume only, no drawings or scripts; the look stays. */
function blankState(): LayoutState {
  const state = workspace!.getState() as unknown as LayoutState;
  const charts = Array.isArray(state.charts) ? state.charts : [];
  const c = (charts[0] ?? {}) as Record<string, unknown>;
  const drawings = c.drawings !== null && typeof c.drawings === 'object' ? { ...(c.drawings as object), drawings: [] } : undefined;
  return {
    version: 1,
    layout: '1',
    charts: [
      {
        id: typeof c.id === 'string' ? c.id : 'c1',
        symbol: chartSymbol(DEFAULT_SYMBOL),
        timeframe: toVelaTimeframe(DEFAULT_TIMEFRAME),
        ...(c.rendererConfig ? { rendererConfig: c.rendererConfig } : {}),
        ...(drawings ? { drawings } : {}),
        indicators: { manifest: [], natives: ['volume'] },
      },
    ],
  };
}

/** Asks for a name. Resolves with it, or undefined when cancelled. */
async function rename(ctx: WidgetContext): Promise<void> {
  const name = await askText(ctx.host, t(M.layoutRenameTitle), displayName(layouts.current().name), t(M.layoutRename), t(M.layoutName));
  if (!name) return;
  layouts.rename(name);
  await library.put(layouts.current());
  refreshLabel();
}

async function copy(ctx: WidgetContext): Promise<void> {
  await saveNow();
  const name = await askText(ctx.host, t(M.layoutCopyTitle), await library.freeName(t(M.layoutCopyName, { name: displayName(layouts.current().name) })), t(M.layoutCopy), t(M.layoutName));
  if (!name) return;
  const cur = layouts.current();
  // The chart stays as it is; from now on it saves into the copy.
  layouts.open({ ...cur, id: crypto.randomUUID(), name, updatedAt: Date.now() });
  await library.put(layouts.current());
  refreshLabel();
  ctx.toast(t(M.layoutNowEditing, { name }), 'info');
}

async function create(ctx: WidgetContext): Promise<void> {
  const name = await askText(ctx.host, t(M.layoutNewTitle), await library.freeName(t(M.layoutUnnamed)), t(M.create), t(M.layoutName));
  if (!name) return;
  await switchTo({ ...layouts.blank(name), state: blankState() });
}

function download(layout: Layout): void {
  const url = URL.createObjectURL(new Blob([layoutFile(layout)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${layout.name.replace(/[^\p{L}\p{N} _-]+/gu, '_')}.ulgen-layout.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

async function exportCurrent(): Promise<void> {
  await saveNow();
  download(layouts.current());
}

function importFile(ctx: WidgetContext): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    if (file.size > MAX_LAYOUT_FILE_BYTES) {
      ctx.toast(t(M.layoutFileTooLarge), 'error');
      return;
    }
    const r = parseLayoutFile(await file.text());
    if (!r.ok) {
      ctx.toast(t(FILE_ERROR[r.error]), 'error');
      return;
    }
    // Always a new layout: an import never overwrites one the user has.
    const layout: Layout = { ...r.layout, id: crypto.randomUUID(), name: await library.freeName(r.layout.name), updatedAt: Date.now() };
    await library.put(layout);
    await switchTo(layout);
    ctx.toast(t(M.layoutImported, { name: layout.name }), 'success');
  };
  input.click();
}

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** The saved layouts: search, open, delete. */
async function openList(ctx: WidgetContext): Promise<void> {
  await saveNow();
  const body = document.createElement('div');
  body.className = 'ulgen-ll';
  const search = document.createElement('input');
  search.placeholder = t(M.layoutSearch);
  search.spellcheck = false;
  search.setAttribute('aria-label', t(M.layoutSearchLabel));
  const list = document.createElement('div');
  list.className = 'ulgen-ll-list';
  body.append(search, list);
  const dialog = new Dialog({
    host: ctx.host,
    title: t(M.layoutOpenTitle),
    align: 'center',
    content: body,
    initialFocusEl: () => search,
    onOpenChange: (open) => {
      if (!open) dialog.destroy();
    },
  });
  const render = async (): Promise<void> => {
    const q = search.value.trim().toLowerCase();
    const all = (await library.list()).filter((l) => !q || l.name.toLowerCase().includes(q));
    const openId = layouts.current().id;
    list.replaceChildren(
      ...all.map((l) => {
        const row = document.createElement('div');
        row.className = 'ulgen-ll-row';
        if (l.id === openId) row.dataset.open = '';
        const main = document.createElement('button');
        main.type = 'button';
        main.className = 'ulgen-ll-main';
        const name = document.createElement('span');
        name.className = 'ulgen-ll-name';
        name.textContent = l.name;
        const meta = document.createElement('span');
        meta.className = 'ulgen-ll-meta';
        meta.textContent = [layoutMarket(l), dateFormat.format(l.updatedAt), l.id === openId ? 'open' : ''].filter(Boolean).join(' · ');
        main.append(name, meta);
        main.onclick = () => {
          dialog.destroy();
          if (l.id !== openId) void switchTo(l);
        };
        row.append(main);
        if (l.id !== openId) {
          const del = document.createElement('button');
          del.type = 'button';
          del.className = 'ulgen-ll-del';
          del.textContent = '×';
          del.title = t(M.layoutDelete);
          del.setAttribute('aria-label', t(M.layoutDeleteNamed, { name: displayName(l.name) }));
          del.onclick = async () => {
            await library.remove(l.id);
            void render();
          };
          row.append(del);
        }
        return row;
      }),
    );
    if (all.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'ulgen-ll-empty';
      empty.textContent = t(q ? M.layoutNoMatch : M.layoutNone);
      list.append(empty);
    }
  };
  search.oninput = () => void render();
  await render();
  dialog.show();
}

type MenuId = 'save' | 'rename' | 'copy' | 'new' | 'open' | 'export' | 'import';

function registerAction(): void {
  registerWidgetAction({
    id: LAYOUT_ACTION,
    target: 'topbar',
    label: displayName(layouts.current().name),
    icon: 'ulgen-layout',
    run: (ctx) => {
      const run: Record<MenuId, () => void> = {
        save: () => void saveNow().then(() => ctx.toast(t(M.layoutSaved), 'success')),
        rename: () => void rename(ctx),
        copy: () => void copy(ctx),
        new: () => void create(ctx),
        open: () => void openList(ctx),
        export: () => void exportCurrent(),
        import: () => importFile(ctx),
      };
      menu?.destroy();
      menu = new DropdownMenu({
        host: ctx.host,
        side: 'bottom',
        align: 'end',
        items: [
          { id: 'save', label: t(M.layoutMenuSave), hint: 'Ctrl+S' },
          { id: 'rename', label: t(M.layoutMenuRename) },
          { id: 'copy', label: t(M.layoutMenuCopy) },
          { id: 'new', label: t(M.layoutMenuNew), separatorBefore: true },
          { id: 'open', label: t(M.layoutMenuOpen) },
          { id: 'export', label: t(M.layoutMenuExport), separatorBefore: true },
          { id: 'import', label: t(M.layoutMenuImport) },
        ],
        onSelect: (id) => run[id as MenuId]?.(),
      });
      const trigger = ctx.host.querySelector<HTMLElement>(`[data-action-id="${LAYOUT_ACTION}"]`);
      if (trigger) menu.openAt(trigger.getBoundingClientRect());
      else menu.open();
    },
  });
}

export function registerLayoutMenu(): void {
  registerIcon('ulgen-layout', LAYOUT_ICON);
  registerAction();
}

/** Binds the menu to the workspace: Ctrl+S, the library mirror. Returns the unbinding. */
export function bindLayouts(ws: VelaWorkspace): () => void {
  workspace = ws;
  mirror();
  // The open layout is in the library from the first visit on (read once the chart is up).
  void afterFirstPaint()
    .then(() => library.get(layouts.current().id))
    .then((l) => {
      if (!l) void library.put(layouts.current());
    });
  sync ??= new LayoutSync({
    library,
    api: httpLayoutApi,
    loggedIn: () => accountUser() != null,
    current: () => layouts.current(),
    applyOpen: replaceOpen,
    adoptOpen: (copy) => {
      layouts.open(copy);
      refreshLabel();
    },
    notify: (m) => workspace?.toast(m, 'info'),
  });
  const offAccount = onAccountChange(() => void sync?.pull());
  const onVisible = (): void => {
    if (document.visibilityState === 'visible') void sync?.pull();
  };
  document.addEventListener('visibilitychange', onVisible);
  const save = (): void => void saveNow().then(() => ws.toast(t(M.layoutSaved), 'success'));
  // Vela's keymap sees keys only while the chart has focus; Ctrl+S must work anywhere on
  // the page and never open the browser's "save page" dialog. Caught first (capture on
  // window) and stopped, so the keymap entry below only lists it in the shortcuts panel.
  const onKey = (e: KeyboardEvent): void => {
    if (e.key.toLowerCase() !== 's' || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
    e.preventDefault();
    e.stopPropagation();
    save();
  };
  addEventListener('keydown', onKey, true);
  const offKey = ws.keymap.register({ id: 'layout.save', keys: 'mod+s', label: M.layoutMenuSave, category: M.layoutsCategory, run: save });
  const offLang = onLangChange(refreshLabel); // "Unnamed" reads in the new language
  return () => {
    offLang();
    removeEventListener('keydown', onKey, true);
    document.removeEventListener('visibilitychange', onVisible);
    offAccount();
    offKey();
  };
}
