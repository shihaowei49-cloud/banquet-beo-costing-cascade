import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  BEO_PRESETS,
  buildDepositSchedule,
  calculateBeoCascade,
  formatUsdCents,
  percentOfCents,
  redactKitchenPricing,
  scaleKitchenPrepSheet,
} from '../src/index.js';
import { runCli } from '../src/cli.js';

const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..');

test('percentOfCents executes half-up integer-cents rounding without floating-point drift', () => {
  assert.equal(percentOfCents(3, 50), 2);
  assert.equal(percentOfCents(10_000, '33.33'), 3_333);
  assert.equal(percentOfCents(1_551_000, 8.25), 127_958);
  assert.equal(percentOfCents(Number.MAX_SAFE_INTEGER, 50), 4_503_599_627_370_496);
  assert.equal(formatUsdCents(1_551_000), '$15,510.00');
});

test('wedding 140-guest BEO preset reconciles menu courses, taxable service charge, tax, gratuity, and margin', () => {
  const result = calculateBeoCascade(BEO_PRESETS.wedding140);
  // 140*1600 (224,000) + 115*5400 (621,000) + 25*4200 (105,000) + 140*1200 (168,000) = 1,118,000 food
  // + 140*3400 (476,000) beverage = 1,594,000 menu subtotal (> 1,200,000 min spend)
  assert.equal(result.guests.billedGuests, 140);
  assert.equal(result.subtotals.foodSubtotalCents, 1_118_000);
  assert.equal(result.subtotals.beverageSubtotalCents, 476_000);
  assert.equal(result.subtotals.menuSubtotalCents, 1_594_000);
  assert.equal(result.subtotals.minimumShortfallCents, 0);
  assert.equal(result.cascade.serviceChargeCents, 318_800); // 20% of 1,594,000
  assert.equal(result.cascade.taxableBaseCents, 1_912_800); // 1,594,000 + 318,800
  assert.equal(result.cascade.salesTaxCents, 157_806); // 8.25% of 1,912,800 = 157,806 exact
  assert.equal(result.cascade.gratuityCents, 47_820); // 3% of 1,594,000 subtotal
  assert.equal(result.cascade.totalCents, 2_118_426);
  assert.equal(result.payments.balanceDueCents, 1_818_426);
  assert.equal(result.margin.revenueExclTaxCents, 1_960_620);
  assert.equal(result.margin.marginCents, 1_050_620);
});

test('minimum guest guarantee and minimum spend shortfall cascade accurately', () => {
  const corp = calculateBeoCascade(BEO_PRESETS.corporate45);
  // headcount 38 < guarantee 45 => billedGuests = 45, guestShortfall = 7
  assert.equal(corp.guests.billedGuests, 45);
  assert.equal(corp.guests.guestShortfall, 7);
  // per guest: 1400 + 4800 + 2400 = 8600 * 45 = 387,000 < 450,000 minimumSpendCents
  assert.equal(corp.subtotals.menuSubtotalCents, 387_000);
  assert.equal(corp.subtotals.minimumShortfallCents, 63_000);
  assert.equal(corp.subtotals.billableSubtotalCents, 450_000);
  assert.equal(corp.cascade.serviceChargeCents, 99_000); // 22% of 450,000
});

test('taxable vs non-taxable service charge produces exact sales tax differential', () => {
  const baseInput = {
    headcount: 100,
    foodPerGuestCents: 8_000,
    beveragePerGuestCents: 2_000,
    minimumSpendCents: 0,
    servicePercent: 20,
    taxPercent: 10,
    depositCents: 0,
  };
  const taxableSvc = calculateBeoCascade({ ...baseInput, serviceTaxable: true });
  const nonTaxableSvc = calculateBeoCascade({ ...baseInput, serviceTaxable: false });

  // Billable = $10,000 (1,000,000c), Service = $2,000 (200,000c)
  // Taxable service => tax on $12,000 = $1,200 (120,000c)
  // Non-taxable service => tax on $10,000 = $1,000 (100,000c)
  assert.equal(taxableSvc.cascade.salesTaxCents, 120_000);
  assert.equal(nonTaxableSvc.cascade.salesTaxCents, 100_000);
  assert.equal(taxableSvc.cascade.totalCents - nonTaxableSvc.cascade.totalCents, 20_000);
});

test('gratuity base modes (subtotal, preTax, afterTax) and overpayment credits reconcile', () => {
  const common = {
    guests: 50,
    foodPerGuestCents: 10_000,
    servicePercent: 20,
    taxPercent: 10,
    gratuityPercent: 5,
    depositCents: 900_000,
  };
  const onSub = calculateBeoCascade({ ...common, gratuityBase: 'subtotal' });
  const onPreTax = calculateBeoCascade({ ...common, gratuityBase: 'preTax' });
  const onAfterTax = calculateBeoCascade({ ...common, gratuityBase: 'afterTax' });

  // subtotal = 500,000; service = 100,000; tax = 60,000
  assert.equal(onSub.cascade.gratuityCents, 25_000);
  assert.equal(onPreTax.cascade.gratuityCents, 30_000);
  assert.equal(onAfterTax.cascade.gratuityCents, 33_000);

  assert.equal(onAfterTax.cascade.totalCents, 693_000);
  assert.equal(onAfterTax.payments.balanceDueCents, 0);
  assert.equal(onAfterTax.payments.creditBalanceCents, 207_000);
});

test('kitchen prep sheet scales buffered portions, hotel pan counts, ingredients, and strips client pricing', () => {
  const prep = scaleKitchenPrepSheet(BEO_PRESETS.wedding140, { prepBufferPercent: 5 });
  assert.equal(prep.billedGuests, 140);
  // 140 * 1.05 = 147 portions; 35 per pan => ceil(147/35) = 5 pans
  const burrata = prep.prepItems[0];
  assert.equal(burrata.prepPortions, 147);
  assert.equal(burrata.pansRequired, 5);
  assert.equal(burrata.ingredients[0].totalQuantity, 12495); // 147 * 85g
  assert.match(prep.setupNotes, /\[amount omitted\]/);
  assert.doesNotMatch(prep.setupNotes, /420\.00/);
  assert.equal(redactKitchenPricing('VIP bottle USD 1,250.00 or €85 on table'), 'VIP bottle [amount omitted] or [amount omitted] on table');
});

test('deposit milestone schedule sums penny-exact to totalCents and applies paid deposits FIFO', () => {
  const sched = buildDepositSchedule({
    totalCents: 100_001,
    depositPaidCents: 40_000,
    milestones: [
      { label: 'Signing', percent: '33.33' },
      { label: 'Midpoint', percent: '33.33' },
      { label: 'Final', percent: '33.34' },
    ],
  });
  const sumScheduled = sched.schedule.reduce((acc, m) => acc + m.scheduledCents, 0);
  assert.equal(sumScheduled, 100_001);
  assert.equal(sched.schedule[0].status, 'paid');
  assert.equal(sched.schedule[1].status, 'partial');
  assert.equal(sched.schedule[2].status, 'due');
  assert.equal(sched.balanceDueCents, 60_001);
});

test('rejects invalid percentages, negative cents, and milestone schedules not summing to 100%', () => {
  assert.throws(() => percentOfCents(-10, 10), /cents/);
  assert.throws(() => percentOfCents(1000, 100.5), /Percentage/);
  assert.throws(() => percentOfCents(1000, '8.125'), /Percentage/);
  assert.throws(
    () =>
      buildDepositSchedule({
        totalCents: 50_000,
        milestones: [{ label: 'Only half', percent: 50 }],
      }),
    /100%/
  );
});

test('CLI supports --sample, --preset, --buffer, and JSON output', () => {
  const out = [];
  const err = [];
  const code = runCli(['--preset', 'corporate45', '--buffer', '10', '--format', 'json'], {
    stdout: (s) => out.push(s),
    stderr: (s) => err.push(s),
  });
  assert.equal(code, 0);
  assert.equal(err.length, 0);
  const parsed = JSON.parse(out[0]);
  assert.equal(parsed.costing.guests.billedGuests, 45);
  assert.equal(parsed.prep.prepBufferPercent, 10);
});

test('docs/lib.js stays byte-identical to src/index.js for GitHub Pages deployment', () => {
  const srcBytes = readFileSync(join(rootDir, 'src/index.js'), 'utf8');
  const docsBytes = readFileSync(join(rootDir, 'docs/lib.js'), 'utf8');
  assert.equal(docsBytes, srcBytes);
});
