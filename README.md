# Banquet BEO Costing Cascade

Zero-dependency Node.js ES module and CLI for penny-exact **Banquet Event Order (BEO)** costing, hospitality service-charge and sales-tax cascades, kitchen prep-sheet hotel-pan scaling, and milestone deposit schedules. All monetary calculations run in integer cents with `BigInt` half-up rounding so multi-tier percentages never drift on half-cent boundaries.

For multi-page client BEO PDFs, BOH kitchen prep sheets, revision diff tracking, and Excel costing workbooks, visit [BEOPack](https://beopack.runbirch.com/) or launch the interactive [Catering BEO Food Cost & Service Charge Calculator](https://beopack.runbirch.com/tools/catering-beo-food-cost-service-charge).

## Capabilities

- **Per-Guest & Split-Entrée Scaling**: Enforces contracted guest guarantees (`billedGuests = Math.max(headcount, guarantee)`) across per-guest courses (`Starter`, `Main`, `Dessert`, `Beverage`, `Other`) and fixed-count split entrées.
- **Minimum Spend Guarantee Shortfall**: Computes automatic F&B room/spend minimum adjustments (`Math.max(0, minimumSpendCents - menuSubtotalCents)`) before applying fees.
- **Taxable vs. Non-Taxable Service Charge Cascade**: Models mandatory taxable banquet service charges (`serviceTaxable: true`, taxing `billableSubtotal + serviceCharge`) alongside tax-exempt service/fee jurisdictions (`serviceTaxable: false`), plus optional gratuity on `subtotal`, `preTax`, or `afterTax` bases.
- **Kitchen Prep-Sheet Pan & Ingredient Multiplier**: Applies chef plating buffers (e.g. `+5%`), calculates required hotel pans from per-pan yields (`portionsPerPan`), scales raw ingredient weights, and redacts embedded currency prices (`$1,200.00` → `[amount omitted]`) from BOH setup notes.
- **Penny-Exact Deposit & Balance Schedule**: Allocates contract deposits and milestone payments so scheduled integer-cent installments always sum exactly to `totalCents`.

## Quick Start (ESM)

Requires Node.js 20+ (zero dependencies; runs in Node.js and modern browsers).

```js
import {
  calculateBeoCascade,
  scaleKitchenPrepSheet,
  buildDepositSchedule,
  formatUsdCents,
} from './src/index.js';

const event = {
  headcount: 132,
  guarantee: 140,
  minimumSpendCents: 1_200_000,
  servicePercent: 20,
  serviceTaxable: true,
  taxPercent: 8.25,
  gratuityPercent: 0,
  depositCents: 350_000,
  items: [
    { course: 'Starter', name: 'Citrus & Fennel Salad', scaling: 'perGuest', unitCents: 1400, portionsPerPan: 28 },
    { course: 'Main', name: 'Herb-Roasted Short Rib', scaling: 'fixed', quantity: 110, unitCents: 5400, portionsPerPan: 20 },
    { course: 'Main', name: 'Wild Mushroom Risotto', scaling: 'fixed', quantity: 30, unitCents: 4200, portionsPerPan: 15 },
    { course: 'Beverage', name: 'Hosted Wine & Beer Bar', scaling: 'perGuest', unitCents: 3200 },
  ],
};

const costing = calculateBeoCascade(event);
const prep = scaleKitchenPrepSheet(event, { prepBufferPercent: 5 });
const deposits = buildDepositSchedule({
  totalCents: costing.cascade.totalCents,
  depositPaidCents: costing.payments.depositCents,
});

console.log(formatUsdCents(costing.cascade.totalCents)); // "$17,718.36"
console.log(prep.totalPansRequired); // 15
console.log(deposits.balanceDueCents); // 1421836
```

## CLI Usage

```bash
node ./src/cli.js --sample
node ./src/cli.js --preset corporate45 --buffer 8
node ./src/cli.js ./banquet-event.json --format json
```

## Interactive Browser Calculator (`docs/`)

The `docs/` folder provides a zero-dependency interactive BEO costing and kitchen pan-scaling calculator ready for GitHub Pages (`/docs` source with `.nojekyll`). Open it via any local HTTP server to compare taxable vs. non-taxable service charges and live milestone balances in the browser.

## Tests

```bash
npm test
```

## Production Workbench

<ul>
  <li><a href="https://beopack.runbirch.com/">BEOPack — Banquet Event Order &amp; Kitchen Prep Sheet Generator</a></li>
  <li><a href="https://beopack.runbirch.com/tools/catering-beo-food-cost-service-charge">Catering BEO Food Cost &amp; Service Charge Calculator</a></li>
</ul>

## License

[MIT](./LICENSE)
