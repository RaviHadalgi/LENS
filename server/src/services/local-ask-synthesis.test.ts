import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout } from "node:timers/promises";
import type { ComparePassage } from "../models/compare.model";
import { LocalAskSynthesis, savedSynthesis } from "./local-ask-synthesis";

const passage: ComparePassage = {
  id: "indexed-ref:1",
  title: "Battery Basics",
  text: "Keep the electric car battery within its recommended charging range.",
  url: "https://www.youtube.com/watch?v=example",
  versionId: 2,
  startSeconds: 12,
  endSeconds: 20,
  sourceKeys: ["battery"],
};
const validOutput = {
  assessment: "answered",
  missing: "",
  blocks: [{
    text: "The source recommends staying within the battery's charging range.",
    citations: [{ source: 1, quote: "within its recommended charging range" }],
  }],
};

function ollamaFixture(output: unknown, options: {
  cloudDisabled?: boolean;
  remote?: boolean;
  offline?: boolean;
  timeoutPath?: string;
} = {}) {
  const calls: Array<{ path: string; body: unknown }> = [];
  const fetchLocal: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin, "http://127.0.0.1:11434");
    assert.equal(init?.redirect, "error");
    calls.push({ path: url.pathname, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (url.pathname === options.timeoutPath) {
      await setTimeout(10_000, undefined, { signal: init?.signal ?? undefined });
    }
    switch (url.pathname) {
      case "/api/status":
        if (options.offline) throw new TypeError("Connection refused");
        return Response.json({ cloud: { disabled: options.cloudDisabled ?? true } });
      case "/api/tags":
        return Response.json({ models: [
          { name: "owner/custom:latest", size: 10 },
          { name: "qwen3:4b", size: 20 },
          { name: "embed:latest", size: 10 },
          { name: "network:latest", size: 10, remote_model: "network" },
          { name: "missing-size:latest", remote_host: "https://example.com" },
          { name: "model:cloud", size: 10 },
        ] });
      case "/api/show":
        return Response.json({
          details: { format: "gguf" },
          capabilities: String(init?.body).includes("embed:latest") ? ["embedding"] : ["completion"],
          ...(options.remote ? { remote_host: "https://example.com" } : {}),
        });
      case "/api/chat":
        return Response.json({ done: true, message: { content: JSON.stringify(output) } });
      default:
        assert.fail("Unexpected local model request");
    }
  };
  return { calls, fetchLocal };
}

test("checks the connection and verifies the selected installed model without asking a question", async () => {
  const fixture = ollamaFixture(validOutput);
  const synthesis = new LocalAskSynthesis("owner/custom", fixture.fetchLocal);
  assert.deepEqual(await synthesis.status(), {
    connection: "connected", selectedModel: "owner/custom:latest", modelStatus: "ready",
    models: ["embed:latest", "owner/custom:latest", "qwen3:4b"],
  });
  assert.equal((await synthesis.status("embed:latest")).modelStatus, "incompatible");
  assert.equal((await synthesis.status("unknown:latest")).modelStatus, "missing");
  assert.equal((await synthesis.status(null)).modelStatus, "off");
  assert.ok(!fixture.calls.some(({ path }) => path === "/api/chat"));
});

test("reports offline and cloud-enabled Ollama without inspecting models", async () => {
  const offline = ollamaFixture(validOutput, { offline: true });
  const cloud = ollamaFixture(validOutput, { cloudDisabled: false });
  assert.equal((await new LocalAskSynthesis(null, offline.fetchLocal).status()).connection, "offline");
  assert.equal((await new LocalAskSynthesis(null, cloud.fetchLocal).status()).connection, "cloud-enabled");
  assert.deepEqual(offline.calls.map(({ path }) => path), ["/api/status"]);
  assert.deepEqual(cloud.calls.map(({ path }) => path), ["/api/status"]);
});

test("reports no response when any Ollama readiness check times out", async () => {
  await Promise.all(["/api/status", "/api/tags", "/api/show"].map(async (timeoutPath) => {
    const fixture = ollamaFixture(validOutput, { timeoutPath });
    const status = await new LocalAskSynthesis("qwen3:4b", fixture.fetchLocal).status();
    assert.equal(status.connection, "not-responding", timeoutPath);
    assert.equal(status.modelStatus, "unchecked", timeoutPath);
    assert.equal(fixture.calls.at(-1)?.path, timeoutPath);
  }));
});

test("records a generation timeout and keeps cancelled or older unavailable answers distinct", async (context) => {
  const deadline = AbortSignal.timeout.bind(AbortSignal);
  context.mock.method(AbortSignal, "timeout", (milliseconds: number) => deadline(milliseconds > 10_000 ? 20 : milliseconds));
  const fixture = ollamaFixture(validOutput, { timeoutPath: "/api/chat" });
  const timeoutAnswer = await new LocalAskSynthesis("qwen3:4b", fixture.fetchLocal)
    .answer("Battery care", [passage], new AbortController().signal);
  assert.equal(fixture.calls.at(-1)?.path, "/api/chat");
  assert.deepEqual(savedSynthesis.parse(timeoutAnswer), { status: "unavailable", reason: "timeout" });

  const controller = new AbortController();
  const cancelled = new LocalAskSynthesis("qwen3:4b", (input, init) => {
    if (new URL(String(input)).pathname === "/api/chat") controller.abort();
    return fixture.fetchLocal(input, init);
  });
  assert.deepEqual(await cancelled.answer("Battery care", [passage], controller.signal), { status: "unavailable" });
  assert.deepEqual(savedSynthesis.parse({ status: "unavailable" }), { status: "unavailable" });
});

test("uses the chosen model for generation and honors explicit excerpts-only mode", async () => {
  const fixture = ollamaFixture(validOutput);
  const synthesis = new LocalAskSynthesis("qwen3:4b", fixture.fetchLocal);
  const signal = new AbortController().signal;
  assert.equal(await synthesis.answer("Battery care", [passage], signal, null), undefined);
  assert.equal(fixture.calls.length, 0);
  const answer = await synthesis.answer("Battery care", [passage], signal, "owner/custom:latest");
  assert.equal(answer?.status, "generated");
  assert.equal((fixture.calls.at(-1)?.body as { model: string }).model, "owner/custom:latest");
});

test("provides only the immediately previous question to resolve a follow-up", async () => {
  const fixture = ollamaFixture(validOutput);
  const synthesis = new LocalAskSynthesis("qwen3:4b", fixture.fetchLocal);
  await synthesis.answer("How does it work in winter?", [passage], new AbortController().signal, undefined, "Electric car battery care");
  const request = fixture.calls.at(-1)?.body as { messages: Array<{ content: string }> };
  assert.deepEqual(JSON.parse(request.messages[1].content), {
    question: "How does it work in winter?", previousQuestion: "Electric car battery care",
    excerpts: [{ source: 1, title: passage.title, text: passage.text }],
  });
});

test("uses only selected excerpts and maps exact supporting quotes to saved passage IDs", async () => {
  const fixture = ollamaFixture(validOutput);
  const synthesis = new LocalAskSynthesis("qwen3:4b", fixture.fetchLocal);
  const passages = Array.from({ length: 6 }, (_, index) => ({ ...passage, id: `ref:${index + 1}` }));
  const answer = await synthesis.answer("How should I charge my car battery?", passages, new AbortController().signal);
  assert.deepEqual(fixture.calls.map(({ path }) => path), ["/api/status", "/api/show", "/api/chat"]);
  const request = fixture.calls[2].body as { messages: Array<{ content: string }>; stream: boolean; format: object; tools?: unknown };
  assert.equal(request.stream, false);
  assert.equal(request.tools, undefined);
  assert.ok(request.format);
  assert.deepEqual(JSON.parse(request.messages[1].content).excerpts, passages.slice(0, 4).map(({ title, text }, index) => ({
    source: index + 1, title, text,
  })));
  assert.deepEqual(answer, {
    status: "generated", model: "qwen3:4b", missing: "",
    blocks: [{ text: validOutput.blocks[0].text, passageIds: ["ref:1"] }],
  });
});

test("sends no question or excerpts unless Ollama confirms local-only operation and a local model", async () => {
  for (const config of [{ cloudDisabled: false }, { remote: true }]) {
    const fixture = ollamaFixture(validOutput, config);
    const synthesis = new LocalAskSynthesis("qwen3:4b", fixture.fetchLocal);
    assert.deepEqual(await synthesis.answer("private question", [passage], new AbortController().signal), { status: "unavailable" });
    assert.ok(!fixture.calls.some(({ path }) => path === "/api/chat"));
    assert.ok(!JSON.stringify(fixture.calls).includes("private question"));
  }
  const fixture = ollamaFixture(validOutput);
  for (const model of ["", "model:cloud", "https://example.com/model"]) {
    const synthesis = new LocalAskSynthesis(model, fixture.fetchLocal);
    await synthesis.answer("private question", [passage], new AbortController().signal);
  }
  assert.deepEqual(fixture.calls, []);
});

test("falls back on fabricated source numbers, inaccurate quotes, or insufficient evidence", async () => {
  for (const citation of [
    { source: 3, quote: "within its recommended charging range" },
    { source: 1, quote: "a phrase absent from the transcript" },
  ]) {
    const fixture = ollamaFixture({
      ...validOutput, blocks: [{ ...validOutput.blocks[0], citations: [citation] }],
    });
    const synthesis = new LocalAskSynthesis("qwen3:4b", fixture.fetchLocal);
    assert.deepEqual(await synthesis.answer("Battery care", [passage], new AbortController().signal), { status: "unavailable" });
  }
  const fixture = ollamaFixture({ assessment: "insufficient", missing: "No winter charging guidance.", blocks: [] });
  const synthesis = new LocalAskSynthesis("qwen3:4b", fixture.fetchLocal);
  assert.deepEqual(await synthesis.answer("Winter charging", [passage], new AbortController().signal), { status: "insufficient" });
});
