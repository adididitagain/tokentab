const providerMeta = {
  openai: { label: "OpenAI", mark: "O", color: "#d7ff43" },
  anthropic: { label: "Anthropic", mark: "A", color: "#ff6a35" },
  google: { label: "Google", mark: "G", color: "#3769ff" },
  universal: { label: "Any provider", mark: "+", color: "#8a8173" },
};

const fallbackColors = ["#8f56ff", "#12a594", "#efb524", "#e64a73", "#64748b"];

function providerInfo(provider) {
  if (providerMeta[provider]) return providerMeta[provider];
  const index = [...String(provider)].reduce((sum, character) => sum + character.charCodeAt(0), 0) % fallbackColors.length;
  return { label: provider, mark: String(provider).slice(0, 1).toUpperCase(), color: fallbackColors[index] };
}

const demoData = {
  mode: "demo",
  version: "1.0.0",
  lastSync: new Date(Date.now() - 48_000).toISOString(),
  profile: { email: null, workspace: "Acme AI" },
  connections: [
    { provider: "openai", status: "connected", source: "Usage API", detail: "Synced 48s ago" },
    { provider: "anthropic", status: "connected", source: "Admin API", detail: "Synced 2m ago" },
    { provider: "google", status: "local_feed", source: "Local events", detail: "Live feed" },
  ],
  discovery: [
    { provider: "openai", label: "OpenAI API", authorization: "Organization Admin key", credential: "OPENAI_ADMIN_KEY", detected: true, status: "connected", detail: "Usage API ready" },
    { provider: "anthropic", label: "Anthropic API", authorization: "Organization Admin key", credential: "ANTHROPIC_ADMIN_KEY", detected: true, status: "connected", detail: "Admin API ready" },
    { provider: "google", label: "Gemini / Google", authorization: "Per-response local event feed", credential: "POST /api/ingest", detected: true, status: "local_feed", detail: "Receiving Gemini usage" },
    { provider: "universal", label: "Any other AI provider", authorization: "Universal metadata adapter", credential: "provider + model + cost_usd", detected: false, status: "available", detail: "OpenRouter, Groq, Mistral, Together, Bedrock, Azure, or a custom model" },
  ],
  summary: {
    spend: 6964.34,
    projected: 9285.79,
    requests: 250000,
    cacheRate: 37.6,
    savings: 5797.4,
    verifiedSavings: 4036.76,
    budget: 10000,
    spendDelta: 12.4,
    trackedTasks: 520,
    successfulTasks: 488,
    successRate: 93.8,
    costPerSuccess: 2.14,
    verifiedRecommendations: 1,
  },
  providers: [
    { provider: "openai", spend: 4712.44 },
    { provider: "anthropic", spend: 1086.4 },
    { provider: "google", spend: 1165.5 },
  ],
  timeseries: Array.from({ length: 30 }, (_, index) => {
    const date = new Date();
    date.setDate(date.getDate() - (29 - index));
    const wave = 1 + Math.sin(index * 0.72) * 0.18;
    return {
      date: date.toISOString().slice(0, 10),
      openai: Math.round((112 + index * 3.2) * wave),
      anthropic: Math.round((28 + index * 0.8) * (1 + Math.cos(index * 0.51) * 0.16)),
      google: Math.round((31 + index * 0.65) * (1 + Math.sin(index * 0.37) * 0.2)),
    };
  }),
  projects: [
    {
      name: "Support copilot", provider: "openai", models: ["GPT-5.6 Terra", "Gemini 3.5 Flash-Lite"], primaryModel: "GPT-5.6 Terra", requests: 82000,
      inputTokens: 1476000000, outputTokens: 164000000, spend: 4712.44, bestAlternative: "Gemini 3.5 Flash-Lite", bestProvider: "google", bestCost: 675.68,
      savings: 4036.76, verifiedSavings: 4036.76, recommendationStatus: "verified", pairedTasks: 120, qualityFloor: 92.5,
      efficiency: { tasks: 120, successes: 117, successRate: 97.5, attemptsPerTask: 1.07, averageDurationMs: 42100, testsPassRate: 97.5, qualityScore: 96, costPerSuccess: 3.42 },
      alternativeEfficiency: { tasks: 120, successes: 113, successRate: 94.2, attemptsPerTask: 1.14, averageDurationMs: 18100, testsPassRate: 97.5, qualityScore: 94, costPerSuccess: 0.51 },
    },
    {
      name: "Batch enrichment", provider: "google", models: ["Gemini 3.5 Flash"], primaryModel: "Gemini 3.5 Flash", requests: 140000,
      inputTokens: 1260000000, outputTokens: 112000000, spend: 1165.5, bestAlternative: "Gemini 3.5 Flash-Lite", bestProvider: "google", bestCost: 272.3,
      savings: 893.2, verifiedSavings: 0, recommendationStatus: "needs_eval", pairedTasks: 0, qualityFloor: 90,
      efficiency: { tasks: 450, successes: 428, successRate: 95.1, attemptsPerTask: 1.08, averageDurationMs: 8200, testsPassRate: null, qualityScore: 94, costPerSuccess: 1.82 },
      alternativeEfficiency: { tasks: 0, successes: 0, successRate: null, attemptsPerTask: null, averageDurationMs: null, testsPassRate: null, qualityScore: null, costPerSuccess: null },
    },
    {
      name: "Docs search", provider: "anthropic", models: ["Claude Sonnet 5", "Gemini 3.5 Flash-Lite"], primaryModel: "Claude Sonnet 5", requests: 28000,
      inputTokens: 364000000, outputTokens: 56000000, spend: 1086.4, bestAlternative: "Gemini 3.5 Flash-Lite", bestProvider: "google", bestCost: 218.96,
      savings: 867.44, verifiedSavings: 0, recommendationStatus: "rejected", pairedTasks: 28, qualityFloor: 89,
      efficiency: { tasks: 28, successes: 26, successRate: 92.9, attemptsPerTask: 1.1, averageDurationMs: 22400, testsPassRate: 92.9, qualityScore: 91, costPerSuccess: 2.67 },
      alternativeEfficiency: { tasks: 28, successes: 17, successRate: 60.7, attemptsPerTask: 1.8, averageDurationMs: 17600, testsPassRate: 57.1, qualityScore: 64, costPerSuccess: 0.74 },
    },
  ],
};

let currentData = demoData;
let currentPeriod = 30;

const money = (value, compact = false) => {
  if (!Number.isFinite(Number(value))) return "—";
  return new Intl.NumberFormat("en-US", {
    style: "currency", currency: "USD",
    notation: compact && Math.abs(value) >= 10000 ? "compact" : "standard",
    maximumFractionDigits: Math.abs(value) >= 100 ? 0 : 2,
  }).format(value);
};

const number = (value) => new Intl.NumberFormat("en-US", {
  notation: Math.abs(value) >= 10000 ? "compact" : "standard", maximumFractionDigits: 1,
}).format(value || 0);

const percent = (value) => Number.isFinite(Number(value)) ? `${Number(value).toFixed(1)}%` : "—";
const duration = (value) => !Number.isFinite(Number(value)) ? "—" : value >= 60000 ? `${(value / 60000).toFixed(1)}m` : `${(value / 1000).toFixed(1)}s`;
const escapeHtml = (value) => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;");

function relativeTime(value) {
  if (!value) return "Not synchronized yet";
  const seconds = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)}h ago`;
  return `${Math.round(seconds / 86400)}d ago`;
}

function providerMark(provider) {
  const meta = providerInfo(provider);
  return `<span class="provider-mark" style="background:${meta.color}">${escapeHtml(meta.mark)}</span>`;
}

function showToast(message) {
  const toast = document.querySelector("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  window.setTimeout(() => toast.classList.remove("show"), 2600);
}

function renderMode(data) {
  const pill = document.querySelector("#mode-pill");
  const local = data.mode === "local";
  pill.classList.toggle("live", local);
  pill.innerHTML = `<i></i>${local ? "Local engine live" : "Interactive demo"}`;
  document.querySelector("#data-source-note").textContent = local ? "Provider APIs + metadata-only outcomes" : "Demonstration data · launch the CLI for private usage";
  document.querySelector("#engine-version").textContent = `v${data.version ?? "1.0.0"}`;
  document.querySelector("#last-sync").textContent = local ? relativeTime(data.lastSync) : `Demo refreshed ${relativeTime(data.lastSync)}`;
  const workspace = data.profile?.workspace || (local ? "Local workspace" : "Acme AI");
  document.querySelector(".workspace-switcher b").textContent = workspace;
  document.querySelector(".workspace-avatar").textContent = workspace.split(/\s+/).map((word) => word[0]).join("").slice(0, 2).toUpperCase();
}

function renderMetrics(data) {
  const summary = data.summary ?? {};
  document.querySelector("#metric-spend").textContent = money(summary.spend ?? 0, true);
  document.querySelector("#metric-projected").textContent = money(summary.projected ?? summary.spend ?? 0, true);
  document.querySelector("#metric-requests").textContent = number(summary.requests ?? 0);
  document.querySelector("#metric-cost-success").textContent = money(summary.costPerSuccess);
  document.querySelector("#metric-success-rate").textContent = percent(summary.successRate);
  document.querySelector("#metric-spend-delta").textContent = Number.isFinite(summary.spendDelta) ? `${summary.spendDelta >= 0 ? "↑" : "↓"} ${Math.abs(summary.spendDelta).toFixed(1)}%` : "Live total";
  const budget = summary.budget ?? 10000;
  document.querySelector("#metric-budget").textContent = `${Math.min(999, ((summary.projected ?? 0) / budget) * 100).toFixed(0)}%`;
  document.querySelector("#metric-cache").textContent = `${Number(summary.cacheRate ?? 0).toFixed(1)}%`;
  document.querySelector("#efficiency-tasks").textContent = number(summary.trackedTasks ?? 0);
  document.querySelector("#efficiency-success").textContent = percent(summary.successRate);
  document.querySelector("#efficiency-success-copy").textContent = `${number(summary.successfulTasks ?? 0)} successful tasks`;
  document.querySelector("#efficiency-cost").textContent = money(summary.costPerSuccess);
  document.querySelector("#efficiency-verified").textContent = number(summary.verifiedRecommendations ?? 0);
}

function renderProviders(data) {
  const providers = data.providers ?? [];
  const total = providers.reduce((sum, item) => sum + item.spend, 0);
  document.querySelector("#sidebar-providers").innerHTML = providers.length
    ? providers.map((item) => `<div class="sidebar-provider">${providerMark(item.provider)}<span>${escapeHtml(providerInfo(item.provider).label)}</span><b>${money(item.spend, true)}</b></div>`).join("")
    : `<p class="empty-copy">No spend yet</p>`;
  document.querySelector("#provider-total").textContent = `${money(total, true)} total`;
  document.querySelector("#donut-total").textContent = money(total, true);
  let cursor = 0;
  const stops = providers.map((item) => {
    const start = cursor;
    cursor += total ? item.spend / total * 100 : 0;
    return `${providerInfo(item.provider).color} ${start}% ${cursor}%`;
  });
  document.querySelector("#provider-donut").style.background = stops.length ? `conic-gradient(${stops.join(",")})` : "#ddd8cc";
  document.querySelector("#provider-breakdown").innerHTML = providers.map((item) => {
    const meta = providerInfo(item.provider);
    return `<div class="provider-row"><i class="provider-dot" style="background:${meta.color}"></i><span>${escapeHtml(meta.label)} · ${total ? (item.spend / total * 100).toFixed(0) : 0}%</span><strong>${money(item.spend, true)}</strong></div>`;
  }).join("");
  document.querySelector("#chart-legend").innerHTML = providers.map((item) => {
    const meta = providerInfo(item.provider);
    return `<span><i style="background:${meta.color}"></i>${escapeHtml(meta.label)}</span>`;
  }).join("");
}

function renderChart(data) {
  const allPoints = data.timeseries ?? [];
  const points = currentPeriod === 7 ? allPoints.slice(-7) : allPoints.slice(-30);
  const providers = (data.providers ?? []).map((item) => item.provider);
  const max = Math.max(1, ...points.flatMap((point) => providers.map((provider) => point[provider] ?? 0)));
  document.querySelector("#spend-chart").innerHTML = points.map((point, index) => {
    const labelEvery = points.length <= 7 ? 1 : 5;
    const date = new Date(`${point.date}T12:00:00`);
    const label = index % labelEvery === 0 || index === points.length - 1 ? date.toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "";
    const bars = providers.map((provider) => `<span class="chart-bar" style="height:${Math.max(1, (point[provider] ?? 0) / max * 100)}%;background:${providerInfo(provider).color}"></span>`).join("");
    return `<div class="chart-column" title="${escapeHtml(point.date)}">${bars}<label>${escapeHtml(label)}</label></div>`;
  }).join("");
}

function projectRow(project, extended = false) {
  const meta = providerInfo(project.provider);
  if (!extended) return `<tr><td><b>${escapeHtml(project.name)}</b><small>${escapeHtml(meta.label)}</small></td><td>${escapeHtml((project.models ?? []).join(", "))}</td><td>${number(project.requests)}</td><td><strong>${money(project.spend, true)}</strong></td></tr>`;
  return `<tr>
    <td><b>${escapeHtml(project.name)}</b><small>${escapeHtml(project.recommendationStatus ?? "price only")}</small></td>
    <td>${providerMark(project.provider)}</td>
    <td>${escapeHtml((project.models ?? []).join(", "))}</td>
    <td>${number(project.efficiency?.tasks ?? 0)}</td>
    <td>${percent(project.efficiency?.successRate)}</td>
    <td>${money(project.efficiency?.costPerSuccess)}</td>
    <td><strong>${money(project.spend, true)}</strong></td>
  </tr>`;
}

const statusRank = { verified: 5, observed: 4, needs_eval: 3, price_only: 2, rejected: 1, current_best: 0 };

function renderProjects(data) {
  const projects = data.projects ?? [];
  document.querySelector("#overview-projects").innerHTML = projects.slice(0, 4).map((project) => projectRow(project)).join("") || `<tr><td colspan="4">No usage yet.</td></tr>`;
  document.querySelector("#projects-table").innerHTML = projects.map((project) => projectRow(project, true)).join("") || `<tr><td colspan="7">No usage yet.</td></tr>`;
  document.querySelector("#project-count").textContent = `${projects.length} active project${projects.length === 1 ? "" : "s"}`;
  const opportunity = [...projects].filter((project) => project.savings > 0).sort((a, b) => (statusRank[b.recommendationStatus] - statusRank[a.recommendationStatus]) || b.savings - a.savings)[0];
  if (!opportunity) {
    document.querySelector("#opportunity-status").textContent = "Waiting for outcomes";
    document.querySelector("#opportunity-title").textContent = "No opportunity yet.";
    document.querySelector("#opportunity-copy").textContent = "Connect a provider or record local outcomes to unlock recommendations.";
    document.querySelector("#opportunity-saving").textContent = "$0";
    return;
  }
  const status = opportunity.recommendationStatus;
  document.querySelector("#opportunity-status").textContent = status === "verified" ? "Quality verified" : status === "observed" ? "Promising · more evidence needed" : status === "rejected" ? "Quality gate failed" : "Evaluation required";
  document.querySelector("#opportunity-title").textContent = status === "verified" ? `${opportunity.name} has a verified cheaper path.` : `${opportunity.name} has a price opportunity.`;
  document.querySelector("#opportunity-copy").textContent = status === "verified"
    ? `${opportunity.bestAlternative} stayed above the quality floor across ${opportunity.pairedTasks} paired local tasks.`
    : status === "observed"
      ? `${opportunity.bestAlternative} passed the observed gate across ${opportunity.pairedTasks} paired tasks; 30 are required for statistical verification.`
      : status === "rejected"
      ? `${opportunity.bestAlternative} was cheaper but failed the observed success or test threshold.`
      : `The token math favors ${opportunity.bestAlternative}, but quality has not been verified on paired tasks.`;
  document.querySelector("#opportunity-saving").textContent = money(opportunity.savings, true);
}

function recommendationStatus(project) {
  const status = project.recommendationStatus;
  if (status === "verified") return { label: "✓ Quality verified", detail: `${project.pairedTasks} paired tasks · ${percent(project.efficiency?.successRate)} → ${percent(project.alternativeEfficiency?.successRate)}` };
  if (status === "observed") return { label: "↗ Observed, not verified", detail: `${project.pairedTasks} paired tasks · collect ${Math.max(0, (project.confidence?.minVerified ?? 30) - project.pairedTasks)} more for the confidence gate` };
  if (status === "rejected") return { label: "× Quality gate failed", detail: `${percent(project.alternativeEfficiency?.successRate)} success did not meet the ${percent(project.qualityFloor)} floor` };
  if (status === "needs_eval") return { label: "◌ Needs paired evaluation", detail: "Current efficiency is known; the alternative has not run the same tasks" };
  return { label: "◇ Price estimate only", detail: "No task outcomes yet—do not switch production traffic from price alone" };
}

function renderRecommendations(data) {
  const recommendations = (data.projects ?? []).filter((project) => project.bestAlternative && project.savings > 0);
  document.querySelector("#recommendations").innerHTML = recommendations.length ? recommendations.map((project) => {
    const status = recommendationStatus(project);
    return `<article class="recommendation ${escapeHtml(project.recommendationStatus)}">
      <div class="recommendation-status"><b>${escapeHtml(status.label)}</b><span>${escapeHtml(status.detail)}</span></div>
      <div class="recommendation-route">
        <div class="recommendation-model">${providerMark(project.provider)}<div><b>${escapeHtml(project.primaryModel ?? project.models?.[0])}</b><small>${escapeHtml(project.name)} · ${money(project.efficiency?.costPerSuccess)} / success</small></div></div>
        <span class="recommendation-arrow">→</span>
        <div class="recommendation-model">${providerMark(project.bestProvider ?? "universal")}<div><b>${escapeHtml(project.bestAlternative)}</b><small>${money(project.alternativeEfficiency?.costPerSuccess)} / observed success · ${duration(project.alternativeEfficiency?.averageDurationMs)}</small></div></div>
        <div class="recommendation-saving"><span>${project.recommendationStatus === "verified" ? "Verified price opportunity" : "Price opportunity"}</span><strong>${money(project.savings, true)}</strong></div>
      </div>
    </article>`;
  }).join("") : `<article class="panel empty-state"><h2>No recommendations yet</h2><p>Record usage and anonymous outcomes to compare effective cost.</p></article>`;
}

function renderConnections(data) {
  const profile = data.profile ?? {};
  document.querySelector("#profile-workspace").value = profile.workspace === "Local workspace" ? "" : profile.workspace ?? "";
  const discovery = data.discovery ?? [];
  document.querySelector("#connection-grid").innerHTML = discovery.map((item) => {
    const connected = ["connected", "local_feed"].includes(item.status);
    const canConnect = data.mode === "local" && item.detected && ["openai", "anthropic", "google"].includes(item.provider) && !connected;
    return `<article class="connection-card">
      <div class="connection-card-top">${providerMark(item.provider)}<span class="connection-status ${connected ? "connected" : ""}">${connected ? "● Connected" : item.detected ? "Credential detected" : "Available"}</span></div>
      <h2>${escapeHtml(item.label)}</h2><p>${escapeHtml(item.authorization)} · ${escapeHtml(item.detail ?? "")}</p>
      <code>${escapeHtml(item.credential)}</code>
      ${canConnect ? `<button class="connect-button" type="button" data-connect-provider="${escapeHtml(item.provider)}">Connect now →</button>` : ""}
    </article>`;
  }).join("");
}

function render(data) {
  currentData = data;
  renderMode(data); renderMetrics(data); renderProviders(data); renderChart(data); renderProjects(data); renderRecommendations(data); renderConnections(data);
}

async function loadDashboard({ silent = false } = {}) {
  try {
    const response = await fetch("/api/dashboard", { cache: "no-store", signal: AbortSignal.timeout(2500) });
    if (!response.ok) throw new Error("Local engine unavailable");
    render({ ...(await response.json()), mode: "local" });
    if (!silent) showToast("Local usage refreshed");
  } catch {
    render(demoData);
  }
}

document.querySelectorAll(".nav-item").forEach((button) => button.addEventListener("click", () => {
  document.querySelectorAll(".nav-item").forEach((item) => item.classList.toggle("active", item === button));
  document.querySelectorAll(".view").forEach((view) => view.classList.toggle("active", view.id === `view-${button.dataset.view}`));
  window.scrollTo({ top: 0, behavior: "smooth" });
}));

document.querySelectorAll("[data-jump]").forEach((button) => button.addEventListener("click", () => document.querySelector(`.nav-item[data-view="${button.dataset.jump}"]`)?.click()));
document.querySelectorAll("[data-period]").forEach((button) => button.addEventListener("click", () => {
  currentPeriod = button.dataset.period === "7" ? 7 : 30;
  document.querySelectorAll("[data-period]").forEach((item) => item.classList.toggle("active", item === button));
  renderChart(currentData);
}));

document.querySelector("#project-search").addEventListener("input", (event) => {
  const query = event.target.value.trim().toLowerCase();
  document.querySelector("#projects-table").innerHTML = (currentData.projects ?? []).filter((project) => project.name.toLowerCase().includes(query) || project.models.some((model) => model.toLowerCase().includes(query))).map((project) => projectRow(project, true)).join("") || `<tr><td colspan="7">No matching projects.</td></tr>`;
});

document.querySelector("#sync-button").addEventListener("click", async (event) => {
  if (currentData.mode !== "local") return showToast("Run “tokentab dashboard” for live local sync");
  event.currentTarget.disabled = true; event.currentTarget.textContent = "Syncing…";
  try { await fetch("/api/sync", { method: "POST" }); await loadDashboard(); }
  catch { showToast("Sync failed—check provider credentials"); }
  finally { event.currentTarget.disabled = false; event.currentTarget.textContent = "Sync now ↻"; }
});

document.querySelector("#onboarding-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (currentData.mode !== "local") return showToast("Launch “tokentab dashboard” to save a private workspace");
  const button = event.currentTarget.querySelector("button");
  button.disabled = true; button.textContent = "Discovering…";
  try {
    const response = await fetch("/api/onboard", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ workspace: document.querySelector("#profile-workspace").value }) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? "Could not save workspace");
    render({ ...result, mode: "local" }); showToast("Workspace saved; provider permissions checked");
  } catch (error) { showToast(error.message); }
  finally { button.disabled = false; button.textContent = "Save & discover →"; }
});

document.querySelector("#connection-grid").addEventListener("click", async (event) => {
  const button = event.target.closest("[data-connect-provider]");
  if (!button) return;
  button.disabled = true; button.textContent = "Connecting…";
  try {
    const response = await fetch("/api/connect", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ provider: button.dataset.connectProvider }) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? "Connection failed");
    render({ ...result, mode: "local" }); showToast(`${providerInfo(button.dataset.connectProvider).label} connected`);
  } catch (error) { showToast(error.message); button.disabled = false; button.textContent = "Connect now →"; }
});

loadDashboard({ silent: true });
window.setInterval(() => loadDashboard({ silent: true }), 60_000);
