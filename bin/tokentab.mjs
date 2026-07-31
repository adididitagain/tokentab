#!/usr/bin/env node

import { readFile } from "node:fs/promises";

const dataUrl = new URL("../data/pricing.json", import.meta.url);
const pricing = JSON.parse(await readFile(dataUrl, "utf8"));
const models = pricing.models;

function parseNumber(value, label) {
  const parsed = Number(String(value ?? "").replaceAll(",", ""));
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`${label} must be a positive number`);
  }
  return Math.round(parsed);
}

function parseArgs(argv) {
  const command =
    argv[0] && !argv[0].startsWith("-") ? argv.shift() : "calculate";
  const flags = {};

  while (argv.length) {
    const token = argv.shift();
    if (!token.startsWith("--")) throw new Error(`Unknown argument: ${token}`);
    const key = token.slice(2);
    if (key === "batch" || key === "json" || key === "help") {
      flags[key] = true;
      continue;
    }
    const value = argv.shift();
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`Missing value for --${key}`);
    }
    flags[key] = value;
  }

  return { command, flags };
}

function costFor(model, options) {
  const input = parseNumber(options.input ?? 0, "input");
  const cached = Math.min(
    parseNumber(options.cached ?? 0, "cached"),
    input,
  );
  const output = parseNumber(options.output ?? 0, "output");
  const requests = parseNumber(options.requests ?? 1, "requests");
  const isLong =
    model.longContext && input > Number(model.longContext.threshold);
  const inputMultiplier = isLong ? model.longContext.inputMultiplier : 1;
  const outputMultiplier = isLong ? model.longContext.outputMultiplier : 1;
  const batchMultiplier = options.batch && model.batch ? 0.5 : 1;
  const inputCost =
    ((input - cached) / 1_000_000) *
    model.input *
    inputMultiplier *
    batchMultiplier *
    requests;
  const cachedCost =
    (cached / 1_000_000) *
    model.cachedInput *
    inputMultiplier *
    batchMultiplier *
    requests;
  const outputCost =
    (output / 1_000_000) *
    model.output *
    outputMultiplier *
    batchMultiplier *
    requests;
  const total = inputCost + cachedCost + outputCost;

  return {
    model: model.id,
    provider: model.provider,
    billing: options.batch ? "batch" : "standard",
    requests,
    perRequest: requests ? total / requests : 0,
    monthly: total,
    breakdown: {
      uncachedInput: inputCost,
      cachedInput: cachedCost,
      output: outputCost,
    },
    longContextRatesApplied: Boolean(isLong),
  };
}

function money(value) {
  if (value < 0.01 && value > 0) return `$${value.toFixed(4)}`;
  return `$${value.toFixed(2)}`;
}

function help() {
  console.log(`
tokentab — accurate LLM API cost math

USAGE
  tokentab calculate --model <id> --input <tokens> --output <tokens> [options]
  tokentab compare --input <tokens> --output <tokens> [options]
  tokentab models [--json]

OPTIONS
  --cached <tokens>    Cached input tokens (included in --input)
  --requests <count>   Number of requests, default 1
  --batch              Apply eligible 50% batch rates
  --providers <list>   Comma-separated provider filter for compare
  --json               Machine-readable output

EXAMPLE
  tokentab calculate --model gpt-5.6-terra --input 18000 --cached 8000 \\
    --output 2000 --requests 12000
`);
}

function printResult(result) {
  console.log(`\n  MODEL          ${result.model}`);
  console.log(`  BILLING        ${result.billing}`);
  console.log(`  PER REQUEST    ${money(result.perRequest)}`);
  console.log(`  TOTAL          ${money(result.monthly)}`);
  console.log(
    `  BREAKDOWN      input ${money(result.breakdown.uncachedInput)}  cached ${money(result.breakdown.cachedInput)}  output ${money(result.breakdown.output)}`,
  );
  if (result.longContextRatesApplied) {
    console.log("  NOTE           long-context rates applied");
  }
  console.log("");
}

function printComparison(results) {
  const lines = results.map((result) => [
    result.provider,
    result.model,
    money(result.perRequest),
    money(result.monthly),
  ]);
  const widths = [8, 28, 12, 12];
  const row = (cells) =>
    cells
      .map((cell, index) =>
        String(cell).padEnd(widths[index]).slice(0, widths[index]),
      )
      .join("  ");

  console.log("");
  console.log(row(["PROVIDER", "MODEL", "PER REQUEST", "TOTAL"]));
  console.log(row(widths.map((width) => "─".repeat(width))));
  lines.forEach((line) => console.log(row(line)));
  console.log("");
}

try {
  const { command, flags } = parseArgs(process.argv.slice(2));

  if (flags.help || command === "help" || command === "--help") {
    help();
    process.exit(0);
  }

  if (command === "models") {
    if (flags.json) {
      console.log(JSON.stringify(models, null, 2));
    } else {
      models.forEach((model) =>
        console.log(
          `${model.id.padEnd(28)} ${model.provider.padEnd(10)} $${model.input}/$${model.output} per MTok`,
        ),
      );
    }
    process.exit(0);
  }

  if (command === "calculate") {
    const model = models.find((item) => item.id === flags.model);
    if (!model) {
      throw new Error(
        `Unknown model "${flags.model ?? ""}". Run "tokentab models" for valid IDs.`,
      );
    }
    const result = costFor(model, flags);
    if (flags.json) console.log(JSON.stringify(result, null, 2));
    else printResult(result);
    process.exit(0);
  }

  if (command === "compare") {
    const providers = flags.providers
      ? new Set(String(flags.providers).split(","))
      : null;
    const results = models
      .filter((model) => !providers || providers.has(model.provider))
      .map((model) => costFor(model, flags))
      .sort((a, b) => a.monthly - b.monthly);
    if (!results.length) throw new Error("No models match that provider filter");
    if (flags.json) console.log(JSON.stringify(results, null, 2));
    else printComparison(results);
    process.exit(0);
  }

  throw new Error(`Unknown command "${command}"`);
} catch (error) {
  console.error(`tokentab: ${error.message}`);
  console.error('Run "tokentab help" for usage.');
  process.exit(1);
}
