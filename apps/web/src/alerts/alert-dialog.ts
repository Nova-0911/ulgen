// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  ALERT_CONDITIONS,
  ALERT_FREQUENCIES,
  ALERT_SOUNDS,
  type AlertCondition,
  type AlertFrequency,
  type AlertSound,
  type Alert,
  INDICATOR_FREQUENCIES,
  INDICATOR_TRIGGERS,
  type IndicatorTrigger,
  type IndicatorType,
  MA_TYPES,
  type MaSpec,
  indicatorAlertSchema,
  isIndicatorAlert,
  priceAlertSchema,
} from '@ulgen/alerts';
import { TIMEFRAMES, type Timeframe } from '@ulgen/core';
import type { SymbolMeta } from '@ulgen/exchanges';
import { Dialog } from '@luxalgo/vela/ui';
import type { TickerBoard } from '../feed/tickers.ts';
import { EXPIRY_CHOICES, describeRule, labels, suggestCondition } from './describe.ts';
import { M } from '../i18n/messages.ts';
import { numberInput, readNumber } from '../ui/number-input.ts';
import { t } from '../i18n/t.ts';
import { playSound, requestNotifications } from './deliver.ts';
import { newAlertId, useAlerts } from './store.ts';
import { accountUser } from '../account/register.ts';
import type { MessageKey } from '../i18n/dom.ts';
import './indicator.css';
import { INDICATOR_NAME, INDICATOR_TYPES, NUM_FIELDS, type NumField, buildRule, conditionsFor, defaultFields, fieldsOf } from './indicator-form.ts';

export interface AlertDialogInit {
  /** Bare ticker. */
  readonly symbol: string;
  /** The level to start from (a clicked price, a line); else the last price. */
  readonly price?: number;
  /** The chart's timeframe, for "once per bar". */
  readonly timeframe?: Timeframe;
  /** Edit this alert instead of creating one. */
  readonly edit?: Alert;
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

const NUM_LABEL: Readonly<Record<NumField, MessageKey>> = {
  length: 'numLength',
  level: 'numLevel',
  kLength: 'numKLength',
  kSmoothing: 'numKSmoothing',
  dLength: 'numDLength',
  fast: 'numFast',
  slow: 'numSlow',
  signal: 'numSignal',
  fastLen: 'numFastLen',
  slowLen: 'numSlowLen',
  maLen: 'numMaLen',
};

/** Opens the create (or edit) alert dialog. One at a time. */
export function openAlertDialog(deps: AlertDialogDeps, init: AlertDialogInit): void {
  closeOpen?.();
  const editAny = init.edit;
  const editInd = editAny && isIndicatorAlert(editAny) ? editAny : undefined;
  const edit = editAny && !isIndicatorAlert(editAny) ? editAny : undefined;
  const key = Symbol('alert-dialog');
  let meta: ReadonlyMap<string, SymbolMeta> = new Map();
  let priceTouched = edit !== undefined || init.price !== undefined;
  /** The user picked a condition: suggestions never override it. */
  let conditionTouched = edit !== undefined;
  let release: (() => void) | undefined;

  const symbol = document.createElement('input');
  symbol.value = editAny?.symbol ?? init.symbol;
  symbol.spellcheck = false;
  symbol.autocomplete = 'off';
  const text = labels();
  const condition = select<AlertCondition>(ALERT_CONDITIONS, (c) => text.condition[c], edit?.condition ?? 'crosses');
  const price = numberInput();
  const startPrice = edit?.price ?? init.price;
  if (startPrice !== undefined) price.value = String(startPrice);
  const frequency = select<AlertFrequency>(ALERT_FREQUENCIES, (f) => text.frequency[f], edit?.frequency ?? 'once');
  const barTf = select<string>(TIMEFRAMES, (t) => t, edit?.barTimeframe ?? init.timeframe ?? '1m');
  const expiryChoices = [
    ...(editAny?.expiresAt ? [{ id: 'keep', label: t(M.expiryKeep, { time: new Date(editAny.expiresAt).toLocaleString() }), ms: null }] : []),
    ...EXPIRY_CHOICES.map((c) => ({ ...c, label: t(c.label) })),
  ];
  const expiry = select<string>(expiryChoices.map((c) => c.id), (id) => expiryChoices.find((c) => c.id === id)!.label, editAny?.expiresAt ? 'keep' : 'never');

  // ---- indicator alerts (server only: an account is needed) -------------------------
  const signedIn = accountUser() !== undefined;
  const kind = select<'price' | 'indicator'>(['price', 'indicator'], (k) => t(k === 'price' ? M.kindPrice : signedIn || editInd ? M.kindIndicator : M.kindNeedsAccount), editInd ? 'indicator' : 'price');
  if (!signedIn && !editInd) kind.options[1]!.disabled = true;
  let ind = editInd ? fieldsOf(editInd.rule) : defaultFields();
  const indType = select<IndicatorType>(INDICATOR_TYPES, (x) => INDICATOR_NAME[x], ind.type);
  const indTf = select<string>(TIMEFRAMES, (x) => x, editInd?.timeframe ?? init.timeframe ?? '5m');
  const indNums = document.createElement('div');
  indNums.className = 'ulgen-af-nums';
  const indLine = select<'k' | 'd'>(['k', 'd'], (x) => `%${x.toUpperCase()}`, ind.line);
  const maSel = (v: MaSpec['ma']) => select<MaSpec['ma']>(MA_TYPES, (x) => x.toUpperCase(), v);
  const fastMa = maSel(ind.fastMa);
  const slowMa = maSel(ind.slowMa);
  const oneMa = maSel(ind.ma);
  const indCondition = document.createElement('select');
  const indTrigger = select<IndicatorTrigger>(INDICATOR_TRIGGERS, (x) => t(x === 'close' ? M.triggerClose : M.triggerIntrabar), editInd?.trigger ?? 'close');
  const indFrequency = select<string>(INDICATOR_FREQUENCIES, (f) => text.frequency[f as AlertFrequency], editInd?.frequency ?? 'once-per-bar');
  const lineRow = field(t(M.fieldLine), indLine);
  const fastMaRow = field(t(M.fieldFastMa), fastMa);
  const slowMaRow = field(t(M.fieldSlowMa), slowMa);
  const oneMaRow = field(t(M.fieldMaType), oneMa);
  const numInputs = new Map<NumField, HTMLInputElement>();
  const readInd = () => ({
    ...ind,
    type: indType.value as IndicatorType,
    nums: Object.fromEntries([...numInputs].map(([k, el]) => [k, readNumber(el.value)])),
    line: indLine.value as 'k' | 'd',
    fastMa: fastMa.value as MaSpec['ma'],
    slowMa: slowMa.value as MaSpec['ma'],
    ma: oneMa.value as MaSpec['ma'],
    condition: indCondition.value as AlertCondition,
  });
  /** Rebuilds the fields an indicator asks for, keeping what fits from the previous one. */
  const layoutIndicator = (): void => {
    const type = indType.value as IndicatorType;
    if (type !== ind.type) ind = { ...defaultFields(type), condition: conditionsFor(type).includes(ind.condition) ? ind.condition : defaultFields(type).condition };
    numInputs.clear();
    indNums.replaceChildren(
      ...NUM_FIELDS[type].map(([k, d]) => {
        const el = numberInput();
        el.value = String(ind.nums[k] ?? d);
        numInputs.set(k, el);
        return field(t(M[NUM_LABEL[k]]), el);
      }),
    );
    indCondition.replaceChildren(...conditionsFor(type).map((c) => new Option(text.condition[c], c, false, c === ind.condition)));
    lineRow.hidden = type !== 'stoch';
    fastMaRow.hidden = slowMaRow.hidden = type !== 'ma-cross';
    oneMaRow.hidden = type !== 'price-ma';
  };
  indType.onchange = () => {
    ind = readInd();
    layoutIndicator();
  };
  layoutIndicator();
  const indBox = document.createElement('div');
  indBox.className = 'ulgen-af-ind';
  const indHint = document.createElement('div');
  indHint.className = 'ulgen-af-hint';
  indHint.textContent = t(M.dialogIndicatorHint);
  indBox.append(
    field(t(M.fieldIndicator), indType),
    field(t(M.fieldTimeframe), indTf),
    indNums,
    lineRow,
    fastMaRow,
    slowMaRow,
    oneMaRow,
    field(t(M.fieldCondition), indCondition),
    field(t(M.fieldCheck), indTrigger),
    field(t(M.fieldTrigger), indFrequency),
    indHint,
  );
  const message = document.createElement('textarea');
  message.rows = 2;
  message.maxLength = 500;
  message.value = editAny?.message ?? '';
  const sound = select<AlertSound>(ALERT_SOUNDS, (s) => text.sound[s], editAny?.sound ?? 'chime');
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
    const p = readNumber(price.value);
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
    if (!conditionTouched) condition.value = suggestCondition(readNumber(price.value), last);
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
    const expiresAt = choice?.id === 'keep' ? editAny?.expiresAt : choice?.ms ? Date.now() + choice.ms : undefined;
    if (kind.value === 'indicator') {
      const parsed = indicatorAlertSchema.safeParse({
        id: editInd?.id ?? newAlertId(),
        kind: 'indicator',
        symbol: s,
        timeframe: indTf.value,
        rule: buildRule(readInd()),
        trigger: indTrigger.value,
        frequency: indFrequency.value,
        ...(expiresAt !== undefined ? { expiresAt } : {}),
        ...(message.value.trim() ? { message: message.value.trim() } : {}),
        sound: sound.value,
        createdAt: editInd?.createdAt ?? Date.now(),
        status: 'active',
      });
      if (!parsed.success) {
        error.textContent = t(M.dialogIndicatorInvalid);
        return;
      }
      const store = useAlerts.getState();
      if (editAny) store.replace(parsed.data);
      else store.add(parsed.data);
      finish();
      return;
    }
    const draft = {
      id: edit?.id ?? newAlertId(),
      symbol: s,
      condition: condition.value,
      price: readNumber(price.value),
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
    if (editAny) store.replace(parsed.data);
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
  submit.textContent = t(editAny ? M.save : M.create);
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.textContent = t(M.cancel);
  const actions = document.createElement('div');
  actions.className = 'ulgen-af-actions';
  actions.append(cancel, submit);
  const priceRows = [field(t(M.fieldCondition), condition), field(t(M.fieldPrice), price), field(t(M.fieldTrigger), frequency), barRow];
  const syncKind = (): void => {
    const indicator = kind.value === 'indicator';
    for (const r of priceRows) r.hidden = indicator;
    if (!indicator) syncBarRow();
    indBox.hidden = !indicator;
    hint.hidden = indicator;
    error.textContent = '';
  };
  kind.onchange = syncKind;
  body.append(
    field(t(M.fieldSymbol), symbol),
    field(t(M.fieldKind), kind),
    ...priceRows,
    indBox,
    field(t(M.fieldExpires), expiry),
    field(t(M.fieldMessage), message),
    field(t(M.fieldSound), soundBox),
    error,
    hint,
    actions,
  );

  const dialog = new Dialog({
    host: deps.host,
    title: editAny ? t(M.dialogEditTitle, { symbol: editAny.symbol }) : t(M.dialogCreateTitle, { symbol: init.symbol }),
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
  syncKind();
  dialog.show();
}
