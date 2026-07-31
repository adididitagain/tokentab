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

const models = pricingData.models as PricingModel[];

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

  const cliCommand = `npx tokentab calculate --model ${selectedModel.id} --input ${inputTokens} --cached ${cachedTokens} --output ${outputTokens} --requests ${requests}${billing === "batch" ? " --batch" : ""}`;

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

  const maxBreakdown = Math.max(
    breakdown.input,
    breakdown.cached,
    breakdown.output,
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
          <a href="#compare">Compare</a>
          <a href="#cli">CLI</a>
          <a href="#method">Method</a>
        </nav>
        <a className="header-cta" href="#cli">
          <span>Open source</span>
          <b>MIT</b>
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
              Know the bill
              <br />
              <em>before the deploy.</em>
            </h1>
          </div>
          <div className="hero-copy">
            <p>
              A fast, honest LLM cost calculator for OpenAI, Anthropic, and
              Google. Cache reads, batch discounts, and long-context pricing
              included.
            </p>
            <div className="hero-proof">
              <span>No signup</span>
              <span>No tracking</span>
              <span>USD list prices</span>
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

      <section className="cli-section" id="cli">
        <div className="cli-copy">
          <span className="step-number inverted">03</span>
          <h2>
            Same math.
            <br />
            In your terminal.
          </h2>
          <p>
            Zero runtime dependencies. JSON output for CI, shell scripts, and
            budget gates. The web app and CLI read the same pricing file.
          </p>
          <div className="cli-badges">
            <span>MIT licensed</span>
            <span>Node 20+</span>
            <span>Works offline</span>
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
                MODEL
                <b>{selectedModel.id}</b>
              </span>
              <span>
                PER REQUEST
                <b>{formatMoney(breakdown.perRequest)}</b>
              </span>
              <span>
                MONTHLY
                <b>{formatMoney(breakdown.total, true)}</b>
              </span>
            </div>
            <p className="terminal-next">
              <span className="prompt">$</span> npx tokentab compare --input{" "}
              {inputTokens} --output {outputTokens}
            </p>
          </div>
        </div>
      </section>

      <section className="method-section" id="method">
        <div className="section-heading">
          <div>
            <span className="step-number">04</span>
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
          <a href="#cli">CLI</a>
          <a href="#method">Sources</a>
        </div>
      </footer>
    </main>
  );
}
