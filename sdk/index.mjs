import { AsyncLocalStorage } from "node:async_hooks";

const taskStorage = new AsyncLocalStorage();
const pending = new Set();

function asNumber(value) {
  const number = Number(value ?? 0);
  return Number.isFinite(number) && number >= 0 ? number : 0;
}

function inferProvider(model = "") {
  const id = String(model).toLowerCase();
  if (id.startsWith("claude")) return "anthropic";
  if (id.startsWith("gemini")) return "google";
  if (id.startsWith("gpt") || id.startsWith("o") || id.startsWith("chatgpt")) return "openai";
  return "custom";
}

function responseUsage(response) {
  const usage = response?.usage ?? response?.usageMetadata ?? response?.usage_metadata;
  if (!usage) return null;
  let inputTokens = asNumber(
    usage.input_tokens ?? usage.prompt_tokens ?? usage.promptTokenCount ?? usage.prompt_token_count,
  );
  const cachedTokens = asNumber(
    usage.input_tokens_details?.cached_tokens
      ?? usage.prompt_tokens_details?.cached_tokens
      ?? usage.cache_read_input_tokens
      ?? usage.cachedContentTokenCount
      ?? usage.cached_tokens,
  );
  const outputTokens = asNumber(
    usage.output_tokens ?? usage.completion_tokens ?? usage.candidatesTokenCount ?? usage.completion_token_count,
  );
  const reportedCost = Number(
    usage.cost ?? usage.cost_usd ?? response?.cost ?? response?.cost_usd,
  );
  if (usage.cache_read_input_tokens !== undefined || usage.cache_creation_input_tokens !== undefined) {
    inputTokens += asNumber(usage.cache_read_input_tokens) + asNumber(usage.cache_creation_input_tokens);
  }
  return {
    inputTokens,
    cachedTokens: Math.min(cachedTokens, inputTokens),
    outputTokens,
    reportedCost: Number.isFinite(reportedCost) && reportedCost >= 0 ? reportedCost : null,
  };
}

export function normalizeResponse(response, request = {}, options = {}) {
  const usage = responseUsage(response);
  if (!usage) return null;
  const model = String(response?.model ?? response?.modelVersion ?? request?.model ?? options.model ?? "unknown");
  const provider = String(options.provider ?? inferProvider(model)).toLowerCase();
  return {
    id: response?.id ? `sdk-${provider}-${response.id}` : undefined,
    timestamp: new Date().toISOString(),
    project: options.project ?? "Unassigned",
    feature: options.feature ?? null,
    provider,
    model,
    requests: 1,
    input_tokens: usage.inputTokens,
    cached_tokens: usage.cachedTokens,
    output_tokens: usage.outputTokens,
    cost_usd: usage.reportedCost,
    source: `sdk:${provider}`,
  };
}

function endpointFor(options) {
  return options.endpoint ?? process.env.TOKENTAB_ENDPOINT ?? "http://127.0.0.1:3737/api/ingest";
}

async function postEvents(events, options) {
  if (!events.length) return;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 2000);
  timeout.unref?.();
  try {
    const response = await fetch(endpointFor(options), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(events.length === 1 ? events[0] : events),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`TokenTab ingestion returned ${response.status}`);
  } catch (error) {
    if (options.strict) throw error;
    options.onError?.(error);
  } finally {
    clearTimeout(timeout);
  }
}

function dispatch(events, options) {
  const operation = postEvents(events, options).finally(() => pending.delete(operation));
  pending.add(operation);
  return operation;
}

function capture(event, options) {
  if (!event) return;
  const task = taskStorage.getStore();
  if (task) {
    task.options = { ...options, ...task.options };
    task.events.push(event);
    return;
  }
  void dispatch([event], options);
}

function wrapStream(stream, request, options) {
  return {
    async *[Symbol.asyncIterator]() {
      let completed = null;
      for await (const item of stream) {
        if (item?.type === "response.completed") completed = item.response;
        if (item?.usage || item?.usageMetadata) completed = item;
        yield item;
      }
      capture(normalizeResponse(completed, request, options), options);
    },
  };
}

function instrumentValue(value, options, wrapped) {
  if ((typeof value !== "object" && typeof value !== "function") || value === null) return value;
  if (wrapped.has(value)) return wrapped.get(value);
  const proxy = new Proxy(value, {
    get(target, property, receiver) {
      const child = Reflect.get(target, property, receiver);
      if (typeof child === "function") {
        return function instrumentedCall(...args) {
          const result = Reflect.apply(child, target, args);
          if (!result || typeof result.then !== "function") return result;
          return result.then((response) => {
            if (response?.[Symbol.asyncIterator]) return wrapStream(response, args[0], options);
            capture(normalizeResponse(response, args[0], options), options);
            return response;
          });
        };
      }
      return instrumentValue(child, options, wrapped);
    },
  });
  wrapped.set(value, proxy);
  return proxy;
}

export function instrument(client, options = {}) {
  if (!client || (typeof client !== "object" && typeof client !== "function")) {
    throw new TypeError("TokenTab instrument() expects an SDK client object");
  }
  return instrumentValue(client, options, new WeakMap());
}

export const wrap = instrument;

export async function withTask(metadata, operation) {
  if (typeof operation !== "function") throw new TypeError("withTask() expects an async operation");
  const task = {
    id: String(metadata?.id ?? metadata?.task ?? `task-${Date.now()}`),
    events: [],
    startedAt: performance.now(),
    options: metadata ?? {},
  };
  let result;
  let error;
  try {
    result = await taskStorage.run(task, operation);
  } catch (caught) {
    error = caught;
  }
  const durationMs = performance.now() - task.startedAt;
  const successful = error
    ? false
    : typeof metadata?.success === "function"
      ? Boolean(await metadata.success(result))
      : metadata?.success ?? true;
  const quality = typeof metadata?.quality === "function"
    ? await metadata.quality(result)
    : metadata?.quality;
  task.events.forEach((event) => { event.task = task.id; });
  if (task.events[0]) {
    Object.assign(task.events[0], {
      success: successful,
      attempts: metadata?.attempts ?? 1,
      duration_ms: Math.round(durationMs),
      quality,
      tests_passed: metadata?.testsPassed,
    });
    await dispatch(task.events, metadata ?? {});
  } else if (metadata?.strict) {
    throw new Error("TokenTab did not observe a model response inside this task");
  }
  if (error) throw error;
  return result;
}

export async function flush() {
  await Promise.allSettled([...pending]);
}
