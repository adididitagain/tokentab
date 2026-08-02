import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { promisify } from "node:util";

const exec = promisify(execFile);
const cli = fileURLToPath(new URL("../bin/tokentab.mjs", import.meta.url));

async function run(args, env = {}) {
  const { stdout } = await exec(process.execPath, [cli, ...args], {
    env: { ...process.env, ...env },
    maxBuffer: 10 * 1024 * 1024,
  });
  return stdout;
}

test("calculates standard pricing with cached input", async () => {
  const output = await run([
    "calculate",
    "--model",
    "gpt-5.6-terra",
    "--input",
    "1000000",
    "--cached",
    "500000",
    "--output",
    "100000",
    "--json",
  ]);
  const result = JSON.parse(output);

  assert.equal(result.model, "gpt-5.6-terra");
  assert.equal(result.longContextRatesApplied, true);
  assert.equal(result.breakdown.uncachedInput, 2.5);
  assert.equal(result.breakdown.cachedInput, 0.25);
  assert.equal(result.breakdown.output, 2.25);
  assert.equal(result.monthly, 5);
});

test("applies the batch discount", async () => {
  const output = await run([
    "calculate",
    "--model",
    "claude-haiku-4-5",
    "--input",
    "1000000",
    "--output",
    "1000000",
    "--batch",
    "--json",
  ]);
  const result = JSON.parse(output);
  assert.equal(result.monthly, 3);
  assert.equal(result.billing, "batch");
});

test("compares and sorts by total", async () => {
  const output = await run([
    "compare",
    "--input",
    "10000",
    "--output",
    "1000",
    "--providers",
    "google",
    "--json",
  ]);
  const results = JSON.parse(output);
  assert.equal(results.length, 3);
  assert.equal(results[0].model, "gemini-3.5-flash-lite");
  assert.ok(results[0].monthly <= results[1].monthly);
});

test("analyzes cross-provider usage and recommends alternatives", async () => {
  const fixture = new URL("../examples/usage.csv", import.meta.url);
  const output = await run(["analyze", "--file", fileURLToPath(fixture), "--json"]);
  const result = JSON.parse(output);

  assert.equal(result.rows, 3);
  assert.equal(result.projects.length, 3);
  assert.equal(result.currentSpend, 6964.34);
  assert.ok(result.potentialSavings > 0);
  assert.ok(result.projects.every((project) => project.bestAlternative));
});

test("records local events and builds a private dashboard snapshot", async (context) => {
  const stateDir = await mkdtemp(join(tmpdir(), "tokentab-test-"));
  context.after(() => rm(stateDir, { recursive: true, force: true }));
  const env = { TOKENTAB_HOME: stateDir };

  await run([
    "record",
    "--project",
    "Support test",
    "--model",
    "gpt-5.6-terra",
    "--input",
    "18000",
    "--cached",
    "8000",
    "--output",
    "2000",
    "--requests",
    "100",
  ], env);

  const snapshot = JSON.parse(await run(["dashboard", "--snapshot"], env));
  assert.equal(snapshot.mode, "local");
  assert.equal(snapshot.projects.length, 1);
  assert.equal(snapshot.projects[0].name, "Support test");
  assert.equal(snapshot.summary.requests, 100);
  assert.ok(snapshot.summary.spend > 0);
  assert.ok(snapshot.summary.savings > 0);
  assert.equal(snapshot.summary.trackedTasks, 0);
});

test("onboards a local workspace without requiring identity", async (context) => {
  const stateDir = await mkdtemp(join(tmpdir(), "tokentab-onboard-"));
  context.after(() => rm(stateDir, { recursive: true, force: true }));
  const output = JSON.parse(await run([
    "onboard", "--workspace", "Private lab", "--json",
  ], { TOKENTAB_HOME: stateDir }));

  assert.equal(output.profile.email, null);
  assert.equal(output.profile.workspace, "Private lab");
  assert.equal(output.providers.find((provider) => provider.provider === "openai").detected, false);
  assert.ok(output.providers.some((provider) => provider.provider === "universal"));
});

test("verifies a cheaper model only after paired successful task outcomes", async (context) => {
  const stateDir = await mkdtemp(join(tmpdir(), "tokentab-efficiency-"));
  context.after(() => rm(stateDir, { recursive: true, force: true }));
  const env = { TOKENTAB_HOME: stateDir };

  for (let task = 1; task <= 30; task += 1) {
    for (const model of ["gpt-5.6-terra", "gemini-3.5-flash-lite"]) {
      await run([
        "record", "--project", "Agent eval", "--model", model,
        "--input", "1000", "--output", "100", "--task", `task-${task}`,
        "--success", "--attempts", "1", "--duration-ms", "12000",
        "--quality", "95", "--tests-passed",
      ], env);
    }
  }

  const snapshot = JSON.parse(await run(["dashboard", "--snapshot"], env));
  const project = snapshot.projects[0];
  assert.equal(project.recommendationStatus, "verified");
  assert.equal(project.pairedTasks, 30);
  assert.equal(project.efficiency.successRate, 100);
  assert.ok(project.alternativeEfficiency.costPerSuccess < project.efficiency.costPerSuccess);
  assert.ok(snapshot.summary.verifiedSavings > 0);
});

test("runs a consent-gated cross-provider eval without retaining prompts", async (context) => {
  const stateDir = await mkdtemp(join(tmpdir(), "tokentab-eval-"));
  context.after(() => rm(stateDir, { recursive: true, force: true }));
  const suitePath = join(stateDir, "suite.json");
  await writeFile(suitePath, JSON.stringify({
    name: "smoke",
    project: "Eval project",
    cases: [{ id: "answer", input: "This prompt must not be stored", expect: { type: "exact", value: "four" } }],
  }));

  const seenBodies = [];
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    seenBodies.push(Buffer.concat(chunks).toString("utf8"));
    response.writeHead(200, { "content-type": "application/json" });
    if (request.url === "/responses") {
      response.end(JSON.stringify({ model: "gpt-5.6-terra", output_text: "four", usage: { input_tokens: 8, output_tokens: 1 } }));
    } else if (request.url === "/messages") {
      response.end(JSON.stringify({ model: "claude-sonnet-5", content: [{ type: "text", text: "four" }], usage: { input_tokens: 8, output_tokens: 1 } }));
    } else {
      response.end(JSON.stringify({ modelVersion: "gemini-3.5-flash", candidates: [{ content: { parts: [{ text: "four" }] } }], usageMetadata: { promptTokenCount: 8, candidatesTokenCount: 1 } }));
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  context.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const env = {
    TOKENTAB_HOME: stateDir,
    OPENAI_API_KEY: "test",
    ANTHROPIC_API_KEY: "test",
    GEMINI_API_KEY: "test",
    TOKENTAB_OPENAI_BASE_URL: base,
    TOKENTAB_ANTHROPIC_BASE_URL: base,
    TOKENTAB_GOOGLE_BASE_URL: base,
  };
  const result = JSON.parse(await run([
    "eval", "--file", suitePath,
    "--models", "gpt-5.6-terra,claude-sonnet-5,gemini-3.5-flash",
    "--allow-provider-data", "--json",
  ], env));
  assert.equal(result.summary.length, 3);
  assert.ok(result.summary.every((item) => item.passed === 1));
  assert.match(seenBodies.join("\n"), /This prompt must not be stored/);

  const state = await readFile(join(stateDir, "state.json"), "utf8");
  assert.doesNotMatch(state, /This prompt must not be stored|\"four\"/);
});

test("accepts metadata-only usage from any custom provider", async (context) => {
  const stateDir = await mkdtemp(join(tmpdir(), "tokentab-custom-"));
  context.after(() => rm(stateDir, { recursive: true, force: true }));
  const env = { TOKENTAB_HOME: stateDir };
  await run([
    "record", "--project", "Router", "--provider", "groq", "--model", "llama-custom",
    "--cost", "0.04", "--task", "job-1", "--success", "--attempts", "1",
  ], env);
  const snapshot = JSON.parse(await run(["dashboard", "--snapshot"], env));
  assert.equal(snapshot.providers[0].provider, "groq");
  assert.equal(snapshot.projects[0].efficiency.tasks, 1);
  assert.ok(snapshot.discovery.some((provider) => provider.provider === "groq"));
});
