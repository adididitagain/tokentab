#!/usr/bin/env node

import { spawn } from "node:child_process";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";

const dataUrl = new URL("../data/pricing.json", import.meta.url);
const pricing = JSON.parse(await readFile(dataUrl, "utf8"));
const models = pricing.models;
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
      key === "snapshot"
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
    version: 1,
    lastSync: null,
    connections: {
      openai: { status: "not_connected", source: "Usage API", detail: "Set OPENAI_ADMIN_KEY" },
      anthropic: { status: "not_connected", source: "Admin API", detail: "Set ANTHROPIC_ADMIN_KEY" },
      google: { status: "not_connected", source: "Local event feed", detail: "Record Gemini responses locally" },
    },
    events: [],
  };
}

async function loadState() {
  try {
    const state = JSON.parse(await readFile(stateFile, "utf8"));
    return {
      ...defaultState(),
      ...state,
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
  const model = models.find((candidate) => candidate.id === input.model);
  if (!model) throw new Error(`Unknown model "${input.model ?? ""}"`);
  const requests = parseNumber(input.requests ?? 1, "requests");
  if (requests < 1) throw new Error("requests must be at least 1");
  const inputTokens = parseNumber(input.input_tokens ?? input.inputTokens ?? 0, "input");
  const cachedTokens = Math.min(
    parseNumber(input.cached_tokens ?? input.cachedTokens ?? 0, "cached"),
    inputTokens,
  );
  const outputTokens = parseNumber(input.output_tokens ?? input.outputTokens ?? 0, "output");
  const reported = Number(input.cost_usd ?? input.reportedCost);
  const timestamp = new Date(input.timestamp ?? Date.now());
  if (Number.isNaN(timestamp.getTime())) throw new Error("timestamp must be a valid date");
  return {
    id: input.id ?? `${source}-${timestamp.getTime()}-${Math.random().toString(36).slice(2, 9)}`,
    timestamp: timestamp.toISOString(),
    provider: model.provider,
    model: model.id,
    project: String(input.project ?? "Unassigned").trim() || "Unassigned",
    requests,
    inputTokens,
    cachedTokens,
    outputTokens,
    batch: Boolean(input.batch),
    reportedCost: Number.isFinite(reported) && reported >= 0 ? reported : null,
    source,
  };
}

function eventCost(event, candidateModel) {
  const currentModel = candidateModel ?? models.find((model) => model.id === event.model);
  if (!currentModel) return 0;
  return event.reportedCost !== null && event.reportedCost !== undefined && !candidateModel
    ? event.reportedCost
    : costForUsage(currentModel, event);
}

function buildDashboard(state) {
  const now = new Date();
  const start = new Date(now);
  start.setUTCDate(start.getUTCDate() - 29);
  start.setUTCHours(0, 0, 0, 0);
  const events = state.events
    .filter((event) => new Date(event.timestamp) >= start)
    .filter((event) => models.some((model) => model.id === event.model));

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
    if (daily.has(date)) daily.get(date)[event.provider] += spend;
    projectGroups.set(event.project, [...(projectGroups.get(event.project) ?? []), event]);
    cachedTokens += event.cachedTokens;
    inputTokens += event.inputTokens;
  });

  const projects = [...projectGroups.entries()].map(([name, rows]) => {
    const spend = rows.reduce((sum, event) => sum + eventCost(event), 0);
    const candidates = models
      .filter((candidate) => rows.every((event) => {
        const averageInput = event.inputTokens / Math.max(1, event.requests);
        const averageOutput = event.outputTokens / Math.max(1, event.requests);
        return averageInput + averageOutput <= candidate.context && averageOutput <= candidate.maxOutput;
      }))
      .map((candidate) => ({
        model: candidate,
        cost: rows.reduce((sum, event) => sum + eventCost(event, candidate), 0),
      }))
      .sort((left, right) => left.cost - right.cost);
    const best = candidates[0] ?? null;
    const currentModels = [...new Set(rows.map((event) => event.model))]
      .map((id) => models.find((model) => model.id === id))
      .filter(Boolean);
    const providers = [...new Set(currentModels.map((model) => model.provider))];
    return {
      name,
      provider: providers.length === 1 ? providers[0] : currentModels[0]?.provider ?? "openai",
      models: currentModels.map((model) => model.name),
      requests: rows.reduce((sum, event) => sum + event.requests, 0),
      inputTokens: rows.reduce((sum, event) => sum + event.inputTokens, 0),
      outputTokens: rows.reduce((sum, event) => sum + event.outputTokens, 0),
      spend,
      bestAlternative: best?.model.name ?? null,
      bestProvider: best?.model.provider ?? null,
      bestCost: best?.cost ?? spend,
      savings: Math.max(0, spend - (best?.cost ?? spend)),
    };
  }).sort((left, right) => right.spend - left.spend);

  const spend = projects.reduce((sum, project) => sum + project.spend, 0);
  const savings = projects.reduce((sum, project) => sum + project.savings, 0);
  const requests = projects.reduce((sum, project) => sum + project.requests, 0);
  const activeDates = new Set(events.map((event) => event.timestamp.slice(0, 10))).size;
  const projected = activeDates > 0 ? spend / Math.max(1, activeDates) * 30 : 0;

  return {
    mode: "local",
    version: "0.2.0",
    lastSync: state.lastSync,
    connections: Object.entries(state.connections).map(([provider, connection]) => ({ provider, ...connection })),
    summary: {
      spend,
      projected,
      requests,
      cacheRate: inputTokens ? cachedTokens / inputTokens * 100 : 0,
      savings,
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
      "user-agent": "TokenTab/0.2.0 (https://github.com/tokentab)",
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
        input_tokens: (result.uncached_input_tokens ?? result.input_tokens ?? 0) + (result.cache_read_input_tokens ?? 0),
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
  tokentab connect <openai|anthropic|google>
  tokentab record --model <id> --input <tokens> --output <tokens> [options]
  tokentab models [--json]

OPTIONS
  --cached <tokens>    Cached input tokens (included in --input)
  --requests <count>   Number of requests, default 1
  --batch              Apply eligible 50% batch rates
  --providers <list>   Comma-separated provider filter for compare
  --file <path>        Cross-provider usage CSV for analyze
  --project <name>     Project label for local usage records
  --port <number>      Local dashboard port, default 3737
  --no-open            Start dashboard without opening the browser
  --snapshot           Print local dashboard data and exit
  --json               Machine-readable output

EXAMPLE
  tokentab calculate --model gpt-5.6-terra --input 18000 --cached 8000 \\
    --output 2000 --requests 12000

  export OPENAI_ADMIN_KEY="..."
  tokentab connect openai
  tokentab dashboard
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

  if (command === "record") {
    if (!flags.model) throw new Error("Missing --model");
    const state = await loadState();
    const event = normalizeEvent({
      model: flags.model,
      project: flags.project,
      requests: flags.requests,
      input_tokens: flags.input,
      cached_tokens: flags.cached,
      output_tokens: flags.output,
      batch: Boolean(flags.batch),
      cost_usd: flags.cost,
      timestamp: flags.timestamp,
    });
    state.events.push(event);
    state.lastSync = new Date().toISOString();
    if (event.provider === "google") {
      state.connections.google = { status: "local_feed", source: "Local event feed", detail: "Receiving Gemini usage" };
    }
    await saveState(state);
    if (flags.json) console.log(JSON.stringify(event, null, 2));
    else console.log(`Recorded ${event.requests} ${event.provider} request${event.requests === 1 ? "" : "s"} for ${event.project}.`);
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
