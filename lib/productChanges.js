// lib/productChanges.js — works out which product fields an edit changed, for the activity log.
// Simple fields keep their old and new values; long text, images and option lists are only
// marked as changed so a log entry stays small.

const VALUE_FIELDS = [
  ["name", "Name"],
  ["slug", "Slug"],
  ["basePrice", "Base price"],
  ["salePrice", "Sale price"],
  ["stock", "Stock"],
  ["stockStatus", "Stock status"],
  ["minOrderQty", "Min order qty"],
  ["lowStockThreshold", "Low stock alert"],
  ["status", "Status"],
  ["productFor", "Sold to"],
  ["isFeatured", "Featured"],
  ["noReturns", "No returns"],
  ["noExchange", "No exchange"],
  ["dispatchDays", "Dispatch days"],
  ["freeDelivery", "Free delivery"],
  ["gstPercent", "GST %"],
  ["hsnCode", "HSN code"],
];

const FLAG_FIELDS = [
  ["shortDescription", "Short description"],
  ["description", "Description"],
  ["ourSpecialization", "Our specialization"],
  ["importantNotes", "Important notes"],
  ["mainImage", "Main image"],
  ["gallery", "Gallery images"],
  ["freeDeliveryPincodes", "Free delivery PIN codes"],
  ["shipping", "Shipping details"],
  ["attributes", "Attributes / options"],
  ["pricingTiers", "Pricing tiers"],
  ["cityPrices", "City prices"],
  ["deliveryZones", "Delivery zones"],
  ["b2bOptions", "B2B options"],
  ["b2cOptions", "B2C options"],
];

const MAX_VALUE = 80;

// Drops Mongo ids and empty values so the same data always compares equal
function normalize(v) {
  if (v === undefined || v === null || v === "") return null;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "object" && typeof v.toHexString === "function") return v.toHexString();
  if (Array.isArray(v)) {
    const arr = v.map(normalize).filter((x) => x !== null);
    return arr.length ? arr : null;
  }
  if (typeof v === "object") {
    const out = {};
    for (const k of Object.keys(v).sort()) {
      if (k === "_id" || k === "__v") continue;
      const n = normalize(v[k]);
      if (n !== null) out[k] = n;
    }
    return Object.keys(out).length ? out : null;
  }
  return v;
}

const same = (a, b) => JSON.stringify(normalize(a)) === JSON.stringify(normalize(b));

function show(v) {
  if (v === undefined || v === null || v === "") return "—";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  const s = String(v);
  return s.length > MAX_VALUE ? `${s.slice(0, MAX_VALUE)}…` : s;
}

/**
 * @param {object} before  plain product object before the edit
 * @param {object} after   plain product object after the edit
 * @param {object} [names] optional { oldCategory, newCategory } display names
 * @returns {Array<{field,label,from?,to?}>}
 */
export function diffProduct(before = {}, after = {}, names = {}) {
  const changes = [];
  for (const [field, label] of VALUE_FIELDS) {
    if (!same(before[field], after[field])) {
      changes.push({ field, label, from: show(before[field]), to: show(after[field]) });
    }
  }
  if (!same(before.category, after.category)) {
    changes.push({
      field: "category",
      label: "Category",
      from: show(names.oldCategory || before.category),
      to: show(names.newCategory || after.category),
    });
  }
  for (const [field, label] of FLAG_FIELDS) {
    if (!same(before[field], after[field])) changes.push({ field, label });
  }
  return changes;
}

// Short sentence for the description column, e.g. "Base price, Stock and 2 more"
export function summarizeChanges(changes) {
  if (!changes.length) return "no field changes";
  const labels = changes.map((c) => c.label);
  if (labels.length <= 3) return labels.join(", ");
  return `${labels.slice(0, 3).join(", ")} and ${labels.length - 3} more`;
}
