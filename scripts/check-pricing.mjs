#!/usr/bin/env node

import { readFile } from "node:fs/promises";

const pricing = JSON.parse(await readFile(new URL("../data/pricing.json", import.meta.url), "utf8"));
const errors = [];
const warnings = [];
const requiredProviders = new Set(["openai", "anthropic", "google"]);
const seen = new Set();

if (pricing.currency !== "USD") errors.push("currency must be USD");
if (!Array.isArray(pricing.models) || !pricing.models.length) errors.push("models must be a non-empty array");
for (const model of pricing.models ?? []) {
  if (!model.id || seen.has(model.id)) errors.push(`duplicate or missing model id: ${model.id ?? "blank"}`);
  seen.add(model.id);
  if (!requiredProviders.has(model.provider)) errors.push(`${model.id}: unsupported provider ${model.provider}`);
  for (const field of ["input", "cachedInput", "output", "context", "maxOutput"]) {
    if (!Number.isFinite(model[field]) || model[field] < 0) errors.push(`${model.id}: invalid ${field}`);
  }
  if (model.cachedInput > model.input) warnings.push(`${model.id}: cache reads cost more than input`);
  if (model.maxOutput > model.context) errors.push(`${model.id}: maxOutput exceeds context`);
}

const updated = new Date(`${pricing.updated}T00:00:00Z`);
if (Number.isNaN(updated.getTime())) errors.push("updated must be YYYY-MM-DD");
else {
  const ageDays = Math.floor((Date.now() - updated.getTime()) / 86_400_000);
  if (ageDays > 45) warnings.push(`pricing catalog is ${ageDays} days old`);
  if (ageDays > 90) errors.push("pricing catalog is more than 90 days old");
}

if (process.argv.includes("--online")) {
  for (const source of pricing.sources ?? []) {
    try {
      const response = await fetch(source.url, {
        headers: { "user-agent": "TokenTab pricing verifier/1.0" },
        redirect: "follow",
        signal: AbortSignal.timeout(15_000),
      });
      if ([401, 403, 429].includes(response.status)) {
        warnings.push(`${source.provider} source blocked automated verification with HTTP ${response.status}`);
      } else if (!response.ok) {
        errors.push(`${source.provider} source returned HTTP ${response.status}`);
      }
    } catch (error) {
      errors.push(`${source.provider} source failed: ${error.message}`);
    }
  }
}

warnings.forEach((warning) => console.warn(`warning: ${warning}`));
if (errors.length) {
  errors.forEach((error) => console.error(`error: ${error}`));
  process.exit(1);
}
console.log(`pricing OK: ${pricing.models.length} models, verified ${pricing.updated}${process.argv.includes("--online") ? ", source endpoints checked" : ""}`);
