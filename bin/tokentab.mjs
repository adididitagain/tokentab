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

function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let value = "";
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') {
        value += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        value += character;
      }
    } else if (character === '"') {
      quoted = true;
    } else if (character === ",") {
      row.push(value.trim());
      value = "";
    } else if (character === "\n") {
      row.push(value.trim());
      if (row.some(Boolean)) rows.push(row);
      row = [];
      value = "";
    } else if (character !== "\r") {
      value += character;
    }
  }

  if (quoted) throw new Error("The CSV contains an unclosed quote");
  row.push(value.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

function normalizeHeader(value) {
  return value
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

function parseUsageCsv(text) {
  const rawRows = parseCsvRows(text);
  if (rawRows.length < 2) throw new Error("Usage CSV needs a header and at least one row");
  const headers = rawRows[0].map(normalizeHeader);
  const column = (...aliases) =>
    aliases.map((alias) => headers.indexOf(alias)).find((index) => index >= 0) ?? -1;
  const columns = {
    project: column("project", "project_name", "workspace"),
    provider: column("provider"),
    model: column("model", "model_id"),
    requests: column("requests", "request_count", "calls"),
    input: column("input_tokens", "prompt_tokens", "input"),
    cached: column("cached_tokens", "cache_read_tokens", "cached"),
    output: column("output_tokens", "completion_tokens", "output"),
    billing: column("billing", "processing"),
    cost: column("cost_usd", "reported_cost", "cost"),
  };
  const missing = [
    ["model", columns.model],
    ["requests", columns.requests],
    ["input_tokens", columns.input],
    ["output_tokens", columns.output],
  ]
    .filter(([, index]) => index < 0)
    .map(([label]) => label);
  if (missing.length) throw new Error(`Missing required columns: ${missing.join(", ")}`);

  const number = (value) => Number(String(value ?? "").replace(/[$,\s]/g, ""));
  return rawRows.slice(1).map((values, index) => {
    const modelId = values[columns.model]?.trim();
    const model = models.find((candidate) => candidate.id === modelId);
    if (!model) throw new Error(`Row ${index + 2}: unknown model "${modelId || "blank"}"`);
    const requests = number(values[columns.requests]);
    const inputTokens = number(values[columns.input]);
    const cachedTokens = columns.cached >= 0 ? number(values[columns.cached]) : 0;
    const outputTokens = number(values[columns.output]);
    if (
      !Number.isFinite(requests) ||
      requests <= 0 ||
      !Number.isFinite(inputTokens) ||
      inputTokens < 0 ||
      !Number.isFinite(cachedTokens) ||
      cachedTokens < 0 ||
      !Number.isFinite(outputTokens) ||
      outputTokens < 0
    ) {
      throw new Error(`Row ${index + 2}: invalid request or token total`);
    }
    const provider = values[columns.provider]?.trim().toLowerCase();
    if (provider && provider !== model.provider) {
      throw new Error(`Row ${index + 2}: provider does not match ${model.id}`);
    }
    const reportedCostValue = columns.cost >= 0 ? values[columns.cost]?.trim() : "";
    const reportedCost = reportedCostValue ? number(reportedCostValue) : NaN;
    return {
      project: values[columns.project]?.trim() || "Unassigned",
      model,
      requests: Math.round(requests),
      inputTokens,
      cachedTokens: Math.min(cachedTokens, inputTokens),
      outputTokens,
      batch: values[columns.billing]?.trim().toLowerCase() === "batch",
      reportedCost:
        Number.isFinite(reportedCost) && reportedCost >= 0 ? reportedCost : null,
    };
  });
}

function costForUsage(model, row) {
  const averageInput = row.inputTokens / row.requests;
  const longContext =
    model.longContext && averageInput > Number(model.longContext.threshold);
  const inputMultiplier = longContext ? model.longContext.inputMultiplier : 1;
  const outputMultiplier = longContext ? model.longContext.outputMultiplier : 1;
  const batchMultiplier = row.batch && model.batch ? 0.5 : 1;
  const cached = Math.min(row.cachedTokens, row.inputTokens);
  return (
    (((row.inputTokens - cached) / 1_000_000) * model.input * inputMultiplier +
      (cached / 1_000_000) * model.cachedInput * inputMultiplier +
      (row.outputTokens / 1_000_000) * model.output * outputMultiplier) *
    batchMultiplier
  );
}

function analyzeUsage(rows) {
  const grouped = new Map();
  rows.forEach((row) => {
    grouped.set(row.project, [...(grouped.get(row.project) ?? []), row]);
  });
  const projects = [...grouped.entries()]
    .map(([project, projectRows]) => {
      const currentSpend = projectRows.reduce(
        (total, row) => total + (row.reportedCost ?? costForUsage(row.model, row)),
        0,
      );
      const candidates = models
        .filter((model) =>
          projectRows.every(
            (row) =>
              row.inputTokens / row.requests + row.outputTokens / row.requests <=
                model.context &&
              row.outputTokens / row.requests <= model.maxOutput,
          ),
        )
        .map((model) => ({
          model,
          cost: projectRows.reduce(
            (total, row) => total + costForUsage(model, row),
            0,
          ),
        }))
        .sort((left, right) => left.cost - right.cost);
      const best = candidates[0] ?? null;
      return {
        project,
        currentModels: [...new Set(projectRows.map((row) => row.model.id))],
        requests: projectRows.reduce((total, row) => total + row.requests, 0),
        currentSpend,
        bestAlternative: best?.model.id ?? null,
        alternativeCost: best?.cost ?? currentSpend,
        potentialSavings: Math.max(0, currentSpend - (best?.cost ?? currentSpend)),
      };
    })
    .sort((left, right) => right.currentSpend - left.currentSpend);
  return {
    rows: rows.length,
    projects,
    totalRequests: projects.reduce((total, project) => total + project.requests, 0),
    currentSpend: projects.reduce((total, project) => total + project.currentSpend, 0),
    potentialSavings: projects.reduce(
      (total, project) => total + project.potentialSavings,
      0,
    ),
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
  tokentab analyze --file <usage.csv> [--json]
  tokentab models [--json]

OPTIONS
  --cached <tokens>    Cached input tokens (included in --input)
  --requests <count>   Number of requests, default 1
  --batch              Apply eligible 50% batch rates
  --providers <list>   Comma-separated provider filter for compare
  --file <path>        Cross-provider usage CSV for analyze
  --json               Machine-readable output

EXAMPLE
  tokentab calculate --model gpt-5.6-terra --input 18000 --cached 8000 \\
    --output 2000 --requests 12000
`);
}

function printUsageAnalysis(result) {
  console.log("");
  console.log(`  CURRENT SPEND   ${money(result.currentSpend)}`);
  console.log(`  POSSIBLE SAVE   ${money(result.potentialSavings)}`);
  console.log(`  REQUESTS        ${result.totalRequests}`);
  console.log("");
  console.log("  PROJECT                     CURRENT       BEST ALTERNATIVE             SAVE");
  console.log("  ──────────────────────────  ────────────  ───────────────────────────  ────────────");
  result.projects.forEach((project) => {
    console.log(
      `  ${project.project.padEnd(26).slice(0, 26)}  ${money(project.currentSpend).padEnd(12)}  ${String(project.bestAlternative ?? "none").padEnd(27).slice(0, 27)}  ${money(project.potentialSavings)}`,
    );
  });
  console.log("");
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

  if (command === "analyze") {
    if (!flags.file) throw new Error('Missing --file. Run "tokentab help" for usage.');
    const rows = parseUsageCsv(await readFile(String(flags.file), "utf8"));
    const result = analyzeUsage(rows);
    if (flags.json) console.log(JSON.stringify(result, null, 2));
    else printUsageAnalysis(result);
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
