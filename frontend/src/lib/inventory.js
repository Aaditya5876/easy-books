// Inventory page helpers. The API sends decimals (quantity, prices, low-stock
// level) as text, e.g. "20", so they are turned into numbers here before any
// maths, comparison or save.

export const num = (v) => {
  const n = Number(v);
  return v === '' || v === null || v === undefined || !Number.isFinite(n) ? 0 : n;
};

// At or below its own low-stock level (0 means "warn only when empty").
export const isLowStock = (item) => num(item.quantity) <= num(item.low_stock_threshold);

// Days since the item was added (there is no separate purchase date).
export const itemAgeDays = (item, now = new Date()) => {
  if (!item.created_at) return null;
  const d = new Date(item.created_at);
  if (Number.isNaN(d.getTime())) return null;
  return Math.max(0, Math.floor((now - d) / 86400000));
};

// Margin on cost, in %, or null when it can't be worked out.
export const marginPercent = (buy, sell) => {
  const b = num(buy); const s = num(sell);
  return b > 0 && s > 0 ? ((s - b) / b) * 100 : null;
};

// Values for the Update dialog, from a listed item.
export const updateFormFrom = (item) => ({
  unit_purchase_price: num(item.unit_purchase_price) ? String(num(item.unit_purchase_price)) : '',
  unit_selling_price: num(item.unit_selling_price) ? String(num(item.unit_selling_price)) : '',
  stock_location: item.stock_location || '',
  image_url: item.image_url || '',
  batch_no: item.batch_no || '',
  expiry_date: item.expiry_date ? String(item.expiry_date).slice(0, 10) : '',
  expiry_alert_days: item.expiry_alert_days ?? '',
  custom_fields: item.custom_fields || {},
});

// What the Update dialog saves. Prices go as numbers (blank = 0, "not set");
// location and image go even when emptied, so they can be cleared.
export const updatePayload = (form, { location = true } = {}) => {
  const p = {
    unit_purchase_price: num(form.unit_purchase_price),
    unit_selling_price: num(form.unit_selling_price),
    image_url: form.image_url || '',
  };
  if (location) p.stock_location = (form.stock_location || '').trim();
  return p;
};

// Matches the filter row; text filters ignore case.
export const matchesFilters = (i, f, now = new Date()) => {
  const has = (v, q) => !q || String(v || '').toLowerCase().includes(q.trim().toLowerCase());
  if (!has(i.item_name, f.name) || !has(i.brand, f.brand) || !has(i.model_no, f.model_no)
    || !has(i.description, f.description) || !has(i.application, f.application)
    || !has(i.stock_location, f.stock_location)) return false;
  if (f.qty_min !== '' && f.qty_min != null && num(i.quantity) < num(f.qty_min)) return false;
  if (f.price_min !== '' && f.price_min != null && num(i.unit_selling_price) < num(f.price_min)) return false;
  if (f.date_from !== '' && f.date_from != null) {
    const age = itemAgeDays(i, now);
    if (age === null || age < num(f.date_from)) return false;
  }
  return true;
};

export const EMPTY_FILTERS = { name: '', brand: '', model_no: '', description: '', application: '', qty_min: '', price_min: '', stock_location: '', date_from: '' };
