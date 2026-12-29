import type { Project, Rev } from "./model";
import {
  currencyCodes,
  isCurrency,
  type Currency,
  type RegionalSettings,
} from "./region";

type Rates = Record<Currency, number>;
export type Exchange = {
  // Prices entered before the first conversion have no per-row currency.
  original: Currency;
  from: Currency;
  to: Currency;
  checkedAt: string;
  rates: Rates;
};

export function validExchange(
  value: unknown,
  target: Currency | undefined,
): value is Exchange {
  const x = value as Exchange;
  return (
    !!x &&
    isCurrency(x.original) &&
    isCurrency(x.from) &&
    isCurrency(x.to) &&
    x.to === target &&
    typeof x.checkedAt === "string" &&
    Number.isFinite(Date.parse(x.checkedAt)) &&
    x.rates?.USD === 1 &&
    currencyCodes.every((code) => {
      const rate = x.rates[code];
      const factor = x.rates[x.to] / rate;
      return (
        Number.isFinite(rate) &&
        rate > 0 &&
        Number.isFinite(factor) &&
        factor > 0
      );
    })
  );
}

export function needsExchange(project: Project) {
  return (
    !!project.exchange ||
    project.revs.some(
      (rev) =>
        rev.rates.some((row) => !!row.rate) ||
        rev.items.some((item) => !!item.labourRate),
    ) ||
    !!project.presets?.some((preset) => !!preset.settings.labourRate)
  );
}

// One public request per change. No account, drawing or price data leaves the browser.
export async function changeCurrency(
  project: Project,
  settings: RegionalSettings,
  signal: AbortSignal,
) {
  const from = project.regionalSettings?.currency ?? "PKR";
  const to = settings.currency;
  const next = { ...project, regionalSettings: settings };
  if (from === to || !needsExchange(project)) return next;
  const response = await fetch(
    "https://api.coinbase.com/v2/exchange-rates?currency=USD",
    {
      signal,
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
    },
  );
  if (!response.ok) throw Error("Exchange rates unavailable.");
  const { data } = await response.json();
  if (data?.currency !== "USD") throw Error("Unexpected exchange rate base.");
  const rates = { USD: 1 } as Rates;
  for (const currency of currencyCodes) {
    if (currency === "USD") continue;
    const price = data.rates?.[currency];
    if (typeof price !== "number" && typeof price !== "string")
      throw Error("Missing exchange rate.");
    rates[currency] = Number(price);
  }
  const exchange = {
    original: project.exchange?.original ?? from,
    from,
    to,
    checkedAt: new Date().toISOString(),
    rates,
  };
  if (!validExchange(exchange, to)) throw Error("Invalid exchange rate.");
  next.exchange = exchange;
  // Reject an unusable quote before replacing the last good project.
  pricedProject(next);
  return next;
}

function converted(
  amount: number,
  currency: Currency | undefined,
  x: Exchange,
) {
  const source = currency ?? x.original;
  if (source === x.to || amount === 0) return amount;
  const result = amount * (x.rates[x.to] / x.rates[source]);
  if (!Number.isFinite(result) || result <= 0)
    throw Error("Cannot convert this price.");
  // Round only the final line amounts. Unit conversion may still follow.
  return result;
}

export function exchangeNote(x: Exchange) {
  const quote = (source: Currency) => {
    const ratio = converted(1, source, x).toLocaleString("en-GB", {
      maximumSignificantDigits: 9,
    });
    return `1 ${source} = ${ratio} ${x.to}`;
  };
  return (
    quote(x.from) +
    (x.original !== x.from && x.original !== x.to
      ? " · " + quote(x.original)
      : "") +
    " · Coinbase · " +
    new Date(x.checkedAt).toISOString().slice(0, 16).replace("T", " ") +
    " UTC"
  );
}

type Labour = { labourRate?: number; labourCurrency?: Currency };

function priceLabour<T extends Labour>(item: T, x: Exchange): T {
  if (item.labourRate == null || item.labourCurrency === x.to) return item;
  return {
    ...item,
    labourRate: converted(item.labourRate, item.labourCurrency, x),
    labourCurrency: x.to,
  };
}

// One saved quote prices both sides of a comparison, including standalone exports.
export function pricedRevision(rev: Rev, x?: Exchange): Rev {
  if (!x) return rev;
  return {
    ...rev,
    rates: rev.rates.map((row) =>
      row.rate == null || row.rateCurrency === x.to
        ? row
        : {
            ...row,
            rate: converted(row.rate, row.rateCurrency, x),
            rateCurrency: x.to,
          },
    ),
    items: rev.items.map((item) => priceLabour(item, x)),
  };
}

export function pricedProject(project: Project): Project {
  const x = project.exchange;
  if (!x) return project;
  return {
    ...project,
    revs: project.revs.map((rev) => pricedRevision(rev, x)),
    presets: project.presets?.map((preset) => ({
      ...preset,
      settings: priceLabour(preset.settings, x),
    })),
  };
}

// Only prices the user changed acquire the displayed currency. Geometry edits,
// rate descriptions and approvals must not turn a converted view into new prices.
export function storeEdits(
  stored: Project,
  view: Project,
  edited: Project,
  revId: string,
) {
  const x = stored.exchange;
  if (!x) return edited;
  const raw = stored.revs.find((r) => r.id === revId)!;
  const visible = view.revs.find((r) => r.id === revId)!;
  const next = edited.revs.find((r) => r.id === revId)!;
  if (raw.frozen) throw Error("Approved revisions are locked.");
  const rateIndexes = new Map(raw.rates.map((row, i) => [row.code, i]));
  const rates = next.rates.map((row) => {
    const i = rateIndexes.get(row.code);
    if (
      i !== undefined &&
      row.rate === visible.rates[i].rate &&
      row.unit === visible.rates[i].unit
    ) {
      return {
        ...row,
        rate: raw.rates[i].rate,
        rateCurrency: raw.rates[i].rateCurrency,
      };
    }
    return { ...row, rateCurrency: x.to };
  });
  const saveLabour = <T extends Labour>(
    row: T,
    previous?: Labour,
    shown?: Labour,
  ): T => {
    if (row.labourRate == null) return row;
    if (previous && shown && row.labourRate === shown.labourRate)
      return {
        ...row,
        labourRate: previous.labourRate,
        labourCurrency: previous.labourCurrency,
      };
    return { ...row, labourCurrency: x.to };
  };
  const itemIndexes = new Map(raw.items.map((item, i) => [item.id, i]));
  const items = next.items.map((item) => {
    const i = itemIndexes.get(item.id);
    return saveLabour(
      item,
      i == null ? undefined : raw.items[i],
      i == null ? undefined : visible.items[i],
    );
  });
  const presets = edited.presets?.map((preset) => {
    const i = stored.presets?.findIndex((v) => v.name === preset.name) ?? -1;
    return {
      ...preset,
      settings: saveLabour(
        preset.settings,
        stored.presets?.[i]?.settings,
        view.presets?.[i]?.settings,
      ),
    };
  });
  return {
    ...edited,
    presets,
    revs: stored.revs.map((r) =>
      r.id === revId ? { ...next, rates, items } : r,
    ),
  };
}
