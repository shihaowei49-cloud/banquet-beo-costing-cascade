/*
MIT License — Copyright (c) 2026 BEOPack Contributors
Penny-exact integer-cents Banquet Event Order (BEO) costing cascade & kitchen prep multiplier.
*/

export const COURSES = Object.freeze(['Starter', 'Main', 'Dessert', 'Beverage', 'Other']);
export const GRATUITY_BASES = Object.freeze(['subtotal', 'preTax', 'afterTax']);

const CURRENCY_CODE = '(?:USD|EUR|GBP|CAD|AUD|NZD|JPY|CNY|CHF|HKD|SGD|INR|MXN|SEK|NOK|DKK|PLN|AED|BRL|KRW|ZAR)';
const LEADING_CURRENCY = `(?:\\b${CURRENCY_CODE}(?![a-z])|\\p{Sc})`;
const TRAILING_CURRENCY = `(?:${CURRENCY_CODE}\\b|\\p{Sc})`;
const AMOUNT_PATTERN = `[+-]?\\d+(?:[.,]\\d+|[ \\u00a0\\u202f]\\d{3}\\b)*`;
const CURRENCY_AMOUNT_RE = new RegExp(
  `${LEADING_CURRENCY}\\s*${AMOUNT_PATTERN}(?:\\s*${TRAILING_CURRENCY}(?!\\s*[+-]?\\d))?|${AMOUNT_PATTERN}\\s*${TRAILING_CURRENCY}`,
  'giu'
);

function ensureObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${label} must be a plain object.`);
  }
  return value;
}

function safeCents(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${label} must be a nonnegative safe integer in cents.`);
  }
  return value;
}

function safeCount(value, label) {
  if (!Number.isSafeInteger(value) || value < 0 || value > 1_000_000) {
    throw new RangeError(`${label} must be an integer between 0 and 1,000,000.`);
  }
  return value;
}

export function parseRateBasisPoints(value, label = 'Percentage') {
  const text = typeof value === 'number' || typeof value === 'string' ? String(value).trim() : '';
  const normalized = text.startsWith('.') ? `0${text}` : text;
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(normalized);
  const bps = match ? Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0')) : Number.NaN;
  if (!Number.isFinite(bps) || bps < 0 || bps > 10_000) {
    throw new RangeError(`${label} must be between 0 and 100 with up to two decimal places.`);
  }
  return bps;
}

export function percentOfCents(cents, percent, label = 'Percentage') {
  safeCents(cents, 'Base amount');
  const bps = parseRateBasisPoints(percent, label);
  const rounded = (BigInt(cents) * BigInt(bps) + 5_000n) / 10_000n;
  const asNum = Number(rounded);
  if (!Number.isSafeInteger(asNum)) throw new RangeError('Calculated percentage exceeds safe integer cents.');
  return asNum;
}

export function formatUsdCents(cents) {
  if (!Number.isSafeInteger(cents)) throw new RangeError('cents must be a safe integer.');
  const negative = cents < 0;
  const abs = BigInt(Math.abs(cents));
  const whole = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const frac = String(abs % 100n).padStart(2, '0');
  return `${negative ? '-' : ''}$${whole}.${frac}`;
}

export function redactKitchenPricing(value) {
  if (typeof value !== 'string') throw new TypeError('Text must be a string.');
  return value.replace(CURRENCY_AMOUNT_RE, '[amount omitted]');
}

function normalizeMenuLines(input, billedGuests) {
  const rawItems = [];
  if (input.foodPerGuestCents != null) {
    rawItems.push({
      course: 'Main',
      name: 'Per-Guest Food Package',
      scaling: 'perGuest',
      unitCents: input.foodPerGuestCents,
      tags: '',
    });
  }
  if (input.beveragePerGuestCents != null) {
    rawItems.push({
      course: 'Beverage',
      name: 'Per-Guest Beverage Package',
      scaling: 'perGuest',
      unitCents: input.beveragePerGuestCents,
      tags: '',
    });
  }
  if (Array.isArray(input.items)) {
    rawItems.push(...input.items);
  }
  if (!Array.isArray(input.items) && input.foodPerGuestCents == null && input.beveragePerGuestCents == null) {
    throw new TypeError('Provide an items array or foodPerGuestCents / beveragePerGuestCents.');
  }

  return rawItems.map((raw, index) => {
    const item = ensureObject(raw, `items[${index}]`);
    const course = item.course ?? 'Main';
    if (!COURSES.includes(course)) {
      throw new RangeError(`items[${index}].course must be one of: ${COURSES.join(', ')}.`);
    }
    const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : `Line ${index + 1}`;
    const unitCents = safeCents(item.unitCents, `${name} unitCents`);
    const scaling = item.scaling ?? (item.quantity == null ? 'perGuest' : 'fixed');
    if (scaling !== 'perGuest' && scaling !== 'fixed') {
      throw new RangeError(`${name} scaling must be "perGuest" or "fixed".`);
    }
    const quantity = scaling === 'perGuest'
      ? billedGuests
      : safeCount(item.quantity, `${name} quantity`);
    const lineTotalCents = safeCents(quantity * unitCents, `${name} lineTotalCents`);
    const taxExempt = Boolean(item.taxExempt);

    return {
      course,
      name,
      scaling,
      quantity,
      unitCents,
      lineTotalCents,
      taxExempt,
      tags: typeof item.tags === 'string' ? item.tags.trim() : '',
      portionsPerPan: item.portionsPerPan == null ? null : safeCount(item.portionsPerPan, `${name} portionsPerPan`),
      ingredients: Array.isArray(item.ingredients) ? item.ingredients : [],
    };
  });
}

export function calculateBeoCascade(input) {
  ensureObject(input, 'BEO input');
  const headcount = safeCount(input.headcount ?? input.guests ?? 0, 'headcount');
  const guarantee = safeCount(input.guarantee ?? 0, 'guarantee');
  const billedGuests = Math.max(headcount, guarantee);
  const guestShortfall = Math.max(0, guarantee - headcount);

  const minimumSpendCents = safeCents(input.minimumSpendCents ?? 0, 'minimumSpendCents');
  const depositCents = safeCents(input.depositCents ?? 0, 'depositCents');
  const serviceTaxable = input.serviceTaxable ?? true;
  if (typeof serviceTaxable !== 'boolean') {
    throw new TypeError('serviceTaxable must be a boolean.');
  }
  const minimumShortfallTaxExempt = input.minimumShortfallTaxExempt ?? false;
  if (typeof minimumShortfallTaxExempt !== 'boolean') {
    throw new TypeError('minimumShortfallTaxExempt must be a boolean.');
  }

  const gratuityBase = input.gratuityBase ?? 'preTax';
  if (!GRATUITY_BASES.includes(gratuityBase)) {
    throw new RangeError(`gratuityBase must be one of: ${GRATUITY_BASES.join(', ')}.`);
  }

  const lines = normalizeMenuLines(input, billedGuests);
  let foodSubtotalCents = 0;
  let beverageSubtotalCents = 0;
  let otherSubtotalCents = 0;
  let taxExemptItemCents = 0;

  for (const line of lines) {
    if (line.course === 'Beverage') {
      beverageSubtotalCents = safeCents(beverageSubtotalCents + line.lineTotalCents, 'beverageSubtotalCents');
    } else if (line.course === 'Other') {
      otherSubtotalCents = safeCents(otherSubtotalCents + line.lineTotalCents, 'otherSubtotalCents');
    } else {
      foodSubtotalCents = safeCents(foodSubtotalCents + line.lineTotalCents, 'foodSubtotalCents');
    }
    if (line.taxExempt) {
      taxExemptItemCents = safeCents(taxExemptItemCents + line.lineTotalCents, 'taxExemptItemCents');
    }
  }

  const menuSubtotalCents = safeCents(
    foodSubtotalCents + beverageSubtotalCents + otherSubtotalCents,
    'menuSubtotalCents'
  );
  const billableSubtotalCents = Math.max(menuSubtotalCents, minimumSpendCents);
  const minimumShortfallCents = billableSubtotalCents - menuSubtotalCents;

  const serviceChargeCents = percentOfCents(billableSubtotalCents, input.servicePercent ?? 0, 'servicePercent');
  const taxableSubtotalCents =
    menuSubtotalCents -
    taxExemptItemCents +
    (minimumShortfallTaxExempt ? 0 : minimumShortfallCents);

  const taxableBaseCents = serviceTaxable
    ? safeCents(taxableSubtotalCents + serviceChargeCents, 'taxableBaseCents')
    : taxableSubtotalCents;

  const salesTaxCents = percentOfCents(taxableBaseCents, input.taxPercent ?? 0, 'taxPercent');

  const gratuityBasisMap = {
    subtotal: billableSubtotalCents,
    preTax: safeCents(billableSubtotalCents + serviceChargeCents, 'preTaxBasis'),
    afterTax: safeCents(billableSubtotalCents + serviceChargeCents + salesTaxCents, 'afterTaxBasis'),
  };
  const gratuityCents = percentOfCents(
    gratuityBasisMap[gratuityBase],
    input.gratuityPercent ?? 0,
    'gratuityPercent'
  );

  const totalCents = safeCents(
    billableSubtotalCents + serviceChargeCents + salesTaxCents + gratuityCents,
    'totalCents'
  );

  const perGuestCents = billedGuests > 0
    ? Number((BigInt(totalCents) * 2n + BigInt(billedGuests)) / (BigInt(billedGuests) * 2n))
    : 0;

  const netBalanceCents = totalCents - depositCents;
  const balanceDueCents = Math.max(0, netBalanceCents);
  const creditBalanceCents = Math.max(0, -netBalanceCents);

  const revenueExclTaxCents = totalCents - salesTaxCents;
  let margin = null;
  if (input.directCostCents != null) {
    const directCostCents = safeCents(input.directCostCents, 'directCostCents');
    const marginCents = revenueExclTaxCents - directCostCents;
    const marginPercent = revenueExclTaxCents > 0
      ? Number(((100 * marginCents) / revenueExclTaxCents).toFixed(1))
      : 0;
    margin = {
      revenueExclTaxCents,
      directCostCents,
      marginCents,
      marginPercent,
    };
  }

  return {
    guests: {
      headcount,
      guarantee,
      billedGuests,
      guestShortfall,
    },
    lines,
    subtotals: {
      foodSubtotalCents,
      beverageSubtotalCents,
      otherSubtotalCents,
      menuSubtotalCents,
      minimumSpendCents,
      minimumShortfallCents,
      billableSubtotalCents,
    },
    cascade: {
      serviceTaxable,
      serviceChargeCents,
      taxableSubtotalCents,
      taxableBaseCents,
      salesTaxCents,
      gratuityBase,
      gratuityCents,
      totalCents,
      perGuestCents,
    },
    payments: {
      depositCents,
      netBalanceCents,
      balanceDueCents,
      creditBalanceCents,
    },
    margin,
  };
}

export function scaleKitchenPrepSheet(input, options = {}) {
  ensureObject(input, 'BEO input');
  ensureObject(options, 'Prep options');
  const bufferBps = parseRateBasisPoints(options.prepBufferPercent ?? 0, 'prepBufferPercent');
  const defaultPortionsPerPan = options.defaultPortionsPerPan == null
    ? null
    : safeCount(options.defaultPortionsPerPan, 'defaultPortionsPerPan');

  const costing = calculateBeoCascade(input);
  const prepItems = costing.lines.map((line) => {
    const bufferedPortions = Number(
      (BigInt(line.quantity) * BigInt(10_000 + bufferBps) + 9_999n) / 10_000n
    );
    const panYield = line.portionsPerPan && line.portionsPerPan > 0
      ? line.portionsPerPan
      : defaultPortionsPerPan && defaultPortionsPerPan > 0
        ? defaultPortionsPerPan
        : null;

    const pansRequired = panYield ? Math.ceil(bufferedPortions / panYield) : null;
    const panFillPercent = panYield && pansRequired > 0
      ? Number(((100 * bufferedPortions) / (pansRequired * panYield)).toFixed(1))
      : null;

    const scaledIngredients = line.ingredients.map((rawIng, idx) => {
      const ing = ensureObject(rawIng, `${line.name} ingredient[${idx}]`);
      if (typeof ing.perPortion !== 'number' || !Number.isFinite(ing.perPortion) || ing.perPortion < 0) {
        throw new RangeError(`${line.name} ingredient perPortion must be a nonnegative number.`);
      }
      return {
        name: String(ing.name ?? `Ingredient ${idx + 1}`).trim(),
        unit: String(ing.unit ?? 'unit').trim(),
        perPortion: ing.perPortion,
        totalQuantity: Number((bufferedPortions * ing.perPortion).toFixed(3)),
      };
    });

    return {
      course: line.course,
      name: redactKitchenPricing(line.name),
      billedPortions: line.quantity,
      prepPortions: bufferedPortions,
      portionsPerPan: panYield,
      pansRequired,
      panFillPercent,
      dietaryTags: line.tags ? redactKitchenPricing(line.tags) : 'Confirm with kitchen',
      ingredients: scaledIngredients,
    };
  });

  return {
    billedGuests: costing.guests.billedGuests,
    prepBufferPercent: bufferBps / 100,
    totalPansRequired: prepItems.reduce((sum, item) => sum + (item.pansRequired ?? 0), 0),
    setupNotes: typeof input.setup === 'string' ? redactKitchenPricing(input.setup) : '',
    prepItems,
  };
}

export function buildDepositSchedule({
  totalCents,
  depositPaidCents = 0,
  milestones = [
    { label: 'Contract signing deposit (25%)', percent: 25 },
    { label: '30-day menu lock milestone (50%)', percent: 50 },
    { label: '72-hour final guarantee balance (25%)', percent: 25 },
  ],
} = {}) {
  safeCents(totalCents, 'totalCents');
  safeCents(depositPaidCents, 'depositPaidCents');
  if (!Array.isArray(milestones) || milestones.length === 0) {
    throw new TypeError('milestones must be a non-empty array.');
  }

  let totalBps = 0;
  const parsed = milestones.map((m, idx) => {
    ensureObject(m, `milestones[${idx}]`);
    const bps = parseRateBasisPoints(m.percent, `milestones[${idx}].percent`);
    totalBps += bps;
    return {
      label: typeof m.label === 'string' && m.label.trim() ? m.label.trim() : `Milestone ${idx + 1}`,
      bps,
      percent: bps / 100,
    };
  });

  if (totalBps !== 10_000) {
    throw new RangeError('Milestone percentages must sum to exactly 100%.');
  }

  let allocatedSoFar = 0;
  let remainingPaidPool = depositPaidCents;

  const schedule = parsed.map((m, idx) => {
    const isLast = idx === parsed.length - 1;
    const scheduledCents = isLast
      ? totalCents - allocatedSoFar
      : Number((BigInt(totalCents) * BigInt(m.bps) + 5_000n) / 10_000n);
    allocatedSoFar += scheduledCents;

    const appliedPaidCents = Math.min(scheduledCents, remainingPaidPool);
    remainingPaidPool -= appliedPaidCents;
    const remainingDueCents = scheduledCents - appliedPaidCents;
    const status = remainingDueCents === 0 ? 'paid' : appliedPaidCents > 0 ? 'partial' : 'due';

    return {
      label: m.label,
      percent: m.percent,
      scheduledCents,
      appliedPaidCents,
      remainingDueCents,
      status,
    };
  });

  return {
    totalCents,
    depositPaidCents,
    balanceDueCents: Math.max(0, totalCents - depositPaidCents),
    creditBalanceCents: Math.max(0, depositPaidCents - totalCents),
    schedule,
  };
}

export const BEO_PRESETS = Object.freeze({
  wedding140: Object.freeze({
    name: 'The Bennett Wedding',
    venue: 'The Willow House · Garden Ballroom',
    headcount: 140,
    guarantee: 130,
    minimumSpendCents: 1_200_000,
    servicePercent: 20,
    serviceTaxable: true,
    taxPercent: 8.25,
    gratuityPercent: 3,
    gratuityBase: 'subtotal',
    depositCents: 300_000,
    directCostCents: 910_000,
    setup: 'Fourteen rounds of ten. VIP wine upgrade ($420.00) noted on master folio; keep center aisle clear.',
    items: Object.freeze([
      Object.freeze({
        course: 'Starter',
        name: 'Heirloom Tomato Burrata',
        scaling: 'perGuest',
        unitCents: 1600,
        portionsPerPan: 35,
        tags: 'Milk, vegetarian',
        ingredients: Object.freeze([
          Object.freeze({ name: 'Burrata di bufala', perPortion: 85, unit: 'g' }),
          Object.freeze({ name: 'Heirloom tomatoes', perPortion: 120, unit: 'g' }),
        ]),
      }),
      Object.freeze({
        course: 'Main',
        name: 'Herb-Roasted Short Rib',
        scaling: 'fixed',
        quantity: 115,
        unitCents: 5400,
        portionsPerPan: 20,
        tags: 'Celery',
        ingredients: Object.freeze([
          Object.freeze({ name: 'Braised boneless short rib', perPortion: 220, unit: 'g' }),
        ]),
      }),
      Object.freeze({
        course: 'Main',
        name: 'Wild Mushroom Risotto',
        scaling: 'fixed',
        quantity: 25,
        unitCents: 4200,
        portionsPerPan: 15,
        tags: 'Vegetarian, milk',
        ingredients: Object.freeze([
          Object.freeze({ name: 'Carnaroli rice', perPortion: 90, unit: 'g' }),
        ]),
      }),
      Object.freeze({
        course: 'Dessert',
        name: 'Vanilla Bean Wedding Cake',
        scaling: 'perGuest',
        unitCents: 1200,
        portionsPerPan: 50,
        tags: 'Wheat, egg, milk',
      }),
      Object.freeze({
        course: 'Beverage',
        name: 'House Wine & Craft Beer Package',
        scaling: 'perGuest',
        unitCents: 3400,
        portionsPerPan: null,
        tags: 'Alcohol, sulfites',
      }),
    ]),
  }),
  corporate45: Object.freeze({
    name: 'Meridian Leadership Dinner',
    venue: 'Arden House · The Oak Room',
    headcount: 38,
    guarantee: 45,
    minimumSpendCents: 450_000,
    servicePercent: 22,
    serviceTaxable: true,
    taxPercent: 8.88,
    gratuityPercent: 0,
    gratuityBase: 'preTax',
    depositCents: 150_000,
    directCostCents: 210_000,
    setup: 'U-shaped boardroom tables. Leave lectern clear for HDMI projection.',
    items: Object.freeze([
      Object.freeze({
        course: 'Starter',
        name: 'Citrus & Shaved Fennel Salad',
        scaling: 'perGuest',
        unitCents: 1400,
        portionsPerPan: 25,
        tags: 'Vegan',
      }),
      Object.freeze({
        course: 'Main',
        name: 'Pan-Seared King Salmon',
        scaling: 'perGuest',
        unitCents: 4800,
        portionsPerPan: 18,
        tags: 'Fish, milk',
      }),
      Object.freeze({
        course: 'Beverage',
        name: 'Sommelier Pairing & Zero-Proof Flight',
        scaling: 'perGuest',
        unitCents: 2400,
        portionsPerPan: null,
        tags: 'Sulfites',
      }),
    ]),
  }),
});
