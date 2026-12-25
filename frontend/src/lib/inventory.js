// Inventory page helpers. The API sends decimals (quantity, prices, low-stock
// level) as text, e.g. "20", so they are turned into numbers here before any
// maths, comparison or save.

export const num = (v) => {
  const n = Number(v);
  return v === '' || v === null || v === undefined || !Number.isFinite(n) ? 0 : n;
};

// At or below its own low-stock level (0 means "warn only when empty").
// What to call an item: its name; older items made from a purchase line may
// only have a description.
export const inventoryName = (item) => String(item?.item_name || item?.description || '');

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
  item_name: item.item_name || '',
  description: item.description || '',
  brand: item.brand || '',
  model_no: item.model_no || '',
  application: item.application || '',
  supplier_name: item.supplier_name || '',
  unit: item.unit || '',
  low_stock_threshold: String(num(item.low_stock_threshold)),
  aging_days: item.aging_days ? String(item.aging_days) : '',
  unit_purchase_price: num(item.unit_purchase_price) ? String(num(item.unit_purchase_price)) : '',
  unit_selling_price: num(item.unit_selling_price) ? String(num(item.unit_selling_price)) : '',
  stock_location: item.stock_location || '',
  image_url: item.image_url || '',
  batch_no: item.batch_no || '',
  expiry_date: item.expiry_date ? String(item.expiry_date).slice(0, 10) : '',
  expiry_alert_days: item.expiry_alert_days ?? '',
  custom_fields: item.custom_fields || {},
  vat_exempt: !!item.vat_exempt,
  hs_code: item.hs_code || '',
});

// Why the Update dialog can't save yet ('' = fine).
export const updateFormError = (form) => {
  if (!String(form.item_name || '').trim()) return 'name';
  if (!String(form.unit || '').trim() || form.unit === '__custom__') return 'unit';
  return '';
};

// What the Update dialog saves. Prices go as numbers (blank = 0, "not set");
// text fields, location and image go even when emptied, so they can be cleared.
// Quantity is never sent: it changes only through Adjust Stock.
export const updatePayload = (form, { location = true } = {}) => {
  const text = (v) => String(v || '').trim();
  const p = {
    item_name: text(form.item_name),
    description: text(form.description),
    brand: text(form.brand),
    model_no: text(form.model_no),
    application: text(form.application),
    supplier_name: text(form.supplier_name),
    unit: text(form.unit),
    low_stock_threshold: num(form.low_stock_threshold),
    unit_purchase_price: num(form.unit_purchase_price),
    unit_selling_price: num(form.unit_selling_price),
    image_url: form.image_url || '',
    vat_exempt: !!form.vat_exempt, // VAT-exempt goods (Schedule 1)
    hs_code: text(form.hs_code), // printed on bill lines; '' clears it
  };
  if (location) p.stock_location = text(form.stock_location);
  const aging = Math.floor(num(form.aging_days));
  if (aging > 0) p.aging_days = aging; // blank keeps the current setting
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
