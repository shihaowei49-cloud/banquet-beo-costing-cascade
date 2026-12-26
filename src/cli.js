#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  BEO_PRESETS,
  buildDepositSchedule,
  calculateBeoCascade,
  formatUsdCents,
  scaleKitchenPrepSheet,
} from './index.js';

const HELP_TEXT = `Usage: beo-cascade [event.json] [options]

Options:
  --preset <name>    Run a built-in preset: "wedding140" (default with --sample) or "corporate45"
  --sample           Run the built-in 140-guest wedding BEO preset
  --buffer <pct>     Kitchen prep overage buffer % (default: 5)
  --format <fmt>     Output format: "text" (default) or "json"
  -h, --help         Show this help message
`;

export function formatBeoText(costing, prep, schedule) {
  const lines = [
    `BEO Costing Summary — Billed Guests: ${costing.guests.billedGuests} (Headcount ${costing.guests.headcount} / Guarantee ${costing.guests.guarantee})`,
    `  Menu Subtotal:       ${formatUsdCents(costing.subtotals.menuSubtotalCents)}`,
    `  Min-Spend Shortfall: ${formatUsdCents(costing.subtotals.minimumShortfallCents)} (Min ${formatUsdCents(costing.subtotals.minimumSpendCents)})`,
    `  Billable Subtotal:   ${formatUsdCents(costing.subtotals.billableSubtotalCents)}`,
    `  Service Charge:      ${formatUsdCents(costing.cascade.serviceChargeCents)} (${costing.cascade.serviceTaxable ? 'taxable' : 'non-taxable'})`,
    `  Sales Tax:           ${formatUsdCents(costing.cascade.salesTaxCents)} (on ${formatUsdCents(costing.cascade.taxableBaseCents)})`,
    `  Gratuity:            ${formatUsdCents(costing.cascade.gratuityCents)} (base: ${costing.cascade.gratuityBase})`,
    `  All-In Event Total:  ${formatUsdCents(costing.cascade.totalCents)} (${formatUsdCents(costing.cascade.perGuestCents)} / guest)`,
    `  Deposit Applied:     ${formatUsdCents(costing.payments.depositCents)}  |  Balance Due: ${formatUsdCents(costing.payments.balanceDueCents)}`,
    `Kitchen Prep (${prep.prepBufferPercent}% buffer): ${prep.totalPansRequired} total hotel pans across ${prep.prepItems.length} courses`,
    `Milestone Schedule: ${schedule.schedule.map((m) => `${m.label}: ${formatUsdCents(m.remainingDueCents)} ${m.status}`).join(' | ')}`,
  ];
  return lines.join('\n');
}

export function runCli(argv = process.argv.slice(2), io = {}) {
  const writeOut = io.stdout ?? ((s) => process.stdout.write(`${s}\n`));
  const writeErr = io.stderr ?? ((s) => process.stderr.write(`${s}\n`));

  let format = 'text';
  let presetName = null;
  let bufferPct = 5;
  let filePath = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      writeOut(HELP_TEXT.trimEnd());
      return 0;
    }
    if (arg === '--sample') {
      presetName = 'wedding140';
    } else if (arg === '--preset') {
      presetName = argv[i + 1] ?? '';
      i += 1;
    } else if (arg === '--buffer') {
      bufferPct = Number(argv[i + 1]);
      i += 1;
    } else if (arg === '--json') {
      format = 'json';
    } else if (arg === '--format') {
      format = argv[i + 1] ?? '';
      i += 1;
    } else if (!arg.startsWith('-') && !filePath) {
      filePath = arg;
    } else {
      writeErr(`Unknown argument: ${arg}`);
      return 2;
    }
  }

  if (format !== 'text' && format !== 'json') {
    writeErr('Format must be "text" or "json".');
    return 2;
  }

  let eventInput;
  try {
    if (presetName) {
      if (!Object.hasOwn(BEO_PRESETS, presetName)) {
        writeErr(`Unknown preset "${presetName}". Available: ${Object.keys(BEO_PRESETS).join(', ')}`);
        return 2;
      }
      eventInput = BEO_PRESETS[presetName];
    } else if (filePath) {
      eventInput = JSON.parse(readFileSync(filePath, 'utf8'));
    } else if (typeof io.stdinText === 'string') {
      eventInput = JSON.parse(io.stdinText);
    } else {
      eventInput = JSON.parse(readFileSync(0, 'utf8'));
    }
  } catch (err) {
    writeErr(`Failed to load BEO input: ${err.message}`);
    return 2;
  }

  try {
    const costing = calculateBeoCascade(eventInput);
    const prep = scaleKitchenPrepSheet(eventInput, { prepBufferPercent: bufferPct });
    const schedule = buildDepositSchedule({
      totalCents: costing.cascade.totalCents,
      depositPaidCents: costing.payments.depositCents,
    });

    if (format === 'json') {
      writeOut(JSON.stringify({ costing, prep, schedule }, null, 2));
    } else {
      writeOut(formatBeoText(costing, prep, schedule));
    }
    return 0;
  } catch (err) {
    writeErr(`BEO calculation error: ${err.message}`);
    return 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = runCli();
}
