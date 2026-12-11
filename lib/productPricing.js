// lib/productPricing.js
// Every quantity-based price in the app is worked out here, so the product
// page, the cart and the partner rate list can never quote different amounts.
//
// How the admin forms store a price:
//  - basePrice / salePrice is the total for one batch of minOrderQty units.
//  - a pricing tier's pricePerUnit is the total for that tier's own minQty.
//  - an attribute option's priceModifier is charged once per batch; when one
//    of the option's own qty tiers matches, that tier's price is added once
//    as it is (not multiplied by the number of batches).
//  - a city price is a flat surcharge added once, whatever the quantity.

import { getCityExtraCharge } from "@/lib/resolveProductPrice";

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const toNumber = (value, fallback = 0) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

// One batch is the minimum order quantity: the unit the base price and every
// attribute charge are quoted against.
export const batchSize = (product) => {
  const min = toNumber(product?.minOrderQty, 1);
  return min > 0 ? min : 1;
};

// The quantity a buyer is actually charged for; below the minimum order
// quantity the minimum applies.
export const chargeableQty = (product, quantity) => {
  const min = batchSize(product);
  const qty = toNumber(quantity, min);
  return qty < min ? min : qty;
};

// Price of the goods alone, before any choice is made. A quantity qualifies for
// the highest slab it reaches — never a bigger slab it has not reached, which
// would hand out a bulk rate early and could make a larger order cost less.
export const goodsTotal = (product, quantity) => {
  const min = batchSize(product);
  const sale = product?.salePrice != null ? toNumber(product.salePrice) : 0;
  const baseTotal = sale > 0 ? sale : toNumber(product?.basePrice);

  const slabs = [
    { minQty: min, totalPrice: baseTotal },
    ...(product?.pricingTiers || []).map((t) => ({
      minQty: toNumber(t.minQty),
      totalPrice: toNumber(t.pricePerUnit),
    })),
  ]
    .filter((t) => t.minQty > 0)
    .sort((a, b) => a.minQty - b.minQty);

  if (!slabs.length) return 0;

  const qty = toNumber(quantity, min);
  let matched = slabs[0];
  for (const slab of slabs) {
    if (qty >= slab.minQty) matched = slab;
  }

  return round2(qty * (matched.totalPrice / matched.minQty));
};

// What one attribute option adds per batch at this quantity. An option may be
// priced differently in bulk, so its own tiers win wherever they apply.
export const optionExtraPerBatch = (option, quantity) => {
  const tier = matchedOptionTier(option, quantity);
  return tier ? tier.priceModifier : toNumber(option?.priceModifier);
};

// The highest qty tier of an option that this quantity reaches, or null.
export const matchedOptionTier = (option, quantity) => {
  const qty = toNumber(quantity);
  const tiers = (option?.pricingTiers || [])
    .map((t) => ({ minQty: toNumber(t.minQty), priceModifier: toNumber(t.priceModifier) }))
    .filter((t) => t.minQty > 0 && t.minQty <= qty)
    .sort((a, b) => b.minQty - a.minQty);
  return tiers.length ? tiers[0] : null;
};

// What one attribute option adds to the whole line. A matched qty tier price
// is the amount for that quantity and is added as it is, never multiplied by
// the number of batches. With no tier matched, the option's own
// priceModifier is charged once per batch.
export const optionCharge = (option, quantity, batches = 1) => {
  const tier = matchedOptionTier(option, quantity);
  if (tier) return tier.priceModifier;
  return toNumber(option?.priceModifier) * toNumber(batches, 1);
};

// A measured attribute is sold by area or length: the buyer types how much
// they need and the rate turns it into money. The figure is held inside the
// range the admin set, so neither screen can quote an amount the other would
// refuse.
export const clampMeasure = (attr, value) => {
  const rules = attr?.measureRules || {};
  const min = toNumber(rules.min, 0);
  const max = toNumber(rules.max, 0);

  let amount = toNumber(value, 0);
  if (amount < 0) amount = 0;
  if (min > 0 && amount > 0 && amount < min) amount = min;
  if (max > 0 && amount > max) amount = max;

  return round2(amount);
};

// The rate that applies at a given figure. The admin may set rate bands —
// 1-1000 sqft at one rate, 1001-2000 at another — and the band the figure
// falls in wins; with no band matching, the attribute's own rate applies.
export const measureRateAt = (attr, amount) => {
  const rules = attr?.measureRules || {};
  const figure = toNumber(amount, 0);

  const band = (Array.isArray(rules.slabs) ? rules.slabs : []).find((slab) => {
    const from = toNumber(slab?.from, 0);
    const to = toNumber(slab?.to, 0);
    if (figure < from) return false;
    return to <= 0 || figure <= to;
  });

  if (band) return toNumber(band.ratePerUnit, 0);
  return toNumber(rules.ratePerUnit, 0);
};

// What one measured attribute adds per batch at the figure the buyer typed.
export const measureExtra = (attr, value) => {
  const amount = clampMeasure(attr, value);
  return round2(amount * measureRateAt(attr, amount));
};

// Everything the buyer's choices add to the whole line. Text and upload
// choices carry no price; a number choice is charged at the number typed per
// batch, a measured choice per batch, and a select or checkbox option through
// optionCharge (a matched qty tier is added once, as it is).
export const attributesExtra = (product, selectedAttrs, quantity, batches = 1) => {
  let extra = 0;

  (product?.attributes || []).forEach((attr) => {
    const chosen = selectedAttrs?.[attr?.name];
    if (chosen === undefined || chosen === null || chosen === "") return;

    if (attr.type === "select") {
      const option = (attr.values || []).find((v) => v.label === chosen);
      if (option) extra += optionCharge(option, quantity, batches);
      return;
    }

    if (attr.type === "checkbox") {
      (Array.isArray(chosen) ? chosen : []).forEach((label) => {
        const option = (attr.values || []).find((v) => v.label === label);
        if (option) extra += optionCharge(option, quantity, batches);
      });
      return;
    }

    if (attr.type === "number") {
      const typed = Number(chosen);
      if (Number.isFinite(typed)) extra += typed * batches;
      return;
    }

    if (attr.type === "measure") {
      extra += measureExtra(attr, chosen) * batches;
    }
  });

  return extra;
};

// Kept for any caller that still wants the per-batch figure.
export const attributesExtraPerBatch = (product, selectedAttrs, quantity) =>
  attributesExtra(product, selectedAttrs, quantity, 1);

// The one price every screen quotes: goods at this quantity, the chosen
// attributes for every batch, and the buyer's city surcharge once.
export const priceForQuantity = (product, quantity, options = {}) => {
  const { selectedAttrs = {}, city = "" } = options;

  const min = batchSize(product);
  const qty = chargeableQty(product, quantity);
  const batches = qty / min;

  const goods = goodsTotal(product, qty);
  const attributes = round2(attributesExtra(product, selectedAttrs, qty, batches));
  const cityCharge = round2(getCityExtraCharge(product, city));
  const total = round2(goods + attributes + cityCharge);

  return {
    quantity: qty,
    batches,
    goods,
    attributes,
    cityCharge,
    total,
    // What the cart stores, so a line's subtotal is unit price times quantity
    unitPrice: qty > 0 ? total / qty : total,
  };
};
