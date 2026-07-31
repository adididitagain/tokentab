import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import test from "node:test";
import { promisify } from "node:util";

const exec = promisify(execFile);
const cli = new URL("../bin/tokentab.mjs", import.meta.url);

async function run(args) {
  const { stdout } = await exec(process.execPath, [cli.pathname, ...args]);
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
