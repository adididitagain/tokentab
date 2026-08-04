#!/usr/bin/env node

import { spawn } from "node:child_process";
import { appendFile, readFile, writeFile, mkdir } from "node:fs/promises";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";

const dataUrl = new URL("../data/pricing.json", import.meta.url);
const pricing = JSON.parse(await readFile(dataUrl, "utf8"));
const models = pricing.models;
const version = "1.0.0";
const dashboardDir = new URL("../public/dashboard/", import.meta.url);
const appHome = process.env.TOKENTAB_HOME || join(homedir(), ".tokentab");
const stateFile = join(appHome, "state.json");

function parseNumber(value, label) {
  const parsed = Number(String(value ?? "").replaceAll(",", ""));
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`${label} must be a positive number`);
  }
  return Math.round(parsed);
}

function parseLabel(value, label, fallback = "", maxLength = 160) {
  const parsed = String(value ?? "").trim() || fallback;
  if (parsed.length > maxLength) throw new Error(`${label} must be ${maxLength} characters or fewer`);
  return parsed;
}

function parseArgs(argv) {
  const command =
    argv[0] && !argv[0].startsWith("-") ? argv.shift() : "calculate";
  const flags = {};
  const positionals = [];

  while (argv.length) {
    const token = argv.shift();
    if (!token.startsWith("--")) {
      positionals.push(token);
      continue;
    }
    const key = token.slice(2);
    if (
      key === "batch" ||
      key === "json" ||
      key === "help" ||
      key === "no-open" ||
      key === "snapshot" ||
      key === "success" ||
      key === "failed" ||
      key === "tests-passed" ||
      key === "tests-failed" ||
      key === "allow-provider-data"
    ) {
      flags[key] = true;
      continue;
    }
    const value = argv.shift();
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`Missing value for --${key}`);
    }
    flags[key] = value;
  }

  return { command, flags, positionals };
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

function defaultState() {
  return {
    version: 2,
    lastSync: null,
    profile: {
      email: null,
      workspace: "Local workspace",
      updatedAt: null,
    },
    connections: {
      openai: { status: "not_connected", source: "Usage API", detail: "Set OPENAI_ADMIN_KEY" },
      anthropic: { status: "not_connected", source: "Admin API", detail: "Set ANTHROPIC_ADMIN_KEY" },
      google: { status: "not_connected", source: "Local event feed", detail: "Record Gemini responses locally" },
    },
    events: [],
  };
}

function discoverProviders(state) {
  const native = [
    {
      provider: "openai",
      label: "OpenAI API",
      authorization: "Organization Admin key",
      credential: "OPENAI_ADMIN_KEY",
      detected: Boolean(process.env.OPENAI_ADMIN_KEY),
    },
    {
      provider: "anthropic",
      label: "Anthropic API",
      authorization: "Organization Admin key",
      credential: "ANTHROPIC_ADMIN_KEY",
      detected: Boolean(process.env.ANTHROPIC_ADMIN_KEY),
    },
    {
      provider: "google",
      label: "Gemini / Google",
      authorization: "Per-response local event feed",
      credential: "POST /api/ingest",
      detected: state.events.some((event) => event.provider === "google"),
    },
  ];
  const custom = Object.entries(state.connections)
    .filter(([provider]) => !native.some((item) => item.provider === provider))
    .map(([provider, connection]) => ({
      provider,
      label: provider,
      authorization: "Universal metadata adapter",
      credential: "provider + model + cost_usd",
      detected: ["connected", "local_feed"].includes(connection.status),
    }));
  return [
    ...native.map((item) => ({
      ...item,
      status: state.connections[item.provider]?.status ?? "not_connected",
      detail: state.connections[item.provider]?.detail ?? "",
    })),
    ...custom.map((item) => ({
      ...item,
      status: state.connections[item.provider]?.status ?? "local_feed",
      detail: state.connections[item.provider]?.detail ?? "Receiving metadata-only events",
    })),
    {
      provider: "universal",
      label: "Any other AI provider",
      authorization: "Universal metadata adapter",
      credential: "provider + model + cost_usd",
      detected: custom.length > 0,
      status: custom.length > 0 ? "local_feed" : "available",
      detail: "OpenRouter, Groq, Mistral, Together, Bedrock, Azure, or any custom model",
    },
  ];
}

async function loadState() {
  try {
    const state = JSON.parse(await readFile(stateFile, "utf8"));
    return {
      ...defaultState(),
      ...state,
      profile: { ...defaultState().profile, ...(state.profile ?? {}) },
      connections: { ...defaultState().connections, ...(state.connections ?? {}) },
      events: Array.isArray(state.events) ? state.events : [],
    };
  } catch (error) {
    if (error?.code === "ENOENT") return defaultState();
    throw error;
  }
}

async function saveState(state) {
  await mkdir(appHome, { recursive: true, mode: 0o700 });
  await writeFile(stateFile, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
}

function normalizeEvent(input, source = "local") {
  const rawContentFields = ["prompt", "response", "content", "messages", "code"]
    .filter((field) => input[field] !== undefined);
  if (rawContentFields.length) {
    throw new Error(`Raw content is not accepted (${rawContentFields.join(", ")}). Send metadata only.`);
  }
  const requestedModel = parseLabel(input.model, "model", "", 128);
  const model = models.find((candidate) => candidate.id === requestedModel);
  const reported = Number(input.cost_usd ?? input.reportedCost);
  const customProvider = parseLabel(input.provider, "provider", "", 64).toLowerCase();
  if (!model && (!customProvider || !requestedModel)) {
    throw new Error(`Unknown model "${input.model ?? ""}". Custom models require a provider.`);
  }
  const requests = parseNumber(input.requests ?? 1, "requests");
  if (requests < 1) throw new Error("requests must be at least 1");
  const inputTokens = parseNumber(input.input_tokens ?? input.inputTokens ?? 0, "input");
  const cachedTokens = Math.min(
    parseNumber(input.cached_tokens ?? input.cachedTokens ?? 0, "cached"),
    inputTokens,
  );
  const outputTokens = parseNumber(input.output_tokens ?? input.outputTokens ?? 0, "output");
  const timestamp = new Date(input.timestamp ?? Date.now());
  if (Number.isNaN(timestamp.getTime())) throw new Error("timestamp must be a valid date");
  const hasOutcome = [
    "tasks", "success", "successes", "failed", "attempts",
    "duration_ms", "durationMs", "quality", "qualityScore", "tests_passed", "testsPassed",
  ].some((field) => input[field] !== undefined);
  let outcome = null;
  const taskId = parseLabel(input.task ?? input.taskId, "task", "", 160) || null;
  if (hasOutcome) {
    const tasks = parseNumber(input.tasks ?? 1, "tasks");
    if (tasks < 1) throw new Error("tasks must be at least 1 when recording an outcome");
    const explicitSuccess = input.success === true || String(input.success).toLowerCase() === "true";
    const explicitFailure = input.failed === true || String(input.failed).toLowerCase() === "true" || input.success === false;
    const successes = input.successes !== undefined
      ? parseNumber(input.successes, "successes")
      : explicitFailure
        ? 0
        : explicitSuccess
          ? tasks
          : 0;
    if (successes > tasks) throw new Error("successes cannot exceed tasks");
    const attempts = parseNumber(input.attempts ?? tasks, "attempts");
    if (attempts < tasks) throw new Error("attempts cannot be lower than tasks");
    const durationMs = parseNumber(input.duration_ms ?? input.durationMs ?? 0, "duration-ms");
    const qualityValue = input.quality ?? input.qualityScore;
    const qualityScore = qualityValue === undefined ? null : parseNumber(qualityValue, "quality");
    if (qualityScore !== null && qualityScore > 100) throw new Error("quality must be between 0 and 100");
    const testsValue = input.tests_passed ?? input.testsPassed;
    outcome = {
      taskId,
      tasks,
      successes,
      attempts,
      durationMs,
      qualityScore,
      testsPassed: testsValue === undefined
        ? null
        : typeof testsValue === "boolean"
          ? testsValue
          : String(testsValue).toLowerCase() === "true",
    };
  }
  return {
    id: input.id ?? `${source}-${timestamp.getTime()}-${Math.random().toString(36).slice(2, 9)}`,
    timestamp: timestamp.toISOString(),
    provider: model?.provider ?? customProvider,
    model: model?.id ?? requestedModel,
    project: parseLabel(input.project, "project", "Unassigned"),
    requests,
    inputTokens,
    cachedTokens,
    outputTokens,
    batch: Boolean(input.batch),
    reportedCost: Number.isFinite(reported) && reported >= 0 ? reported : null,
    taskId,
    outcome,
    source,
  };
}

function eventCost(event, candidateModel) {
  const currentModel = candidateModel ?? models.find((model) => model.id === event.model);
  if (event.reportedCost !== null && event.reportedCost !== undefined && !candidateModel) {
    return event.reportedCost;
  }
  if (!currentModel) return 0;
  return costForUsage(currentModel, event);
}

function outcomeMetrics(rows) {
  const tracked = rows.filter((event) => event.outcome);
  const trackedTaskIds = new Set(tracked.map((event) => event.taskId ?? event.outcome.taskId).filter(Boolean));
  const tasks = tracked.reduce((sum, event) => sum + event.outcome.tasks, 0);
  const successes = tracked.reduce((sum, event) => sum + event.outcome.successes, 0);
  const attempts = tracked.reduce((sum, event) => sum + event.outcome.attempts, 0);
  const totalDurationMs = tracked.reduce((sum, event) => sum + event.outcome.durationMs, 0);
  const trackedSpend = rows
    .filter((event) => event.outcome || trackedTaskIds.has(event.taskId))
    .reduce((sum, event) => sum + eventCost(event), 0);
  const qualityRows = tracked.filter((event) => event.outcome.qualityScore !== null);
  const qualityWeight = qualityRows.reduce((sum, event) => sum + event.outcome.tasks, 0);
  const tests = tracked.filter((event) => event.outcome.testsPassed !== null);
  const testedTasks = tests.reduce((sum, event) => sum + event.outcome.tasks, 0);
  const pairedTaskIds = [...new Set(tracked.map((event) => event.taskId ?? event.outcome.taskId).filter(Boolean))];
  return {
    tasks,
    successes,
    successRate: tasks ? successes / tasks * 100 : null,
    attemptsPerTask: tasks ? attempts / tasks : null,
    averageDurationMs: tasks ? totalDurationMs / tasks : null,
    qualityScore: qualityWeight
      ? qualityRows.reduce((sum, event) => sum + event.outcome.qualityScore * event.outcome.tasks, 0) / qualityWeight
      : null,
    testsPassRate: testedTasks
      ? tests.filter((event) => event.outcome.testsPassed).reduce((sum, event) => sum + event.outcome.tasks, 0) / testedTasks * 100
      : null,
    trackedSpend,
    costPerSuccess: successes ? trackedSpend / successes : null,
    pairedTaskIds,
  };
}

function pairedOutcomeStats(currentRows, alternativeRows) {
  const mapOutcomes = (rows) => new Map(rows
    .filter((event) => event.outcome && (event.taskId ?? event.outcome.taskId))
    .map((event) => [
      event.taskId ?? event.outcome.taskId,
      event.outcome.successes / Math.max(1, event.outcome.tasks),
    ]));
  const current = mapOutcomes(currentRows);
  const alternative = mapOutcomes(alternativeRows);
  const taskIds = [...current.keys()].filter((taskId) => alternative.has(taskId));
  const differences = taskIds.map((taskId) => alternative.get(taskId) - current.get(taskId));
  const mean = differences.length ? differences.reduce((sum, value) => sum + value, 0) / differences.length : null;
  const squaredDeviation = differences.length > 1
    ? differences.reduce((sum, value) => sum + (value - mean) ** 2, 0)
    : null;
  // A small continuity correction keeps an all-agreeing sample from claiming zero uncertainty.
  const margin = squaredDeviation === null
    ? null
    : 1.96 * Math.sqrt(squaredDeviation + 0.5) / differences.length;
  return {
    pairedTasks: taskIds.length,
    currentSuccessRate: taskIds.length ? taskIds.reduce((sum, taskId) => sum + current.get(taskId), 0) / taskIds.length * 100 : null,
    alternativeSuccessRate: taskIds.length ? taskIds.reduce((sum, taskId) => sum + alternative.get(taskId), 0) / taskIds.length * 100 : null,
    difference: mean === null ? null : mean * 100,
    lowerDifference: margin === null ? null : (mean - margin) * 100,
    upperDifference: margin === null ? null : (mean + margin) * 100,
  };
}

function buildDashboard(state) {
  const now = new Date();
  const start = new Date(now);
  start.setUTCDate(start.getUTCDate() - 29);
  start.setUTCHours(0, 0, 0, 0);
  const events = state.events
    .filter((event) => new Date(event.timestamp) >= start);

  const providerTotals = new Map([["openai", 0], ["anthropic", 0], ["google", 0]]);
  const projectGroups = new Map();
  const daily = new Map();
  let cachedTokens = 0;
  let inputTokens = 0;

  for (let offset = 0; offset < 30; offset += 1) {
    const date = new Date(start);
    date.setUTCDate(date.getUTCDate() + offset);
    daily.set(date.toISOString().slice(0, 10), { date: date.toISOString().slice(0, 10), openai: 0, anthropic: 0, google: 0 });
  }

  events.forEach((event) => {
    const spend = eventCost(event);
    providerTotals.set(event.provider, (providerTotals.get(event.provider) ?? 0) + spend);
    const date = event.timestamp.slice(0, 10);
    if (daily.has(date)) daily.get(date)[event.provider] = (daily.get(date)[event.provider] ?? 0) + spend;
    projectGroups.set(event.project, [...(projectGroups.get(event.project) ?? []), event]);
    cachedTokens += event.cachedTokens;
    inputTokens += event.inputTokens;
  });

  const projects = [...projectGroups.entries()].map(([name, rows]) => {
    const spend = rows.reduce((sum, event) => sum + eventCost(event), 0);
    const knownRows = rows.filter((event) => models.some((model) => model.id === event.model));
    const spendByModel = new Map();
    rows.forEach((event) => spendByModel.set(event.model, (spendByModel.get(event.model) ?? 0) + eventCost(event)));
    const primaryModelId = [...spendByModel.entries()].sort((left, right) => right[1] - left[1])[0]?.[0] ?? rows[0]?.model;
    const primaryModel = models.find((model) => model.id === primaryModelId);
    const candidates = knownRows.length === rows.length ? models
      .filter((candidate) => candidate.id !== primaryModelId)
      .filter((candidate) => knownRows.every((event) => {
        const averageInput = event.inputTokens / Math.max(1, event.requests);
        const averageOutput = event.outputTokens / Math.max(1, event.requests);
        return averageInput + averageOutput <= candidate.context && averageOutput <= candidate.maxOutput;
      }))
      .map((candidate) => ({
        model: candidate,
        cost: knownRows.reduce((sum, event) => sum + eventCost(event, candidate), 0),
      }))
      .sort((left, right) => left.cost - right.cost) : [];
    const best = candidates[0] ?? null;
    const currentModels = [...new Set(rows.map((event) => event.model))]
      .map((id) => models.find((model) => model.id === id) ?? {
        id,
        name: id,
        provider: rows.find((event) => event.model === id)?.provider ?? "custom",
      });
    const providers = [...new Set(currentModels.map((model) => model.provider))];
    const currentEfficiency = outcomeMetrics(rows.filter((event) => event.model === primaryModelId));
    const alternativeEfficiency = best
      ? outcomeMetrics(rows.filter((event) => event.model === best.model.id))
      : outcomeMetrics([]);
    const paired = best
      ? pairedOutcomeStats(
        rows.filter((event) => event.model === primaryModelId),
        rows.filter((event) => event.model === best.model.id),
      )
      : pairedOutcomeStats([], []);
    const pairedTasks = paired.pairedTasks;
    const priceSavings = Math.max(0, spend - (best?.cost ?? spend));
    const tolerance = Math.max(0, Number(process.env.TOKENTAB_QUALITY_TOLERANCE ?? 5));
    const minObserved = Math.max(3, Number(process.env.TOKENTAB_MIN_OBSERVED_TASKS ?? 10));
    const minVerified = Math.max(minObserved, Number(process.env.TOKENTAB_MIN_VERIFIED_TASKS ?? 30));
    const qualityFloor = paired.currentSuccessRate === null
      ? null
      : Math.max(0, paired.currentSuccessRate - tolerance);
    let recommendationStatus = priceSavings > 0 ? "price_only" : "current_best";
    if (priceSavings > 0 && currentEfficiency.tasks > 0) recommendationStatus = "needs_eval";
    if (priceSavings > 0 && pairedTasks >= minObserved && paired.alternativeSuccessRate !== null) {
      const pointEstimatePasses = paired.difference === null || paired.difference >= -tolerance;
      const testsPass = currentEfficiency.testsPassRate === null
        || (alternativeEfficiency.testsPassRate !== null
          && alternativeEfficiency.testsPassRate >= currentEfficiency.testsPassRate);
      recommendationStatus = pointEstimatePasses && testsPass ? "observed" : "rejected";
      if (pairedTasks >= minVerified) {
        const confidencePasses = paired.lowerDifference !== null && paired.lowerDifference >= -tolerance;
        recommendationStatus = confidencePasses && testsPass ? "verified" : "rejected";
      }
    }
    return {
      name,
      provider: providers.length === 1 ? providers[0] : currentModels[0]?.provider ?? "openai",
      models: currentModels.map((model) => model.name),
      requests: rows.reduce((sum, event) => sum + event.requests, 0),
      inputTokens: rows.reduce((sum, event) => sum + event.inputTokens, 0),
      outputTokens: rows.reduce((sum, event) => sum + event.outputTokens, 0),
      spend,
      primaryModel: primaryModel?.name ?? primaryModelId,
      bestAlternative: best?.model.name ?? null,
      bestProvider: best?.model.provider ?? null,
      bestCost: best?.cost ?? spend,
      savings: priceSavings,
      verifiedSavings: recommendationStatus === "verified" ? priceSavings : 0,
      recommendationStatus,
      pairedTasks,
      qualityFloor,
      confidence: {
        ...paired,
        tolerance,
        minObserved,
        minVerified,
      },
      efficiency: currentEfficiency,
      alternativeEfficiency,
    };
  }).sort((left, right) => right.spend - left.spend);

  const spend = projects.reduce((sum, project) => sum + project.spend, 0);
  const savings = projects.reduce((sum, project) => sum + project.savings, 0);
  const verifiedSavings = projects.reduce((sum, project) => sum + project.verifiedSavings, 0);
  const requests = projects.reduce((sum, project) => sum + project.requests, 0);
  const efficiency = outcomeMetrics(events);
  const activeDates = new Set(events.map((event) => event.timestamp.slice(0, 10))).size;
  const projected = activeDates > 0 ? spend / Math.max(1, activeDates) * 30 : 0;

  return {
    mode: "local",
    version,
    lastSync: state.lastSync,
    profile: state.profile,
    discovery: discoverProviders(state),
    connections: Object.entries(state.connections).map(([provider, connection]) => ({ provider, ...connection })),
    summary: {
      spend,
      projected,
      requests,
      cacheRate: inputTokens ? cachedTokens / inputTokens * 100 : 0,
      savings,
      verifiedSavings,
      trackedTasks: efficiency.tasks,
      successfulTasks: efficiency.successes,
      successRate: efficiency.successRate,
      costPerSuccess: efficiency.costPerSuccess,
      verifiedRecommendations: projects.filter((project) => project.recommendationStatus === "verified").length,
      budget: Number(process.env.TOKENTAB_MONTHLY_BUDGET ?? 10000),
      spendDelta: null,
    },
    providers: [...providerTotals.entries()]
      .map(([provider, providerSpend]) => ({ provider, spend: providerSpend }))
      .filter((item) => item.spend > 0),
    timeseries: [...daily.values()],
    projects,
  };
}

function apiHeaders(extra = {}) {
  return {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...extra,
  };
}

async function fetchJson(url, options) {
  const response = await fetch(url, options);
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`${response.status} ${response.statusText}${detail ? `: ${detail.slice(0, 180)}` : ""}`);
  }
  return response.json();
}

function evalExpectation(testCase) {
  const expectation = testCase.expect ?? testCase.expected;
  if (typeof expectation === "string") return { type: "exact", value: expectation };
  if (!expectation || typeof expectation !== "object") {
    throw new Error(`Eval case "${testCase.id ?? "unnamed"}" needs an expect rule`);
  }
  return expectation;
}

function scoreEvalOutput(output, expectation) {
  const actual = String(output ?? "").trim();
  const type = String(expectation.type ?? "exact").toLowerCase();
  const expected = String(expectation.value ?? "");
  const normalize = (value) => expectation.caseSensitive === false
    ? String(value).trim().toLowerCase()
    : String(value).trim();
  if (type === "exact") return normalize(actual) === normalize(expected);
  if (type === "contains") return normalize(actual).includes(normalize(expected));
  if (type === "regex") return new RegExp(expected, String(expectation.flags ?? "")).test(actual);
  if (type === "json-valid") {
    try {
      JSON.parse(actual);
      return true;
    } catch {
      return false;
    }
  }
  throw new Error(`Unsupported eval expectation type "${type}"`);
}

async function requestEvalModel(model, input, options = {}) {
  const maxTokens = Math.max(1, parseNumber(options.maxTokens ?? 1024, "max-tokens"));
  if (model.provider === "openai") {
    const key = process.env.OPENAI_API_KEY;
    if (!key) throw new Error("OPENAI_API_KEY is not set");
    const base = String(process.env.TOKENTAB_OPENAI_BASE_URL ?? "https://api.openai.com/v1").replace(/\/$/, "");
    const payload = await fetchJson(`${base}/responses`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${key}`,
        "content-type": "application/json",
        "user-agent": `TokenTab/${version} (https://github.com/adididitagain/tokentab)`,
      },
      body: JSON.stringify({ model: model.id, input, max_output_tokens: maxTokens, store: false }),
    });
    const output = payload.output_text ?? (payload.output ?? [])
      .flatMap((item) => item.content ?? [])
      .filter((item) => item.type === "output_text" || typeof item.text === "string")
      .map((item) => item.text ?? "")
      .join("");
    return {
      output,
      inputTokens: payload.usage?.input_tokens ?? 0,
      cachedTokens: payload.usage?.input_tokens_details?.cached_tokens ?? 0,
      outputTokens: payload.usage?.output_tokens ?? 0,
    };
  }
  if (model.provider === "anthropic") {
    const key = process.env.ANTHROPIC_API_KEY;
    if (!key) throw new Error("ANTHROPIC_API_KEY is not set");
    const base = String(process.env.TOKENTAB_ANTHROPIC_BASE_URL ?? "https://api.anthropic.com/v1").replace(/\/$/, "");
    const payload = await fetchJson(`${base}/messages`, {
      method: "POST",
      headers: {
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
        "user-agent": `TokenTab/${version} (https://github.com/adididitagain/tokentab)`,
      },
      body: JSON.stringify({
        model: model.id,
        max_tokens: maxTokens,
        messages: [{ role: "user", content: input }],
      }),
    });
    return {
      output: (payload.content ?? []).filter((item) => item.type === "text").map((item) => item.text ?? "").join(""),
      inputTokens: (payload.usage?.input_tokens ?? 0) + (payload.usage?.cache_creation_input_tokens ?? 0) + (payload.usage?.cache_read_input_tokens ?? 0),
      cachedTokens: payload.usage?.cache_read_input_tokens ?? 0,
      outputTokens: payload.usage?.output_tokens ?? 0,
    };
  }
  if (model.provider === "google") {
    const key = process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY;
    if (!key) throw new Error("GEMINI_API_KEY (or GOOGLE_API_KEY) is not set");
    const base = String(process.env.TOKENTAB_GOOGLE_BASE_URL ?? "https://generativelanguage.googleapis.com/v1beta").replace(/\/$/, "");
    const payload = await fetchJson(`${base}/models/${encodeURIComponent(model.id)}:generateContent`, {
      method: "POST",
      headers: {
        "x-goog-api-key": key,
        "content-type": "application/json",
        "user-agent": `TokenTab/${version} (https://github.com/adididitagain/tokentab)`,
      },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: input }] }],
        generationConfig: { maxOutputTokens: maxTokens },
        store: false,
      }),
    });
    return {
      output: (payload.candidates ?? []).flatMap((candidate) => candidate.content?.parts ?? []).map((part) => part.text ?? "").join(""),
      inputTokens: payload.usageMetadata?.promptTokenCount ?? 0,
      cachedTokens: payload.usageMetadata?.cachedContentTokenCount ?? 0,
      outputTokens: payload.usageMetadata?.candidatesTokenCount ?? 0,
    };
  }
  throw new Error(`Evals are not yet available for provider "${model.provider}"`);
}

async function runEvalSuite(flags) {
  if (!flags.file) throw new Error("Missing --file for eval suite");
  if (!flags.models) throw new Error("Missing --models for eval suite");
  if (!flags["allow-provider-data"]) {
    throw new Error("Eval prompts are sent to the selected providers. Re-run with --allow-provider-data after reviewing the suite");
  }
  const parsed = JSON.parse(await readFile(String(flags.file), "utf8"));
  const testCases = Array.isArray(parsed) ? parsed : parsed.cases;
  if (!Array.isArray(testCases) || !testCases.length) throw new Error("Eval file needs a non-empty cases array");
  const selected = String(flags.models).split(",").map((item) => item.trim()).filter(Boolean).map((id) => {
    const model = models.find((candidate) => candidate.id === id);
    if (!model) throw new Error(`Unknown eval model "${id}"`);
    return model;
  });
  const suiteName = String(parsed.name ?? "eval").trim() || "eval";
  const project = String(flags.project ?? parsed.project ?? suiteName).trim() || suiteName;
  const state = await loadState();
  const results = [];
  for (const testCase of testCases) {
    const id = String(testCase.id ?? "").trim();
    const input = String(testCase.input ?? "");
    if (!id || !input) throw new Error("Every eval case needs id and input fields");
    const expectation = evalExpectation(testCase);
    for (const model of selected) {
      const started = Date.now();
      try {
        const response = await requestEvalModel(model, input, { maxTokens: flags["max-tokens"] ?? parsed.maxTokens });
        const passed = scoreEvalOutput(response.output, expectation);
        const event = normalizeEvent({
          model: model.id,
          project,
          requests: 1,
          input_tokens: response.inputTokens,
          cached_tokens: response.cachedTokens,
          output_tokens: response.outputTokens,
          task: `${suiteName}:${id}`,
          success: passed,
          attempts: 1,
          duration_ms: Date.now() - started,
          quality: passed ? 100 : 0,
          tests_passed: passed,
        }, "eval");
        state.events.push(event);
        results.push({ case: id, model: model.id, provider: model.provider, passed, durationMs: event.outcome.durationMs, cost: eventCost(event) });
      } catch (error) {
        results.push({ case: id, model: model.id, provider: model.provider, passed: false, durationMs: Date.now() - started, cost: 0, error: error.message.slice(0, 180) });
      }
    }
  }
  state.lastSync = new Date().toISOString();
  await saveState(state);
  const summary = selected.map((model) => {
    const modelResults = results.filter((result) => result.model === model.id);
    const passed = modelResults.filter((result) => result.passed).length;
    return {
      model: model.id,
      provider: model.provider,
      passed,
      total: modelResults.length,
      passRate: modelResults.length ? passed / modelResults.length * 100 : 0,
      cost: modelResults.reduce((sum, result) => sum + result.cost, 0),
      errors: modelResults.filter((result) => result.error).length,
    };
  });
  return { suite: suiteName, project, cases: testCases.length, consent: "provider-data-allowed", summary, results };
}

function printEval(result) {
  console.log(`\n  EVAL SUITE      ${result.suite}`);
  console.log(`  CASES           ${result.cases}`);
  console.log("  CONTENT         sent to selected providers; never stored by TokenTab");
  console.log("");
  console.log("  MODEL                         PASS RATE     COST        ERRORS");
  console.log("  ────────────────────────────  ────────────  ──────────  ──────");
  result.summary.forEach((item) => {
    console.log(`  ${item.model.padEnd(28).slice(0, 28)}  ${`${item.passed}/${item.total} (${item.passRate.toFixed(0)}%)`.padEnd(12)}  ${money(item.cost).padEnd(10)}  ${item.errors}`);
  });
  console.log("\n  Results were added to the local efficiency dashboard.\n");
}

function ciReport(snapshot, limit) {
  const spendLimit = limit === undefined ? null : Number(String(limit).replaceAll(",", ""));
  if (spendLimit !== null && (!Number.isFinite(spendLimit) || spendLimit < 0)) {
    throw new Error("--fail-over must be a non-negative USD amount");
  }
  const exceeded = spendLimit !== null && snapshot.summary.spend > spendLimit;
  const projects = snapshot.projects.slice(0, 12).map((project) =>
    `| ${project.name.replaceAll("|", "\\|")} | ${money(project.spend)} | ${project.efficiency.successRate === null ? "—" : `${project.efficiency.successRate.toFixed(1)}%`} | ${project.recommendationStatus} |`,
  );
  const markdown = [
    "## TokenTab cost & quality report",
    "",
    `**Spend:** ${money(snapshot.summary.spend)} · **Requests:** ${snapshot.summary.requests.toLocaleString()} · **Cost/success:** ${snapshot.summary.costPerSuccess === null ? "—" : money(snapshot.summary.costPerSuccess)} · **Verified savings:** ${money(snapshot.summary.verifiedSavings)}`,
    "",
    "| Project | Spend | Success | Recommendation |",
    "| --- | ---: | ---: | --- |",
    ...(projects.length ? projects : ["| No local events | $0.00 | — | — |"]),
    "",
    spendLimit === null
      ? "No budget gate configured."
      : exceeded
        ? `❌ Spend exceeds the ${money(spendLimit)} gate.`
        : `✅ Spend is within the ${money(spendLimit)} gate.`,
    "",
  ].join("\n");
  return { exceeded, spendLimit, markdown, snapshot };
}

async function syncOpenAI(state) {
  const key = process.env.OPENAI_ADMIN_KEY;
  if (!key) {
    state.connections.openai = { status: "not_connected", source: "Usage API", detail: "Set OPENAI_ADMIN_KEY" };
    return 0;
  }
  const startTime = Math.floor((Date.now() - 29 * 86400000) / 1000);
  const url = new URL("https://api.openai.com/v1/organization/usage/completions");
  url.searchParams.set("start_time", String(startTime));
  url.searchParams.set("bucket_width", "1d");
  url.searchParams.set("limit", "31");
  url.searchParams.append("group_by[]", "model");
  url.searchParams.append("group_by[]", "project_id");
  const payload = await fetchJson(url, {
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
  });
  const nextEvents = [];
  for (const bucket of payload.data ?? []) {
    for (const result of bucket.results ?? []) {
      if (!models.some((model) => model.id === result.model)) continue;
      nextEvents.push(normalizeEvent({
        id: `openai-${bucket.start_time}-${result.project_id ?? "all"}-${result.model}`,
        timestamp: new Date(Number(bucket.start_time) * 1000).toISOString(),
        model: result.model,
        project: result.project_id ?? "OpenAI / unassigned",
        requests: result.num_model_requests ?? result.requests ?? 1,
        input_tokens: result.input_tokens ?? 0,
        cached_tokens: result.input_cached_tokens ?? result.cached_input_tokens ?? 0,
        output_tokens: result.output_tokens ?? 0,
        batch: Boolean(result.batch),
      }, "openai_api"));
    }
  }
  state.events = [...state.events.filter((event) => event.source !== "openai_api"), ...nextEvents];
  state.connections.openai = { status: "connected", source: "Usage API", detail: `${nextEvents.length} usage buckets` };
  return nextEvents.length;
}

async function syncAnthropic(state) {
  const key = process.env.ANTHROPIC_ADMIN_KEY;
  if (!key) {
    state.connections.anthropic = { status: "not_connected", source: "Admin API", detail: "Set ANTHROPIC_ADMIN_KEY" };
    return 0;
  }
  const startingAt = new Date(Date.now() - 29 * 86400000).toISOString();
  const endingAt = new Date().toISOString();
  const url = new URL("https://api.anthropic.com/v1/organizations/usage_report/messages");
  url.searchParams.set("starting_at", startingAt);
  url.searchParams.set("ending_at", endingAt);
  url.searchParams.set("bucket_width", "1d");
  url.searchParams.append("group_by[]", "model");
  url.searchParams.append("group_by[]", "workspace_id");
  const payload = await fetchJson(url, {
    headers: {
      "x-api-key": key,
      "anthropic-version": "2023-06-01",
      "user-agent": `TokenTab/${version} (https://github.com/adididitagain/tokentab)`,
    },
  });
  const nextEvents = [];
  for (const bucket of payload.data ?? []) {
    const results = bucket.results ?? bucket.usage ?? [];
    for (const result of results) {
      if (!models.some((model) => model.id === result.model)) continue;
      const starting = bucket.starting_at ?? bucket.start_time ?? startingAt;
      nextEvents.push(normalizeEvent({
        id: `anthropic-${starting}-${result.workspace_id ?? "all"}-${result.model}`,
        timestamp: starting,
        model: result.model,
        project: result.workspace_id ?? "Anthropic / default workspace",
        requests: result.requests ?? result.request_count ?? 1,
        input_tokens: (result.uncached_input_tokens ?? result.input_tokens ?? 0) + (result.cache_creation_input_tokens ?? 0) + (result.cache_read_input_tokens ?? 0),
        cached_tokens: result.cache_read_input_tokens ?? result.cached_input_tokens ?? 0,
        output_tokens: result.output_tokens ?? 0,
      }, "anthropic_api"));
    }
  }
  state.events = [...state.events.filter((event) => event.source !== "anthropic_api"), ...nextEvents];
  state.connections.anthropic = { status: "connected", source: "Admin API", detail: `${nextEvents.length} usage buckets` };
  return nextEvents.length;
}

async function syncProviders(state, onlyProvider = null) {
  const providers = onlyProvider ? [onlyProvider] : ["openai", "anthropic"];
  for (const provider of providers) {
    try {
      if (provider === "openai") await syncOpenAI(state);
      else if (provider === "anthropic") await syncAnthropic(state);
      else if (provider === "google") {
        state.connections.google = {
          status: state.events.some((event) => event.provider === "google") ? "local_feed" : "not_connected",
          source: "Local event feed",
          detail: state.events.some((event) => event.provider === "google") ? "Receiving Gemini usage" : "Use tokentab record or POST /api/ingest",
        };
      }
    } catch (error) {
      state.connections[provider] = {
        status: "error",
        source: provider === "openai" ? "Usage API" : "Admin API",
        detail: error.message.slice(0, 140),
      };
      if (onlyProvider) throw error;
    }
  }
  state.lastSync = new Date().toISOString();
  await saveState(state);
  return state;
}

function openBrowser(url) {
  const command = process.platform === "darwin"
    ? ["open", [url]]
    : process.platform === "win32"
      ? ["cmd", ["/c", "start", "", url]]
      : ["xdg-open", [url]];
  const child = spawn(command[0], command[1], { detached: true, stdio: "ignore" });
  child.unref();
}

async function readRequestBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 1_000_000) throw new Error("Request body exceeds 1 MB");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

async function serveDashboard(flags) {
  const requestedPort = parseNumber(flags.port ?? 3737, "port");
  const host = "127.0.0.1";
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? "/", `http://${host}`);
      if (request.method === "GET" && url.pathname === "/api/dashboard") {
        response.writeHead(200, apiHeaders());
        response.end(JSON.stringify(buildDashboard(await loadState())));
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/sync") {
        const state = await syncProviders(await loadState());
        response.writeHead(200, apiHeaders());
        response.end(JSON.stringify({ ok: true, lastSync: state.lastSync }));
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/onboard") {
        const payload = await readRequestBody(request);
        const state = await loadState();
        state.profile = {
          email: null,
          workspace: String(payload.workspace ?? "").trim() || state.profile.workspace || "Local workspace",
          updatedAt: new Date().toISOString(),
        };
        await syncProviders(state);
        response.writeHead(200, apiHeaders());
        response.end(JSON.stringify(buildDashboard(state)));
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/connect") {
        const payload = await readRequestBody(request);
        const provider = String(payload.provider ?? "").trim().toLowerCase();
        if (!["openai", "anthropic", "google"].includes(provider)) {
          throw new Error("This provider uses the universal local event adapter");
        }
        const state = await syncProviders(await loadState(), provider);
        response.writeHead(200, apiHeaders());
        response.end(JSON.stringify(buildDashboard(state)));
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/ingest") {
        const payload = await readRequestBody(request);
        const state = await loadState();
        const items = Array.isArray(payload) ? payload : [payload];
        const events = items.map((item) => normalizeEvent(item, "local"));
        state.events.push(...events);
        state.lastSync = new Date().toISOString();
        if (events.some((event) => event.provider === "google")) {
          state.connections.google = { status: "local_feed", source: "Local event feed", detail: "Receiving Gemini usage" };
        }
        events.forEach((event) => {
          if (!["openai", "anthropic", "google"].includes(event.provider)) {
            state.connections[event.provider] = {
              status: "local_feed",
              source: "Universal metadata adapter",
              detail: `Receiving ${event.provider} usage`,
            };
          }
        });
        await saveState(state);
        response.writeHead(202, apiHeaders());
        response.end(JSON.stringify({ accepted: events.length }));
        return;
      }

      const files = {
        "/": ["index.html", "text/html; charset=utf-8"],
        "/dashboard": ["index.html", "text/html; charset=utf-8"],
        "/dashboard/": ["index.html", "text/html; charset=utf-8"],
        "/dashboard/index.html": ["index.html", "text/html; charset=utf-8"],
        "/dashboard/dashboard.css": ["dashboard.css", "text/css; charset=utf-8"],
        "/dashboard/dashboard.js": ["dashboard.js", "text/javascript; charset=utf-8"],
      };
      if (request.method === "GET" && files[url.pathname]) {
        const [file, contentType] = files[url.pathname];
        response.writeHead(200, { "content-type": contentType, "cache-control": "no-cache" });
        response.end(await readFile(new URL(file, dashboardDir)));
        return;
      }
      if (request.method === "GET" && url.pathname === "/favicon.png") {
        response.writeHead(200, { "content-type": "image/png", "cache-control": "public, max-age=86400" });
        response.end(await readFile(new URL("../favicon.png", dashboardDir)));
        return;
      }
      response.writeHead(404, apiHeaders());
      response.end(JSON.stringify({ error: "Not found" }));
    } catch (error) {
      response.writeHead(500, apiHeaders());
      response.end(JSON.stringify({ error: error.message }));
    }
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(requestedPort, host, resolve);
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : requestedPort;
  const url = `http://${host}:${port}/`;
  console.log(`\n  TokenTab dashboard running at ${url}`);
  console.log("  Credentials and usage stay on this machine.\n");
  if (!flags["no-open"]) openBrowser(url);
  void syncProviders(await loadState()).catch(() => {});
  await new Promise((resolve) => {
    const stop = () => server.close(resolve);
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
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
  tokentab dashboard [--port 3737] [--no-open]
  tokentab onboard [--workspace <name>]
  tokentab connect <openai|anthropic|google>
  tokentab record --model <id> --input <tokens> --output <tokens> [options]
  tokentab eval --file <suite.json> --models <ids> --allow-provider-data
  tokentab ci [--fail-over <usd>] [--json]
  tokentab models [--json]

OPTIONS
  --cached <tokens>    Cached input tokens (included in --input)
  --requests <count>   Number of requests, default 1
  --batch              Apply eligible 50% batch rates
  --providers <list>   Comma-separated provider filter for compare
  --file <path>        Cross-provider usage CSV for analyze
  --project <name>     Project label for local usage records
  --provider <name>    Provider name for a custom model with --cost
  --task <id>          Anonymous task ID used to pair model evaluations
  --success            Mark the task outcome successful
  --failed             Mark the task outcome unsuccessful
  --attempts <count>   Attempts needed to finish the task
  --duration-ms <ms>   Total task duration in milliseconds
  --quality <0-100>    Optional user or test quality score
  --tests-passed       Mark local tests as passing
  --models <list>      Comma-separated model IDs for eval
  --max-tokens <count> Maximum output tokens per eval request, default 1024
  --allow-provider-data
                       Explicitly allow eval inputs to reach selected providers
  --fail-over <usd>    Exit 2 when locally tracked spend exceeds this amount
  --port <number>      Local dashboard port, default 3737
  --no-open            Start dashboard without opening the browser
  --snapshot           Print local dashboard data and exit
  --json               Machine-readable output

EXAMPLE
  tokentab calculate --model gpt-5.6-terra --input 18000 --cached 8000 \\
    --output 2000 --requests 12000

  export OPENAI_ADMIN_KEY="..."
  tokentab onboard --workspace "Acme AI"
  tokentab dashboard

  tokentab record --project agent --model gpt-5.6-terra --input 18000 \
    --output 2000 --task eval-42 --success --attempts 1 --tests-passed

  tokentab eval --file examples/evals.json \
    --models gpt-5.6-terra,claude-sonnet-5 --allow-provider-data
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
  const { command, flags, positionals } = parseArgs(process.argv.slice(2));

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

  if (command === "eval") {
    const result = await runEvalSuite(flags);
    if (flags.json) console.log(JSON.stringify(result, null, 2));
    else printEval(result);
    process.exit(result.summary.some((item) => item.errors > 0) ? 2 : 0);
  }

  if (command === "ci") {
    const report = ciReport(buildDashboard(await loadState()), flags["fail-over"]);
    if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, report.markdown);
    if (flags.json) {
      console.log(JSON.stringify({ exceeded: report.exceeded, spendLimit: report.spendLimit, summary: report.snapshot.summary, projects: report.snapshot.projects }, null, 2));
    } else {
      console.log(report.markdown);
    }
    process.exit(report.exceeded ? 2 : 0);
  }

  if (command === "record") {
    if (!flags.model) throw new Error("Missing --model");
    const state = await loadState();
    const event = normalizeEvent({
      model: flags.model,
      provider: flags.provider,
      project: flags.project,
      requests: flags.requests,
      input_tokens: flags.input,
      cached_tokens: flags.cached,
      output_tokens: flags.output,
      batch: Boolean(flags.batch),
      cost_usd: flags.cost,
      timestamp: flags.timestamp,
      task: flags.task,
      tasks: flags.tasks,
      successes: flags.successes,
      success: flags.success ? true : flags.failed ? false : undefined,
      failed: flags.failed ? true : undefined,
      attempts: flags.attempts,
      duration_ms: flags["duration-ms"],
      quality: flags.quality,
      tests_passed: flags["tests-passed"] ? true : flags["tests-failed"] ? false : undefined,
    });
    state.events.push(event);
    state.lastSync = new Date().toISOString();
    if (event.provider === "google") {
      state.connections.google = { status: "local_feed", source: "Local event feed", detail: "Receiving Gemini usage" };
    }
    if (!["openai", "anthropic", "google"].includes(event.provider)) {
      state.connections[event.provider] = { status: "local_feed", source: "Universal metadata adapter", detail: `Receiving ${event.provider} usage` };
    }
    await saveState(state);
    if (flags.json) console.log(JSON.stringify(event, null, 2));
    else console.log(`Recorded ${event.requests} ${event.provider} request${event.requests === 1 ? "" : "s"} for ${event.project}.`);
    process.exit(0);
  }

  if (command === "onboard") {
    const state = await loadState();
    state.profile = {
      email: null,
      workspace: String(flags.workspace ?? "").trim() || state.profile.workspace || "Local workspace",
      updatedAt: new Date().toISOString(),
    };
    await syncProviders(state);
    const discovery = discoverProviders(state);
    if (flags.json) {
      console.log(JSON.stringify({ profile: state.profile, providers: discovery }, null, 2));
    } else {
      const detected = discovery.filter((provider) => provider.detected).map((provider) => provider.label);
      console.log(`Workspace ${state.profile.workspace} saved locally.`);
      console.log(detected.length ? `Detected: ${detected.join(", ")}.` : "No provider credentials detected yet.");
      console.log("Every provider still requires its own explicit authorization; email is not used.");
    }
    process.exit(0);
  }

  if (command === "connect") {
    const provider = String(positionals[0] ?? flags.provider ?? "").toLowerCase();
    if (!["openai", "anthropic", "google"].includes(provider)) {
      throw new Error("Choose a provider: openai, anthropic, or google");
    }
    if (provider === "openai" && !process.env.OPENAI_ADMIN_KEY) {
      throw new Error("Set OPENAI_ADMIN_KEY in your environment, then run this command again");
    }
    if (provider === "anthropic" && !process.env.ANTHROPIC_ADMIN_KEY) {
      throw new Error("Set ANTHROPIC_ADMIN_KEY in your environment, then run this command again");
    }
    const state = await syncProviders(await loadState(), provider);
    const connection = state.connections[provider];
    console.log(`${provider} ${connection.status === "connected" || connection.status === "local_feed" ? "connected" : "configured"}: ${connection.detail}`);
    process.exit(0);
  }

  if (command === "dashboard") {
    if (flags.snapshot) {
      console.log(JSON.stringify(buildDashboard(await loadState()), null, 2));
      process.exit(0);
    }
    await serveDashboard(flags);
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
