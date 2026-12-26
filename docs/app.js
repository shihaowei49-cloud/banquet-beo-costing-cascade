import {
  BEO_PRESETS,
  buildDepositSchedule,
  calculateBeoCascade,
  formatUsdCents,
  scaleKitchenPrepSheet,
} from './lib.js';

const form = document.querySelector('#beo-form');
const menuContainer = document.querySelector('#menu-items');
const menuTemplate = document.querySelector('#menu-template');
const formError = document.querySelector('#form-error');

const kTotal = document.querySelector('#k-total');
const kPerGuest = document.querySelector('#k-per-guest');
const kBalance = document.querySelector('#k-balance');
const kPans = document.querySelector('#k-pans');
const cascadeLedger = document.querySelector('#cascade-ledger');
const prepRows = document.querySelector('#prep-rows');
const redactedSetup = document.querySelector('#redacted-setup');
const scheduleRows = document.querySelector('#schedule-rows');

function toCents(dollarStr) {
  const n = Number(dollarStr);
  if (!Number.isFinite(n) || n < 0) throw new RangeError('Dollar amounts must be nonnegative numbers.');
  return Math.round(n * 100);
}

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function addMenuRow(item) {
  const row = menuTemplate.content.firstElementChild.cloneNode(true);
  row.querySelector('[name="course"]').value = item.course ?? 'Main';
  row.querySelector('[name="name"]').value = item.name ?? '';
  row.querySelector('[name="unitDollars"]').value = ((item.unitCents ?? 0) / 100).toFixed(2);
  row.querySelector('[name="scaling"]').value = item.scaling ?? 'perGuest';
  row.querySelector('[name="quantity"]').value = item.quantity ?? '';
  row.querySelector('[name="portionsPerPan"]').value = item.portionsPerPan ?? '';
  row.querySelector('[name="tags"]').value = item.tags ?? '';

  const syncQtyDisabled = () => {
    const isPerGuest = row.querySelector('[name="scaling"]').value === 'perGuest';
    row.querySelector('[name="quantity"]').disabled = isPerGuest;
  };
  row.querySelector('[name="scaling"]').addEventListener('change', () => {
    syncQtyDisabled();
    recalculate();
  });
  row.querySelector('.btn-remove').addEventListener('click', () => {
    row.remove();
    recalculate();
  });
  syncQtyDisabled();
  menuContainer.append(row);
}

function loadPreset(preset) {
  document.querySelector('#f-headcount').value = preset.headcount;
  document.querySelector('#f-guarantee').value = preset.guarantee;
  document.querySelector('#f-min-spend').value = (preset.minimumSpendCents / 100).toFixed(2);
  document.querySelector('#f-service').value = preset.servicePercent;
  document.querySelector('#f-tax').value = preset.taxPercent;
  document.querySelector('#f-gratuity').value = preset.gratuityPercent;
  document.querySelector('#f-service-taxable').checked = preset.serviceTaxable;
  document.querySelector('#f-gratuity-base').value = preset.gratuityBase;
  document.querySelector('#f-deposit').value = (preset.depositCents / 100).toFixed(2);
  document.querySelector('#f-setup').value = preset.setup ?? '';

  menuContainer.replaceChildren();
  for (const item of preset.items) addMenuRow(item);
  recalculate();
}

function readInputFromDom() {
  const items = Array.from(menuContainer.children).map((row) => {
    const scaling = row.querySelector('[name="scaling"]').value;
    const rawQty = row.querySelector('[name="quantity"]').value.trim();
    const rawPan = row.querySelector('[name="portionsPerPan"]').value.trim();
    return {
      course: row.querySelector('[name="course"]').value,
      name: row.querySelector('[name="name"]').value,
      unitCents: toCents(row.querySelector('[name="unitDollars"]').value),
      scaling,
      quantity: scaling === 'fixed' ? Number(rawQty || 0) : undefined,
      portionsPerPan: rawPan ? Number(rawPan) : null,
      tags: row.querySelector('[name="tags"]').value,
    };
  });

  return {
    headcount: Number(document.querySelector('#f-headcount').value || 0),
    guarantee: Number(document.querySelector('#f-guarantee').value || 0),
    minimumSpendCents: toCents(document.querySelector('#f-min-spend').value),
    servicePercent: document.querySelector('#f-service').value,
    serviceTaxable: document.querySelector('#f-service-taxable').checked,
    taxPercent: document.querySelector('#f-tax').value,
    gratuityPercent: document.querySelector('#f-gratuity').value,
    gratuityBase: document.querySelector('#f-gratuity-base').value,
    depositCents: toCents(document.querySelector('#f-deposit').value),
    setup: document.querySelector('#f-setup').value,
    items,
  };
}

function renderLedgerRow(label, amountText, isTotal = false) {
  const div = el('div', undefined, isTotal ? 'ledger-row total' : 'ledger-row');
  div.append(el('span', label), el('span', amountText, 'mono'));
  cascadeLedger.append(div);
}

function recalculate() {
  try {
    const eventInput = readInputFromDom();
    const bufferPct = Number(document.querySelector('#f-buffer').value || 0);
    const costing = calculateBeoCascade(eventInput);
    const prep = scaleKitchenPrepSheet(eventInput, { prepBufferPercent: bufferPct });
    const schedule = buildDepositSchedule({
      totalCents: costing.cascade.totalCents,
      depositPaidCents: costing.payments.depositCents,
    });

    kTotal.textContent = formatUsdCents(costing.cascade.totalCents);
    kPerGuest.textContent = formatUsdCents(costing.cascade.perGuestCents);
    kBalance.textContent = formatUsdCents(costing.payments.balanceDueCents);
    kPans.textContent = `${prep.totalPansRequired} pans`;

    cascadeLedger.replaceChildren();
    renderLedgerRow(
      `Billed Guests (Headcount ${costing.guests.headcount} / Guarantee ${costing.guests.guarantee})`,
      `${costing.guests.billedGuests} guests`
    );
    renderLedgerRow('Food Subtotal', formatUsdCents(costing.subtotals.foodSubtotalCents));
    renderLedgerRow('Beverage Subtotal', formatUsdCents(costing.subtotals.beverageSubtotalCents));
    renderLedgerRow('Minimum Spend Shortfall Top-Up', formatUsdCents(costing.subtotals.minimumShortfallCents));
    renderLedgerRow('Billable F&B Subtotal', formatUsdCents(costing.subtotals.billableSubtotalCents));
    renderLedgerRow(
      `Service Charge (${costing.cascade.serviceTaxable ? 'Taxable' : 'Non-Taxable'})`,
      formatUsdCents(costing.cascade.serviceChargeCents)
    );
    renderLedgerRow(
      `Sales Tax (Base ${formatUsdCents(costing.cascade.taxableBaseCents)})`,
      formatUsdCents(costing.cascade.salesTaxCents)
    );
    renderLedgerRow(`Gratuity (${costing.cascade.gratuityBase})`, formatUsdCents(costing.cascade.gratuityCents));
    renderLedgerRow('Estimated Grand Total', formatUsdCents(costing.cascade.totalCents), true);

    redactedSetup.textContent = prep.setupNotes ? `BOH Redacted Setup: ${prep.setupNotes}` : '';
    prepRows.replaceChildren();
    for (const p of prep.prepItems) {
      const tr = document.createElement('tr');
      tr.append(
        el('td', `${p.course} · ${p.name}`),
        el('td', `${p.prepPortions} (billed ${p.billedPortions})`, 'mono'),
        el('td', p.pansRequired == null ? 'N/A (bar)' : `${p.pansRequired} (${p.panFillPercent}% fill)`, 'mono'),
        el('td', p.dietaryTags)
      );
      prepRows.append(tr);
    }

    scheduleRows.replaceChildren();
    for (const m of schedule.schedule) {
      const tr = document.createElement('tr');
      tr.append(
        el('td', m.label),
        el('td', formatUsdCents(m.scheduledCents), 'mono'),
        el('td', formatUsdCents(m.appliedPaidCents), 'mono'),
        el('td', `${formatUsdCents(m.remainingDueCents)} (${m.status})`, 'mono')
      );
      scheduleRows.append(tr);
    }

    formError.hidden = true;
  } catch (err) {
    formError.textContent = err.message;
    formError.hidden = false;
  }
}

form.addEventListener('input', recalculate);
document.querySelector('#btn-wedding').addEventListener('click', () => loadPreset(BEO_PRESETS.wedding140));
document.querySelector('#btn-corporate').addEventListener('click', () => loadPreset(BEO_PRESETS.corporate45));
document.querySelector('#btn-add-item').addEventListener('click', () => {
  addMenuRow({ course: 'Starter', name: 'Passed Artisanal Canapes', unitCents: 950, scaling: 'perGuest', portionsPerPan: 40, tags: '' });
  recalculate();
});

loadPreset(BEO_PRESETS.wedding140);
