import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";

const exec = promisify(execFile);
const cli = new URL("../bin/tokentab.mjs", import.meta.url);

async function run(args, env = {}) {
  const { stdout } = await exec(process.execPath, [cli.pathname, ...args], {
    env: { ...process.env, ...env },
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
  const output = await run(["analyze", "--file", fixture.pathname, "--json"]);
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
});
