const providerMeta = {
  openai: { label: "OpenAI", mark: "O", color: "#d7ff43" },
  anthropic: { label: "Anthropic", mark: "A", color: "#ff6a35" },
  google: { label: "Google", mark: "G", color: "#3769ff" },
};

const demoData = {
  mode: "demo",
  version: "0.2.0",
  lastSync: new Date(Date.now() - 48_000).toISOString(),
  connections: [
    { provider: "openai", status: "connected", source: "Usage API", detail: "Synced 48s ago" },
    { provider: "anthropic", status: "connected", source: "Admin API", detail: "Synced 2m ago" },
    { provider: "google", status: "local_feed", source: "Local events", detail: "Live feed" },
  ],
  summary: { spend: 6964.34, projected: 9285.79, requests: 250000, cacheRate: 37.6, savings: 5797.4, budget: 10000, spendDelta: 12.4 },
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
    { name: "Support copilot", provider: "openai", models: ["GPT-5.6 Terra"], requests: 82000, inputTokens: 1476000000, outputTokens: 164000000, spend: 4712.44, bestAlternative: "Gemini 3.5 Flash-Lite", bestProvider: "google", bestCost: 675.68, savings: 4036.76 },
    { name: "Batch enrichment", provider: "google", models: ["Gemini 3.5 Flash"], requests: 140000, inputTokens: 1260000000, outputTokens: 112000000, spend: 1165.5, bestAlternative: "Gemini 3.5 Flash-Lite", bestProvider: "google", bestCost: 272.3, savings: 893.2 },
    { name: "Docs search", provider: "anthropic", models: ["Claude Sonnet 5"], requests: 28000, inputTokens: 364000000, outputTokens: 56000000, spend: 1086.4, bestAlternative: "Gemini 3.5 Flash-Lite", bestProvider: "google", bestCost: 218.96, savings: 867.44 },
  ],
};

let currentData = demoData;
let currentPeriod = 30;

const money = (value, compact = false) => {
  if (!Number.isFinite(Number(value))) return "$0.00";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    notation: compact && Math.abs(value) >= 10000 ? "compact" : "standard",
    maximumFractionDigits: Math.abs(value) >= 100 ? 0 : 2,
  }).format(value);
};

const number = (value) => new Intl.NumberFormat("en-US", {
  notation: Math.abs(value) >= 10000 ? "compact" : "standard",
  maximumFractionDigits: 1,
}).format(value || 0);

const escapeHtml = (value) => String(value ?? "")
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;")
  .replaceAll("'", "&#039;");

function relativeTime(value) {
  if (!value) return "Not synchronized yet";
  const seconds = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)}h ago`;
  return `${Math.round(seconds / 86400)}d ago`;
}

function providerMark(provider) {
  const meta = providerMeta[provider] ?? { label: provider, mark: "?" };
  return `<span class="provider-mark ${escapeHtml(provider)}">${escapeHtml(meta.mark)}</span>`;
}

function showToast(message) {
  const toast = document.querySelector("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  window.setTimeout(() => toast.classList.remove("show"), 2400);
}

function renderMode(data) {
  const pill = document.querySelector("#mode-pill");
  const local = data.mode === "local";
  pill.classList.toggle("live", local);
  pill.innerHTML = `<i></i>${local ? "Local engine live" : "Interactive demo"}`;
  document.querySelector("#data-source-note").textContent = local
    ? "Provider APIs + local per-request events"
    : "Demonstration data · launch the CLI for local usage";
  document.querySelector("#engine-version").textContent = `v${data.version ?? "0.2.0"}`;
  document.querySelector("#last-sync").textContent = local
    ? relativeTime(data.lastSync)
    : `Demo refreshed ${relativeTime(data.lastSync)}`;
}

function renderMetrics(data) {
  const summary = data.summary ?? {};
  document.querySelector("#metric-spend").textContent = money(summary.spend ?? 0, true);
  document.querySelector("#metric-projected").textContent = money(summary.projected ?? summary.spend ?? 0, true);
  document.querySelector("#metric-requests").textContent = number(summary.requests ?? 0);
  document.querySelector("#metric-savings").textContent = money(summary.savings ?? 0, true);
  document.querySelector("#metric-spend-delta").textContent = Number.isFinite(summary.spendDelta)
    ? `${summary.spendDelta >= 0 ? "↑" : "↓"} ${Math.abs(summary.spendDelta).toFixed(1)}%`
    : "Live total";
  const budget = summary.budget ?? 10000;
  document.querySelector("#metric-budget").textContent = `${Math.min(999, ((summary.projected ?? 0) / budget) * 100).toFixed(0)}%`;
  document.querySelector("#metric-cache").textContent = `${Number(summary.cacheRate ?? 0).toFixed(1)}%`;
  document.querySelector("#metric-savings-rate").textContent = `${summary.spend ? ((summary.savings ?? 0) / summary.spend * 100).toFixed(0) : 0}%`;
}

function renderProviders(data) {
  const providers = data.providers ?? [];
  const total = providers.reduce((sum, item) => sum + item.spend, 0);
  const sidebar = document.querySelector("#sidebar-providers");
  sidebar.innerHTML = providers.length
    ? providers.map((item) => `<div class="sidebar-provider">${providerMark(item.provider)}<span>${escapeHtml(providerMeta[item.provider]?.label ?? item.provider)}</span><b>${money(item.spend, true)}</b></div>`).join("")
    : `<p class="empty-copy">No spend yet</p>`;

  document.querySelector("#provider-total").textContent = `${money(total, true)} total`;
  document.querySelector("#donut-total").textContent = money(total, true);
  const percentages = Object.fromEntries(providers.map((item) => [item.provider, total ? item.spend / total * 100 : 0]));
  const openaiEnd = percentages.openai ?? 0;
  const anthropicEnd = openaiEnd + (percentages.anthropic ?? 0);
  document.querySelector("#provider-donut").style.background = `conic-gradient(#d7ff43 0 ${openaiEnd}%, #ff6a35 ${openaiEnd}% ${anthropicEnd}%, #3769ff ${anthropicEnd}% 100%)`;
  document.querySelector("#provider-breakdown").innerHTML = providers.map((item) => {
    const meta = providerMeta[item.provider] ?? { label: item.provider, color: "#777" };
    return `<div class="provider-row"><i class="provider-dot" style="background:${meta.color}"></i><span>${escapeHtml(meta.label)} · ${total ? (item.spend / total * 100).toFixed(0) : 0}%</span><strong>${money(item.spend, true)}</strong></div>`;
  }).join("");

  document.querySelector("#chart-legend").innerHTML = Object.entries(providerMeta)
    .map(([provider, meta]) => `<span><i style="background:${meta.color}"></i>${escapeHtml(meta.label)}</span>`)
    .join("");
}

function renderChart(data) {
  const allPoints = data.timeseries ?? [];
  const points = currentPeriod === 7 ? allPoints.slice(-7) : allPoints.slice(-30);
  const max = Math.max(1, ...points.flatMap((point) => [point.openai ?? 0, point.anthropic ?? 0, point.google ?? 0]));
  document.querySelector("#spend-chart").innerHTML = points.map((point, index) => {
    const labelEvery = points.length <= 7 ? 1 : 5;
    const date = new Date(`${point.date}T12:00:00`);
    const label = index % labelEvery === 0 || index === points.length - 1
      ? date.toLocaleDateString("en-US", { month: "short", day: "numeric" })
      : "";
    return `<div class="chart-column" title="${escapeHtml(point.date)}">
      <span class="chart-bar openai" style="height:${Math.max(1, (point.openai ?? 0) / max * 100)}%"></span>
      <span class="chart-bar anthropic" style="height:${Math.max(1, (point.anthropic ?? 0) / max * 100)}%"></span>
      <span class="chart-bar google" style="height:${Math.max(1, (point.google ?? 0) / max * 100)}%"></span>
      <label>${escapeHtml(label)}</label>
    </div>`;
  }).join("");
}

function projectRow(project, extended = false) {
  const meta = providerMeta[project.provider] ?? { label: project.provider };
  return `<tr>
    <td><b>${escapeHtml(project.name)}</b><small>${escapeHtml(meta.label)}</small></td>
    ${extended ? `<td>${providerMark(project.provider)}</td>` : ""}
    <td>${escapeHtml((project.models ?? []).join(", "))}</td>
    <td>${number(project.requests)}</td>
    ${extended ? `<td>${number(project.inputTokens)}</td><td>${number(project.outputTokens)}</td>` : ""}
    <td><strong>${money(project.spend, true)}</strong></td>
  </tr>`;
}

function renderProjects(data) {
  const projects = data.projects ?? [];
  document.querySelector("#overview-projects").innerHTML = projects.slice(0, 4).map((project) => projectRow(project)).join("") || `<tr><td colspan="4">No usage yet.</td></tr>`;
  document.querySelector("#projects-table").innerHTML = projects.map((project) => projectRow(project, true)).join("") || `<tr><td colspan="7">No usage yet.</td></tr>`;
  document.querySelector("#project-count").textContent = `${projects.length} active project${projects.length === 1 ? "" : "s"}`;

  const opportunity = [...projects].sort((a, b) => (b.savings ?? 0) - (a.savings ?? 0))[0];
  if (opportunity && opportunity.savings > 0) {
    document.querySelector("#opportunity-title").textContent = `${opportunity.name} has a cheaper path.`;
    document.querySelector("#opportunity-copy").textContent = `At the same token volume, ${opportunity.bestAlternative} models at ${money(opportunity.bestCost)} instead of ${money(opportunity.spend)}.`;
    document.querySelector("#opportunity-saving").textContent = money(opportunity.savings, true);
  } else {
    document.querySelector("#opportunity-title").textContent = "No price opportunity yet.";
    document.querySelector("#opportunity-copy").textContent = "Connect a provider or record local events to unlock recommendations.";
    document.querySelector("#opportunity-saving").textContent = "$0";
  }
}

function renderRecommendations(data) {
  const recommendations = (data.projects ?? []).filter((project) => project.bestAlternative && project.savings > 0);
  document.querySelector("#recommendations").innerHTML = recommendations.length
    ? recommendations.map((project) => `<article class="recommendation">
      <div class="recommendation-model">${providerMark(project.provider)}<div><b>${escapeHtml((project.models ?? []).join(", "))}</b><small>${escapeHtml(project.name)} · ${money(project.spend)}</small></div></div>
      <span class="recommendation-arrow">→</span>
      <div class="recommendation-model">${providerMark(project.bestProvider ?? "google")}<div><b>${escapeHtml(project.bestAlternative)}</b><small>Modeled at ${money(project.bestCost)}</small></div></div>
      <div class="recommendation-saving"><span>Potential saving</span><strong>${money(project.savings, true)}</strong></div>
    </article>`).join("")
    : `<article class="panel empty-state"><h2>No recommendations yet</h2><p>Live recommendations appear after usage reaches the local engine.</p></article>`;
}

function renderConnections(data) {
  const byProvider = Object.fromEntries((data.connections ?? []).map((connection) => [connection.provider, connection]));
  document.querySelector("#connection-grid").innerHTML = Object.entries(providerMeta).map(([provider, meta]) => {
    const connection = byProvider[provider] ?? { status: "not_connected", source: "Not configured", detail: "" };
    const connected = ["connected", "local_feed"].includes(connection.status);
    const env = provider === "openai" ? "OPENAI_ADMIN_KEY" : provider === "anthropic" ? "ANTHROPIC_ADMIN_KEY" : "Local event feed";
    return `<article class="connection-card"><div class="connection-card-top">${providerMark(provider)}<span class="connection-status ${connected ? "connected" : ""}">${connected ? "● Connected" : "Not connected"}</span></div><h2>${escapeHtml(meta.label)}</h2><p>${escapeHtml(connection.source)}${connection.detail ? ` · ${escapeHtml(connection.detail)}` : ""}</p><code>${escapeHtml(env)}</code></article>`;
  }).join("");
}

function render(data) {
  currentData = data;
  renderMode(data);
  renderMetrics(data);
  renderProviders(data);
  renderChart(data);
  renderProjects(data);
  renderRecommendations(data);
  renderConnections(data);
}

async function loadDashboard({ silent = false } = {}) {
  try {
    const response = await fetch("/api/dashboard", { cache: "no-store", signal: AbortSignal.timeout(2500) });
    if (!response.ok) throw new Error("Local engine unavailable");
    const data = await response.json();
    render({ ...data, mode: "local" });
    if (!silent) showToast("Local usage refreshed");
  } catch {
    render(demoData);
  }
}

document.querySelectorAll(".nav-item").forEach((button) => {
  button.addEventListener("click", () => {
    document.querySelectorAll(".nav-item").forEach((item) => item.classList.toggle("active", item === button));
    document.querySelectorAll(".view").forEach((view) => view.classList.toggle("active", view.id === `view-${button.dataset.view}`));
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
});

document.querySelectorAll("[data-jump]").forEach((button) => {
  button.addEventListener("click", () => document.querySelector(`.nav-item[data-view="${button.dataset.jump}"]`)?.click());
});

document.querySelectorAll("[data-period]").forEach((button) => {
  button.addEventListener("click", () => {
    currentPeriod = button.dataset.period === "7" ? 7 : 30;
    document.querySelectorAll("[data-period]").forEach((item) => item.classList.toggle("active", item === button));
    renderChart(currentData);
  });
});

document.querySelector("#project-search").addEventListener("input", (event) => {
  const query = event.target.value.trim().toLowerCase();
  document.querySelector("#projects-table").innerHTML = (currentData.projects ?? [])
    .filter((project) => project.name.toLowerCase().includes(query) || project.models.some((model) => model.toLowerCase().includes(query)))
    .map((project) => projectRow(project, true))
    .join("") || `<tr><td colspan="7">No matching projects.</td></tr>`;
});

document.querySelector("#sync-button").addEventListener("click", async (event) => {
  if (currentData.mode !== "local") {
    showToast("Run “tokentab dashboard” for live local sync");
    return;
  }
  event.currentTarget.disabled = true;
  event.currentTarget.textContent = "Syncing…";
  try {
    await fetch("/api/sync", { method: "POST" });
    await loadDashboard();
  } catch {
    showToast("Sync failed—check provider credentials");
  } finally {
    event.currentTarget.disabled = false;
    event.currentTarget.textContent = "Sync now ↻";
  }
});

loadDashboard({ silent: true });
window.setInterval(() => loadDashboard({ silent: true }), 60_000);
