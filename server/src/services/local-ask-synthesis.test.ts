import assert from "node:assert/strict";
import test from "node:test";
import type { ComparePassage } from "../models/compare.model";
import { LocalAskSynthesis } from "./local-ask-synthesis";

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

function ollamaFixture(output: unknown, options: { cloudDisabled?: boolean; remote?: boolean } = {}) {
  const calls: Array<{ path: string; body: unknown }> = [];
  const fetchLocal: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin, "http://127.0.0.1:11434");
    assert.equal(init?.redirect, "error");
    calls.push({ path: url.pathname, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    switch (url.pathname) {
      case "/api/status":
        return Response.json({ cloud: { disabled: options.cloudDisabled ?? true } });
      case "/api/show":
        return Response.json({ details: { format: "gguf" }, ...(options.remote ? { remote_host: "https://example.com" } : {}) });
      case "/api/chat":
        return Response.json({ done: true, message: { content: JSON.stringify(output) } });
      default:
        assert.fail("Unexpected local model request");
    }
  };
  return { calls, fetchLocal };
}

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
