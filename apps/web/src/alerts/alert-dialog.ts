// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  ALERT_CONDITIONS,
  ALERT_FREQUENCIES,
  ALERT_SOUNDS,
  type AlertCondition,
  type AlertFrequency,
  type AlertSound,
  type PriceAlert,
  priceAlertSchema,
} from '@ulgen/alerts';
import { TIMEFRAMES, type Timeframe } from '@ulgen/core';
import type { SymbolMeta } from '@ulgen/exchanges';
import { Dialog } from '@luxalgo/vela/ui';
import type { TickerBoard } from '../feed/tickers.ts';
import { EXPIRY_CHOICES, describeRule, labels, suggestCondition } from './describe.ts';
import { M } from '../i18n/messages.ts';
import { t } from '../i18n/t.ts';
import { playSound, requestNotifications } from './deliver.ts';
import { newAlertId, useAlerts } from './store.ts';

export interface AlertDialogInit {
  /** Bare ticker. */
  readonly symbol: string;
  /** The level to start from (a clicked price, a line); else the last price. */
  readonly price?: number;
  /** The chart's timeframe, for "once per bar". */
  readonly timeframe?: Timeframe;
  /** Edit this alert instead of creating one. */
  readonly edit?: PriceAlert;
}

export interface AlertDialogDeps {
  readonly host: HTMLElement;
  readonly tickers: TickerBoard;
  readonly symbols: () => Promise<ReadonlyMap<string, SymbolMeta>>;
}

let open: Dialog | undefined;
let closeOpen: (() => void) | undefined;

function field(label: string, control: HTMLElement): HTMLLabelElement {
  const row = document.createElement('label');
  row.className = 'ulgen-af-row';
  const span = document.createElement('span');
  span.textContent = label;
  row.append(span, control);
  return row;
}

function select<T extends string>(values: readonly T[], labels: (v: T) => string, value: T): HTMLSelectElement {
  const s = document.createElement('select');
  for (const v of values) s.add(new Option(labels(v), v, false, v === value));
  return s;
}

/** Opens the create (or edit) alert dialog. One at a time. */
export function openAlertDialog(deps: AlertDialogDeps, init: AlertDialogInit): void {
  closeOpen?.();
  const edit = init.edit;
  const key = Symbol('alert-dialog');
  let meta: ReadonlyMap<string, SymbolMeta> = new Map();
  let priceTouched = edit !== undefined || init.price !== undefined;
  /** The user picked a condition: suggestions never override it. */
  let conditionTouched = edit !== undefined;
  let release: (() => void) | undefined;

  const symbol = document.createElement('input');
  symbol.value = edit?.symbol ?? init.symbol;
  symbol.spellcheck = false;
  symbol.autocomplete = 'off';
  const text = labels();
  const condition = select<AlertCondition>(ALERT_CONDITIONS, (c) => text.condition[c], edit?.condition ?? 'crosses');
  const price = document.createElement('input');
  price.type = 'number';
  price.step = 'any';
  price.min = '0';
  const startPrice = edit?.price ?? init.price;
  if (startPrice !== undefined) price.value = String(startPrice);
  const frequency = select<AlertFrequency>(ALERT_FREQUENCIES, (f) => text.frequency[f], edit?.frequency ?? 'once');
  const barTf = select<string>(TIMEFRAMES, (t) => t, edit?.barTimeframe ?? init.timeframe ?? '1m');
  const expiryChoices = [
    ...(edit?.expiresAt ? [{ id: 'keep', label: t(M.expiryKeep, { time: new Date(edit.expiresAt).toLocaleString() }), ms: null }] : []),
    ...EXPIRY_CHOICES.map((c) => ({ ...c, label: t(c.label) })),
  ];
  const expiry = select<string>(expiryChoices.map((c) => c.id), (id) => expiryChoices.find((c) => c.id === id)!.label, edit?.expiresAt ? 'keep' : 'never');
  const message = document.createElement('textarea');
  message.rows = 2;
  message.maxLength = 500;
  message.value = edit?.message ?? '';
  const sound = select<AlertSound>(ALERT_SOUNDS, (s) => text.sound[s], edit?.sound ?? 'chime');
  const preview = document.createElement('button');
  preview.type = 'button';
  preview.className = 'ulgen-af-preview';
  preview.textContent = '▶';
  preview.title = t(M.dialogPlay);
  preview.onclick = () => playSound(sound.value as AlertSound);
  const soundBox = document.createElement('div');
  soundBox.className = 'ulgen-af-inline';
  soundBox.append(sound, preview);
  const error = document.createElement('div');
  error.className = 'ulgen-af-error';
  error.setAttribute('role', 'alert');
  const hint = document.createElement('div');
  hint.className = 'ulgen-af-hint';
  hint.textContent = t(M.dialogHint);

  const barRow = field(t(M.dialogBar), barTf);
  const syncBarRow = (): void => {
    barRow.hidden = frequency.value !== 'once-per-bar';
  };
  frequency.onchange = syncBarRow;
  syncBarRow();

  const ticker = (): string => symbol.value.trim().toUpperCase();
  const updatePlaceholder = (): void => {
    const p = Number(price.value);
    message.placeholder = Number.isFinite(p) && p > 0
      ? describeRule({ symbol: ticker(), condition: condition.value as AlertCondition, price: p }, meta.get(ticker())?.priceDecimals)
      : t(M.dialogMessageOptional);
  };
  // The last price fills the level (and suggests the side) until the user types one.
  const fillFromTicker = (): void => {
    const t = deps.tickers.get(ticker());
    if (!t) return;
    if (!priceTouched) price.value = String(t.last);
    suggest(t.last);
    updatePlaceholder();
  };
  /** Above the last price ⇒ crossing up, below ⇒ crossing down, until the user picks. */
  function suggest(last: number | undefined): void {
    if (!conditionTouched) condition.value = suggestCondition(Number(price.value), last);
  }
  const watchSymbol = (): void => {
    release?.();
    release = /^[A-Z0-9]{2,32}$/.test(ticker()) ? deps.tickers.want([ticker()], key) : undefined;
    fillFromTicker();
  };
  const offTickers = deps.tickers.onUpdate((rows) => {
    if (rows.some((r) => r.symbol === ticker())) fillFromTicker();
  });
  symbol.oninput = () => {
    watchSymbol();
    updatePlaceholder();
  };
  price.oninput = () => {
    priceTouched = true;
    suggest(deps.tickers.get(ticker())?.last);
    updatePlaceholder();
  };
  condition.onchange = () => {
    conditionTouched = true;
    updatePlaceholder();
  };
  void deps.symbols().then(
    (m) => {
      meta = m;
      updatePlaceholder();
    },
    () => {},
  );

  const save = (): void => {
    const s = ticker();
    if (meta.size > 0 && !meta.has(s)) {
      error.textContent = t(M.dialogUnknownSymbol, { symbol: s || t(M.dialogEmpty) });
      return;
    }
    const choice = expiryChoices.find((c) => c.id === expiry.value);
    const expiresAt = choice?.id === 'keep' ? edit?.expiresAt : choice?.ms ? Date.now() + choice.ms : undefined;
    const draft = {
      id: edit?.id ?? newAlertId(),
      symbol: s,
      condition: condition.value,
      price: Number(price.value),
      frequency: frequency.value,
      barTimeframe: barTf.value,
      ...(expiresAt !== undefined ? { expiresAt } : {}),
      ...(message.value.trim() ? { message: message.value.trim() } : {}),
      sound: sound.value,
      createdAt: edit?.createdAt ?? Date.now(),
      // Saving an alert (re)arms it.
      status: 'active',
    };
    const parsed = priceAlertSchema.safeParse(draft);
    if (!parsed.success) {
      error.textContent = t(!(draft.price > 0) ? M.dialogPriceAboveZero : M.dialogCheckFields);
      return;
    }
    const store = useAlerts.getState();
    if (edit) store.replace(parsed.data);
    else store.add(parsed.data);
    requestNotifications();
    finish();
  };

  const body = document.createElement('form');
  body.className = 'ulgen-af';
  body.onsubmit = (e) => {
    e.preventDefault();
    save();
  };
  const submit = document.createElement('button');
  submit.type = 'submit';
  submit.className = 'ulgen-af-primary';
  submit.textContent = t(edit ? M.save : M.create);
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.textContent = t(M.cancel);
  const actions = document.createElement('div');
  actions.className = 'ulgen-af-actions';
  actions.append(cancel, submit);
  body.append(
    field(t(M.fieldSymbol), symbol),
    field(t(M.fieldCondition), condition),
    field(t(M.fieldPrice), price),
    field(t(M.fieldTrigger), frequency),
    barRow,
    field(t(M.fieldExpires), expiry),
    field(t(M.fieldMessage), message),
    field(t(M.fieldSound), soundBox),
    error,
    hint,
    actions,
  );

  const dialog = new Dialog({
    host: deps.host,
    title: edit ? t(M.dialogEditTitle, { symbol: edit.symbol }) : t(M.dialogCreateTitle, { symbol: init.symbol }),
    align: 'center',
    content: body,
    initialFocusEl: () => price,
    onOpenChange: (isOpen) => {
      if (!isOpen) finish(); // the close button or Esc
    },
  });
  let closed = false;
  /** The one way out: stops the ticker, then removes the dialog (after its exit animation). */
  function finish(): void {
    if (closed) return;
    closed = true;
    offTickers();
    release?.();
    release = undefined;
    if (open === dialog) open = undefined;
    dialog.destroy();
  }
  cancel.onclick = finish;
  open = dialog;
  closeOpen = finish;
  watchSymbol();
  updatePlaceholder();
  dialog.show();
}
