"use client";

import { useEffect, useMemo, useState } from "react";
import pricingData from "@/data/pricing.json";

type Provider = "openai" | "anthropic" | "google";
type BillingMode = "standard" | "batch";

type PricingModel = {
  id: string;
  name: string;
  provider: Provider;
  tier: string;
  input: number;
  cachedInput: number;
  output: number;
  context: number;
  maxOutput: number;
  batch: boolean;
  note?: string;
  longContext?: {
    threshold: number;
    inputMultiplier: number;
    outputMultiplier: number;
  };
};

type CostBreakdown = {
  input: number;
  cached: number;
  output: number;
  total: number;
  perRequest: number;
  longContext: boolean;
};

type UsageRow = {
  project: string;
  provider: Provider;
  model: PricingModel;
  requests: number;
  inputTokens: number;
  cachedTokens: number;
  outputTokens: number;
  billing: BillingMode;
  reportedCost: number | null;
};

type UsageAnalysis = {
  projects: Array<{
    name: string;
    models: string[];
    requests: number;
    currentSpend: number;
    bestModel: PricingModel | null;
    bestCost: number;
    savings: number;
  }>;
  providerSpend: Array<{ provider: Provider; spend: number }>;
  totalSpend: number;
  totalRequests: number;
  totalSavings: number;
  reportedRows: number;
};

const models = pricingData.models as PricingModel[];

const usageTemplate = `project,provider,model,requests,input_tokens,cached_tokens,output_tokens,billing,cost_usd
Support copilot,openai,gpt-5.6-terra,82000,1476000000,656000000,164000000,standard,
Docs search,anthropic,claude-sonnet-5,28000,364000000,112000000,56000000,standard,`;

const demoUsage = `project,provider,model,requests,input_tokens,cached_tokens,output_tokens,billing,cost_usd
Support copilot,openai,gpt-5.6-terra,82000,1476000000,656000000,164000000,standard,4712.44
Docs search,anthropic,claude-sonnet-5,28000,364000000,112000000,56000000,standard,1086.40
Batch enrichment,google,gemini-3.5-flash,140000,1260000000,420000000,112000000,batch,1165.50`;

const providerMeta: Record<
  Provider,
  { label: string; mark: string; className: string }
> = {
  openai: { label: "OpenAI", mark: "O", className: "openai" },
  anthropic: { label: "Anthropic", mark: "A", className: "anthropic" },
  google: { label: "Google", mark: "G", className: "google" },
};

const compactNumber = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
});

const wholeNumber = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 0,
});

function clampNumber(value: number, min = 0, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function calculateCost(
  model: PricingModel,
  inputTokens: number,
  cachedTokens: number,
  outputTokens: number,
  requests: number,
  billing: BillingMode,
): CostBreakdown {
  const safeInput = clampNumber(inputTokens);
  const safeCached = clampNumber(cachedTokens, 0, safeInput);
  const safeOutput = clampNumber(outputTokens);
  const safeRequests = clampNumber(requests);
  const longContext =
    Boolean(model.longContext) &&
    safeInput > (model.longContext?.threshold ?? Infinity);
  const inputMultiplier = longContext
    ? (model.longContext?.inputMultiplier ?? 1)
    : 1;
  const outputMultiplier = longContext
    ? (model.longContext?.outputMultiplier ?? 1)
    : 1;
  const billingMultiplier = billing === "batch" && model.batch ? 0.5 : 1;

  const input =
    ((safeInput - safeCached) / 1_000_000) *
    model.input *
    inputMultiplier *
    billingMultiplier *
    safeRequests;
  const cached =
    (safeCached / 1_000_000) *
    model.cachedInput *
    inputMultiplier *
    billingMultiplier *
    safeRequests;
  const output =
    (safeOutput / 1_000_000) *
    model.output *
    outputMultiplier *
    billingMultiplier *
    safeRequests;
  const total = input + cached + output;

  return {
    input,
    cached,
    output,
    total,
    perRequest: safeRequests > 0 ? total / safeRequests : 0,
    longContext,
  };
}

function calculateUsageCost(model: PricingModel, row: UsageRow) {
  const requests = Math.max(1, row.requests);
  const averageInput = row.inputTokens / requests;
  const averageOutput = row.outputTokens / requests;
  const longContext =
    Boolean(model.longContext) &&
    averageInput > (model.longContext?.threshold ?? Infinity);
  const inputMultiplier = longContext
    ? (model.longContext?.inputMultiplier ?? 1)
    : 1;
  const outputMultiplier = longContext
    ? (model.longContext?.outputMultiplier ?? 1)
    : 1;
  const billingMultiplier = row.billing === "batch" && model.batch ? 0.5 : 1;
  const cached = Math.min(row.cachedTokens, row.inputTokens);

  return (
    (((row.inputTokens - cached) / 1_000_000) *
      model.input *
      inputMultiplier +
      (cached / 1_000_000) * model.cachedInput * inputMultiplier +
      (row.outputTokens / 1_000_000) *
        model.output *
        outputMultiplier) *
    billingMultiplier
  );
}

function parseCsvRows(text: string) {
  const rows: string[][] = [];
  let row: string[] = [];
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

  if (quoted) throw new Error("The CSV contains an unclosed quote.");
  row.push(value.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

function normalizeHeader(value: string) {
  return value
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

function parseUsageCsv(text: string) {
  const errors: string[] = [];
  let rawRows: string[][];

  try {
    rawRows = parseCsvRows(text);
  } catch (error) {
    return {
      rows: [] as UsageRow[],
      errors: [error instanceof Error ? error.message : "Could not read CSV."],
    };
  }

  if (rawRows.length < 2) {
    return { rows: [] as UsageRow[], errors: ["Add a header and at least one usage row."] };
  }

  const headers = rawRows[0].map(normalizeHeader);
  const column = (...aliases: string[]) =>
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
    .filter(([, index]) => Number(index) < 0)
    .map(([label]) => label);

  if (missing.length) {
    return {
      rows: [] as UsageRow[],
      errors: [`Missing required column${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}.`],
    };
  }

  const parseNumber = (value: string | undefined) =>
    Number(String(value ?? "").replace(/[$,\s]/g, ""));

  const rows = rawRows.slice(1).flatMap((values, index) => {
    const line = index + 2;
    const modelId = values[columns.model]?.trim();
    const model = models.find((candidate) => candidate.id === modelId);
    if (!model) {
      errors.push(`Row ${line}: unknown model “${modelId || "blank"}”.`);
      return [];
    }

    const requestCount = parseNumber(values[columns.requests]);
    const input = parseNumber(values[columns.input]);
    const cached = columns.cached >= 0 ? parseNumber(values[columns.cached]) : 0;
    const output = parseNumber(values[columns.output]);
    if (
      !Number.isFinite(requestCount) ||
      requestCount <= 0 ||
      !Number.isFinite(input) ||
      input < 0 ||
      !Number.isFinite(cached) ||
      cached < 0 ||
      !Number.isFinite(output) ||
      output < 0
    ) {
      errors.push(`Row ${line}: token totals and requests must be valid positive numbers.`);
      return [];
    }

    const providerValue = values[columns.provider]?.trim().toLowerCase();
    if (providerValue && providerValue !== model.provider) {
      errors.push(`Row ${line}: provider does not match ${model.id}; catalog provider used.`);
    }
    const billingValue = values[columns.billing]?.trim().toLowerCase();
    const reportedCostValue = columns.cost >= 0 ? values[columns.cost]?.trim() : "";
    const reportedCost = reportedCostValue ? parseNumber(reportedCostValue) : NaN;

    return [
      {
        project: values[columns.project]?.trim() || "Unassigned",
        provider: model.provider,
        model,
        requests: Math.round(requestCount),
        inputTokens: input,
        cachedTokens: Math.min(cached, input),
        outputTokens: output,
        billing: billingValue === "batch" ? "batch" : "standard",
        reportedCost:
          Number.isFinite(reportedCost) && reportedCost >= 0 ? reportedCost : null,
      } satisfies UsageRow,
    ];
  });

  return { rows, errors };
}

function analyzeUsage(rows: UsageRow[]): UsageAnalysis {
  const grouped = new Map<string, UsageRow[]>();
  rows.forEach((row) => {
    grouped.set(row.project, [...(grouped.get(row.project) ?? []), row]);
  });

  const projects = [...grouped.entries()]
    .map(([name, projectRows]) => {
      const currentSpend = projectRows.reduce(
        (total, row) => total + (row.reportedCost ?? calculateUsageCost(row.model, row)),
        0,
      );
      const candidates = models
        .filter((model) =>
          projectRows.every((row) => {
            const averageInput = row.inputTokens / row.requests;
            const averageOutput = row.outputTokens / row.requests;
            return averageInput + averageOutput <= model.context && averageOutput <= model.maxOutput;
          }),
        )
        .map((model) => ({
          model,
          cost: projectRows.reduce(
            (total, row) => total + calculateUsageCost(model, row),
            0,
          ),
        }))
        .sort((left, right) => left.cost - right.cost);
      const best = candidates[0] ?? null;

      return {
        name,
        models: [...new Set(projectRows.map((row) => row.model.name))],
        requests: projectRows.reduce((total, row) => total + row.requests, 0),
        currentSpend,
        bestModel: best?.model ?? null,
        bestCost: best?.cost ?? currentSpend,
        savings: Math.max(0, currentSpend - (best?.cost ?? currentSpend)),
      };
    })
    .sort((left, right) => right.currentSpend - left.currentSpend);

  const providerSpend = (["openai", "anthropic", "google"] as Provider[])
    .map((provider) => ({
      provider,
      spend: rows
        .filter((row) => row.provider === provider)
        .reduce(
          (total, row) => total + (row.reportedCost ?? calculateUsageCost(row.model, row)),
          0,
        ),
    }))
    .filter((item) => item.spend > 0);

  return {
    projects,
    providerSpend,
    totalSpend: projects.reduce((total, project) => total + project.currentSpend, 0),
    totalRequests: projects.reduce((total, project) => total + project.requests, 0),
    totalSavings: projects.reduce((total, project) => total + project.savings, 0),
    reportedRows: rows.filter((row) => row.reportedCost !== null).length,
  };
}

function formatMoney(value: number, compact = false) {
  if (!Number.isFinite(value)) return "$0.00";
  if (value === 0) return "$0.00";
  if (value < 0.01) return `$${value.toFixed(4)}`;
  if (compact && value >= 100_000) {
    return `$${compactNumber.format(value)}`;
  }
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: value >= 100 ? 0 : 2,
    maximumFractionDigits: value >= 100 ? 0 : 2,
  }).format(value);
}

function NumberField({
  id,
  label,
  value,
  onChange,
  hint,
  max,
}: {
  id: string;
  label: string;
  value: number;
  onChange: (next: number) => void;
  hint: string;
  max?: number;
}) {
  return (
    <label className="field" htmlFor={id}>
      <span className="field-label">
        {label}
        <small>{hint}</small>
      </span>
      <span className="field-input-wrap">
        <input
          id={id}
          inputMode="numeric"
          min={0}
          max={max}
          step={100}
          type="number"
          value={value}
          onChange={(event) =>
            onChange(clampNumber(Number(event.target.value), 0, max))
          }
        />
        <span className="field-unit">tokens</span>
      </span>
    </label>
  );
}

export default function Home() {
  const [modelId, setModelId] = useState("gpt-5.6-terra");
  const [inputTokens, setInputTokens] = useState(18_000);
  const [cachedTokens, setCachedTokens] = useState(8_000);
  const [outputTokens, setOutputTokens] = useState(2_000);
  const [requests, setRequests] = useState(12_000);
  const [billing, setBilling] = useState<BillingMode>("standard");
  const [providerFilter, setProviderFilter] = useState<Provider | "all">("all");
  const [copied, setCopied] = useState<"url" | "cli" | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [usageCsv, setUsageCsv] = useState(demoUsage);
  const [usageSource, setUsageSource] = useState("Demo workspace");

  const selectedModel =
    models.find((model) => model.id === modelId) ?? models[0];

  const breakdown = useMemo(
    () =>
      calculateCost(
        selectedModel,
        inputTokens,
        cachedTokens,
        outputTokens,
        requests,
        billing,
      ),
    [
      selectedModel,
      inputTokens,
      cachedTokens,
      outputTokens,
      requests,
      billing,
    ],
  );

  const comparisons = useMemo(
    () =>
      models
        .filter(
          (model) =>
            providerFilter === "all" || model.provider === providerFilter,
        )
        .map((model) => ({
          model,
          cost: calculateCost(
            model,
            inputTokens,
            cachedTokens,
            outputTokens,
            requests,
            billing,
          ),
        }))
        .sort((a, b) => a.cost.total - b.cost.total),
    [
      providerFilter,
      inputTokens,
      cachedTokens,
      outputTokens,
      requests,
      billing,
    ],
  );

  const cliCommand =
    "npx --yes --package=github:adididitagain/tokentab#v1.0.0 tokentab dashboard";
  const parsedUsage = useMemo(() => parseUsageCsv(usageCsv), [usageCsv]);
  const usageAnalysis = useMemo(
    () => analyzeUsage(parsedUsage.rows),
    [parsedUsage.rows],
  );

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const nextModel = params.get("model");
    if (nextModel && models.some((model) => model.id === nextModel)) {
      setModelId(nextModel);
    }
    if (params.has("input"))
      setInputTokens(clampNumber(Number(params.get("input"))));
    if (params.has("cached"))
      setCachedTokens(clampNumber(Number(params.get("cached"))));
    if (params.has("output"))
      setOutputTokens(clampNumber(Number(params.get("output"))));
    if (params.has("requests"))
      setRequests(clampNumber(Number(params.get("requests"))));
    if (params.get("billing") === "batch") setBilling("batch");
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    const params = new URLSearchParams();
    params.set("model", selectedModel.id);
    params.set("input", String(inputTokens));
    params.set("cached", String(Math.min(cachedTokens, inputTokens)));
    params.set("output", String(outputTokens));
    params.set("requests", String(requests));
    if (billing === "batch") params.set("billing", "batch");
    window.history.replaceState(null, "", `?${params.toString()}`);
  }, [
    hydrated,
    selectedModel.id,
    inputTokens,
    cachedTokens,
    outputTokens,
    requests,
    billing,
  ]);

  useEffect(() => {
    if (cachedTokens > inputTokens) setCachedTokens(inputTokens);
  }, [cachedTokens, inputTokens]);

  async function copyText(value: string, kind: "url" | "cli") {
    await navigator.clipboard.writeText(value);
    setCopied(kind);
    window.setTimeout(() => setCopied(null), 1600);
  }

  async function importUsageFile(file: File | undefined) {
    if (!file) return;
    setUsageCsv(await file.text());
    setUsageSource(file.name);
  }

  function downloadUsageTemplate() {
    const blob = new Blob([usageTemplate], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "tokentab-usage-template.csv";
    anchor.click();
    URL.revokeObjectURL(url);
  }

  const maxBreakdown = Math.max(
    breakdown.input,
    breakdown.cached,
    breakdown.output,
    0.0001,
  );
  const maxProviderSpend = Math.max(
    ...usageAnalysis.providerSpend.map((item) => item.spend),
    0.0001,
  );

  return (
    <main>
      <header className="site-header">
        <a className="brand" href="#top" aria-label="TokenTab home">
          <span className="brand-mark">T/</span>
          <span>tokentab</span>
        </a>
        <nav aria-label="Primary navigation">
          <a href="/dashboard/index.html">Live dashboard</a>
          <a href="#compare">Compare</a>
          <a href="#optimizer">Optimize</a>
          <a href="#cli">CLI</a>
        </nav>
        <a
          className="header-cta"
          href="https://github.com/adididitagain/tokentab"
          target="_blank"
          rel="noreferrer"
        >
          <span>Star on GitHub</span>
          <b>OSS ↗</b>
        </a>
      </header>

      <section className="hero" id="top">
        <div className="eyebrow">
          <span className="live-dot" />
          Pricing verified {pricingData.updatedLabel}
          <span className="eyebrow-separator">/</span>
          {models.length} current models
        </div>
        <div className="hero-grid">
          <div>
            <h1>
              One dashboard.
              <br />
              <em>Every model bill.</em>
            </h1>
          </div>
          <div className="hero-copy">
            <p>
              Track OpenAI, Claude, Gemini, and custom clients live—then compare
              cost per successful task, not merely cost per token.
            </p>
            <div className="hero-actions">
              <a href="/dashboard/index.html">Explore live dashboard <span>→</span></a>
              <a href="#cli">Launch from the CLI</a>
              <a
                href="https://github.com/adididitagain/tokentab"
                target="_blank"
                rel="noreferrer"
              >
                View source <span>↗</span>
              </a>
            </div>
            <div className="hero-proof">
              <span>Keys stay local</span>
              <span>Quality-aware</span>
              <a
                href="https://github.com/adididitagain/tokentab"
                target="_blank"
                rel="noreferrer"
              >
                Open source on GitHub ↗
              </a>
            </div>
          </div>
        </div>
      </section>

      <section className="calculator-shell" aria-label="LLM cost calculator">
        <div className="calculator-inputs">
          <div className="panel-heading">
            <span className="step-number">01</span>
            <div>
              <h2>Shape your workload</h2>
              <p>Every figure is per request unless noted.</p>
            </div>
          </div>

          <label className="model-field" htmlFor="model">
            <span className="field-label">
              Model
              <small>current API ID</small>
            </span>
            <span className="select-wrap">
              <span
                className={`provider-mark ${providerMeta[selectedModel.provider].className}`}
              >
                {providerMeta[selectedModel.provider].mark}
              </span>
              <select
                id="model"
                value={selectedModel.id}
                onChange={(event) => setModelId(event.target.value)}
              >
                {(["openai", "anthropic", "google"] as Provider[]).map(
                  (provider) => (
                    <optgroup
                      key={provider}
                      label={providerMeta[provider].label}
                    >
                      {models
                        .filter((model) => model.provider === provider)
                        .map((model) => (
                          <option key={model.id} value={model.id}>
                            {model.name}
                          </option>
                        ))}
                    </optgroup>
                  ),
                )}
              </select>
              <span className="select-chevron">⌄</span>
            </span>
          </label>

          <div className="field-grid">
            <NumberField
              id="input"
              label="Input"
              hint="prompt + context"
              value={inputTokens}
              onChange={setInputTokens}
            />
            <NumberField
              id="cached"
              label="Cached input"
              hint="cache hits / reads"
              value={Math.min(cachedTokens, inputTokens)}
              max={inputTokens}
              onChange={setCachedTokens}
            />
            <NumberField
              id="output"
              label="Output"
              hint="includes reasoning"
              value={outputTokens}
              onChange={setOutputTokens}
            />
            <label className="field" htmlFor="requests">
              <span className="field-label">
                Volume
                <small>requests / month</small>
              </span>
              <span className="field-input-wrap">
                <input
                  id="requests"
                  inputMode="numeric"
                  min={0}
                  step={100}
                  type="number"
                  value={requests}
                  onChange={(event) =>
                    setRequests(clampNumber(Number(event.target.value)))
                  }
                />
                <span className="field-unit">calls</span>
              </span>
            </label>
          </div>

          <div className="billing-row">
            <div>
              <span className="billing-label">Processing</span>
              <small>Batch is async and 50% off eligible token rates.</small>
            </div>
            <div className="segmented" role="group" aria-label="Processing mode">
              <button
                className={billing === "standard" ? "active" : ""}
                type="button"
                onClick={() => setBilling("standard")}
              >
                Standard
              </button>
              <button
                className={billing === "batch" ? "active" : ""}
                type="button"
                onClick={() => setBilling("batch")}
              >
                Batch
                <span>−50%</span>
              </button>
            </div>
          </div>

          {selectedModel.note && (
            <p className="model-note">
              <span>Note</span>
              {selectedModel.note}
            </p>
          )}
        </div>

        <aside className="receipt" aria-live="polite">
          <div className="receipt-topline">
            <span>Monthly estimate</span>
            <span>USD</span>
          </div>
          <div className="total">{formatMoney(breakdown.total, true)}</div>
          <div className="per-request">
            {formatMoney(breakdown.perRequest)} per request
            {breakdown.longContext && (
              <span className="context-alert">long-context rates applied</span>
            )}
          </div>

          <div className="cost-bars">
            {[
              { label: "Uncached input", value: breakdown.input, key: "input" },
              { label: "Cached input", value: breakdown.cached, key: "cached" },
              { label: "Output", value: breakdown.output, key: "output" },
            ].map((item) => (
              <div className="cost-row" key={item.key}>
                <div className="cost-label">
                  <span>{item.label}</span>
                  <b>{formatMoney(item.value, true)}</b>
                </div>
                <div className="bar-track">
                  <span
                    className={`bar ${item.key}`}
                    style={{
                      width: `${Math.max(2, (item.value / maxBreakdown) * 100)}%`,
                    }}
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="rate-card">
            <div>
              <span>Input / MTok</span>
              <b>${selectedModel.input.toFixed(2)}</b>
            </div>
            <div>
              <span>Cached / MTok</span>
              <b>${selectedModel.cachedInput.toFixed(3)}</b>
            </div>
            <div>
              <span>Output / MTok</span>
              <b>${selectedModel.output.toFixed(2)}</b>
            </div>
          </div>

          <div className="receipt-actions">
            <button
              type="button"
              onClick={() => copyText(window.location.href, "url")}
            >
              <span>{copied === "url" ? "Copied" : "Copy share link"}</span>
              <span>{copied === "url" ? "✓" : "↗"}</span>
            </button>
            <a href="#compare">Compare all models ↓</a>
          </div>
        </aside>
      </section>

      <section className="comparison-section" id="compare">
        <div className="section-heading">
          <div>
            <span className="step-number">02</span>
            <h2>Same workload. Every model.</h2>
          </div>
          <p>
            Sorted by your estimated monthly bill—not a marketing benchmark.
          </p>
        </div>

        <div className="comparison-controls">
          <div className="filter-group" role="group" aria-label="Filter provider">
            {(["all", "openai", "anthropic", "google"] as const).map(
              (provider) => (
                <button
                  type="button"
                  key={provider}
                  className={providerFilter === provider ? "active" : ""}
                  onClick={() => setProviderFilter(provider)}
                >
                  {provider === "all"
                    ? "All providers"
                    : providerMeta[provider].label}
                </button>
              ),
            )}
          </div>
          <span className="scenario-summary">
            {compactNumber.format(requests)} calls ·{" "}
            {compactNumber.format(inputTokens)} in ·{" "}
            {compactNumber.format(outputTokens)} out
          </span>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Model</th>
                <th>Input / MTok</th>
                <th>Cache read</th>
                <th>Output / MTok</th>
                <th>Your monthly cost</th>
              </tr>
            </thead>
            <tbody>
              {comparisons.map(({ model, cost }, index) => (
                <tr
                  key={model.id}
                  className={model.id === selectedModel.id ? "selected-row" : ""}
                  onClick={() => setModelId(model.id)}
                >
                  <td>
                    <div className="table-model">
                      <span
                        className={`provider-mark ${providerMeta[model.provider].className}`}
                      >
                        {providerMeta[model.provider].mark}
                      </span>
                      <div>
                        <b>{model.name}</b>
                        <small>{model.id}</small>
                      </div>
                      {index === 0 && <span className="cheapest">Cheapest</span>}
                    </div>
                  </td>
                  <td>${model.input.toFixed(2)}</td>
                  <td>${model.cachedInput.toFixed(3)}</td>
                  <td>${model.output.toFixed(2)}</td>
                  <td>
                    <strong>{formatMoney(cost.total, true)}</strong>
                    <span
                      className="relative-bar"
                      style={{
                        width: `${Math.max(
                          4,
                          (cost.total /
                            Math.max(
                              ...comparisons.map((item) => item.cost.total),
                              0.001,
                            )) *
                            100,
                        )}%`,
                      }}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="table-footnote">
          Click a row to load it in the calculator. Rates exclude tool calls,
          storage, fine-tuning, and provider-specific taxes.
        </p>
      </section>

      <section className="optimizer-section" id="optimizer">
        <div className="section-heading optimizer-heading">
          <div>
            <span className="step-number">03</span>
            <h2>Your usage. Better options.</h2>
          </div>
          <p>
            Combine providers, attribute spend by project, and see the lowest
            list-price model that fits the same token workload.
          </p>
        </div>

        <div className="optimizer-shell">
          <div className="usage-import">
            <div className="optimizer-kicker">
              <span>Usage import</span>
              <b>Runs in your browser</b>
            </div>
            <h3>Drop in one clean CSV.</h3>
            <p>
              One row per project and model. Token totals can come from any
              provider export; an optional reported cost becomes the baseline.
            </p>

            <div className="usage-actions">
              <label className="usage-upload" htmlFor="usage-file">
                Import usage CSV <span>↑</span>
              </label>
              <input
                className="visually-hidden"
                id="usage-file"
                type="file"
                accept=".csv,text/csv"
                onChange={(event) => {
                  void importUsageFile(event.target.files?.[0]);
                  event.target.value = "";
                }}
              />
              <button type="button" onClick={downloadUsageTemplate}>
                Download template
              </button>
              <button
                type="button"
                onClick={() => {
                  setUsageCsv(demoUsage);
                  setUsageSource("Demo workspace");
                }}
              >
                Load demo
              </button>
            </div>

            <div className="schema-line">
              <span>Required</span>
              <code>model · requests · input_tokens · output_tokens</code>
            </div>
            <div className="privacy-note">
              <span>◎</span>
              <p>
                <b>Private by design.</b> The file is parsed locally and never
                uploaded to TokenTab.
              </p>
            </div>

            <div className="import-status" aria-live="polite">
              <span>{usageSource}</span>
              <b>
                {parsedUsage.rows.length} valid row
                {parsedUsage.rows.length === 1 ? "" : "s"}
              </b>
            </div>
            {parsedUsage.errors.length > 0 && (
              <ul className="import-errors">
                {parsedUsage.errors.slice(0, 3).map((error) => (
                  <li key={error}>{error}</li>
                ))}
              </ul>
            )}
          </div>

          <div className="usage-results" aria-live="polite">
            <div className="results-topline">
              <span>Cross-provider snapshot</span>
              <span>
                {usageAnalysis.reportedRows > 0 ? "Reported + modeled" : "Modeled"} USD
              </span>
            </div>
            <div className="usage-metrics">
              <article>
                <span>Current spend</span>
                <strong>{formatMoney(usageAnalysis.totalSpend, true)}</strong>
                <small>for imported period</small>
              </article>
              <article>
                <span>Potential savings</span>
                <strong>{formatMoney(usageAnalysis.totalSavings, true)}</strong>
                <small>price-only alternatives</small>
              </article>
              <article>
                <span>API requests</span>
                <strong>{compactNumber.format(usageAnalysis.totalRequests)}</strong>
                <small>across {usageAnalysis.projects.length} projects</small>
              </article>
            </div>

            <div className="provider-ledger">
              <div className="ledger-heading">
                <span>Spend by provider</span>
                <span>One view / all vendors</span>
              </div>
              {usageAnalysis.providerSpend.length ? (
                usageAnalysis.providerSpend.map((item) => (
                  <div className="provider-ledger-row" key={item.provider}>
                    <span
                      className={`provider-mark ${providerMeta[item.provider].className}`}
                    >
                      {providerMeta[item.provider].mark}
                    </span>
                    <b>{providerMeta[item.provider].label}</b>
                    <span className="ledger-track">
                      <span
                        style={{ width: `${(item.spend / maxProviderSpend) * 100}%` }}
                      />
                    </span>
                    <strong>{formatMoney(item.spend, true)}</strong>
                  </div>
                ))
              ) : (
                <p className="empty-results">Import a valid CSV to analyze usage.</p>
              )}
            </div>
          </div>
        </div>

        {usageAnalysis.projects.length > 0 && (
          <div className="optimizer-table-wrap">
            <table className="optimizer-table">
              <thead>
                <tr>
                  <th>Project</th>
                  <th>Current model</th>
                  <th>Requests</th>
                  <th>Current spend</th>
                  <th>Lowest compatible price</th>
                  <th>Potential saving</th>
                </tr>
              </thead>
              <tbody>
                {usageAnalysis.projects.map((project) => (
                  <tr key={project.name}>
                    <td>
                      <div className="project-name">
                        <b>{project.name}</b>
                        <small>{project.models.length} model{project.models.length === 1 ? "" : "s"}</small>
                      </div>
                    </td>
                    <td>{project.models.join(", ")}</td>
                    <td>{wholeNumber.format(project.requests)}</td>
                    <td><strong>{formatMoney(project.currentSpend, true)}</strong></td>
                    <td>
                      <div className="alternative-model">
                        <b>{project.bestModel?.name ?? "No compatible model"}</b>
                        <small>{formatMoney(project.bestCost, true)}</small>
                      </div>
                    </td>
                    <td>
                      <span className="saving-pill">
                        Save {formatMoney(project.savings, true)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="optimizer-footnote">
          Price comparison preserves each row’s request volume, cache usage,
          batch mode, and context requirements. Launch the local dashboard to
          add private outcome telemetry and verify quality before switching.
        </p>
      </section>

      <section className="cli-section" id="cli">
        <div className="cli-copy">
          <span className="step-number inverted">04</span>
          <h2>
            One command.
            <br />
            Full dashboard.
          </h2>
          <p>
            The zero-account CLI wraps JavaScript and Python clients, syncs
            separately authorized providers, runs consent-gated evals, and opens
            this interface at 127.0.0.1. Keys and model content never enter our site.
          </p>
          <div className="cli-badges">
            <span>Loopback only</span>
            <span>Keys never saved</span>
            <span>MIT licensed</span>
          </div>
        </div>
        <div className="terminal">
          <div className="terminal-bar">
            <div>
              <span />
              <span />
              <span />
            </div>
            <span>tokentab — zsh</span>
            <button
              type="button"
              aria-label="Copy CLI command"
              onClick={() => copyText(cliCommand, "cli")}
            >
              {copied === "cli" ? "Copied ✓" : "Copy"}
            </button>
          </div>
          <div className="terminal-body">
            <p>
              <span className="prompt">$</span> {cliCommand}
            </p>
            <div className="terminal-output">
              <span>
                ENGINE
                <b>local · private</b>
              </span>
              <span>
                LIVE SDK
                <b>response usage</b>
              </span>
              <span>
                EFFICIENCY
                <b>cost / success</b>
              </span>
            </div>
            <p className="terminal-next">
              <span className="prompt">$</span> npm install https://github.com/adididitagain/tokentab/releases/download/v1.0.0/tokentab-ai-1.0.0.tgz openai
              <br />
              <span className="prompt">$</span> tokentab eval --file evals.json --models gpt-5.6-terra,claude-sonnet-5 --allow-provider-data
            </p>
          </div>
        </div>
      </section>

      <section className="method-section" id="method">
        <div className="section-heading">
          <div>
            <span className="step-number">05</span>
            <h2>Pricing you can audit.</h2>
          </div>
          <p>
            No mystery multiplier. The formula and sources are visible, and
            every rate is stored as USD per million tokens.
          </p>
        </div>
        <div className="method-grid">
          <article>
            <span>Formula</span>
            <code>
              ((input − cached) × input rate)
              <br />+ (cached × cache rate)
              <br />+ (output × output rate)
            </code>
          </article>
          <article>
            <span>Price sources</span>
            <div className="source-links">
              {pricingData.sources.map((source) => (
                <a key={source.provider} href={source.url}>
                  {source.provider} official pricing <span>↗</span>
                </a>
              ))}
            </div>
          </article>
          <article>
            <span>Coverage</span>
            <ul>
              <li>Cache-read token rates</li>
              <li>50% batch processing</li>
              <li>Long-context thresholds</li>
              <li>Shareable scenario URLs</li>
              <li>Local usage optimization</li>
            </ul>
          </article>
        </div>
      </section>

      <footer>
        <a className="brand footer-brand" href="#top">
          <span className="brand-mark">T/</span>
          <span>tokentab</span>
        </a>
        <p>
          Built for the person who gets the cloud bill.
          <br />
          Pricing last verified {pricingData.updatedLabel}.
        </p>
        <div>
          <a href="#top">Calculator ↑</a>
          <a href="/dashboard/index.html">Dashboard</a>
          <a href="#optimizer">Optimize</a>
          <a href="#cli">CLI</a>
          <a href="#method">Sources</a>
          <a
            href="https://github.com/adididitagain/tokentab"
            target="_blank"
            rel="noreferrer"
          >
            GitHub ↗
          </a>
        </div>
      </footer>
    </main>
  );
}
