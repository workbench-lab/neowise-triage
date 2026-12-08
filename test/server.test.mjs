// Проверяет API через настоящий запуск `node server.mjs`, как его запускает менеджер.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const MANUAL_REVIEW = { status: "manual_review", topic: null, draft: null };
let server;
let baseUrl;

before(async () => {
  server = spawn(process.execPath, [fileURLToPath(new URL("../server.mjs", import.meta.url))], {
    env: { ...process.env, PORT: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  baseUrl = await new Promise((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error(`сервер не запустился: ${output}`)), 5_000);
    server.stdout.on("data", (chunk) => {
      output += chunk;
      const match = output.match(/Listening on (http:\/\/\S+)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    server.on("exit", (code) => reject(new Error(`сервер завершился с кодом ${code}: ${output}`)));
  });
});

after(() => server?.kill());

function post(body) {
  return fetch(`${baseUrl}/api/triage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
}

test("некорректный ввод -> 400 invalid_input", async () => {
  const bodies = ["{", "", "null", "[]", "{}", '{"text":""}', '{"text":"   "}', '{"text":42}'];
  for (const body of bodies) {
    const reply = await post(body);
    assert.equal(reply.status, 400, `тело ${body}`);
    assert.deepEqual(await reply.json(), { status: "invalid_input" }, `тело ${body}`);
  }
});

test("сбои модели -> 200 manual_review без темы и черновика", async () => {
  for (const marker of ["[timeout]", "[error]", "[bad-json]", "[bad-topic]", "[empty-draft]"]) {
    const started = performance.now();
    const reply = await post(JSON.stringify({ text: `Где доставка? ${marker}` }));
    const elapsed = performance.now() - started;
    assert.equal(reply.status, 200, marker);
    assert.deepEqual(await reply.json(), MANUAL_REVIEW, marker);
    assert.ok(elapsed < 1_000, `${marker}: ответ за ${Math.round(elapsed)} мс`);
  }
});

test("корректный ответ модели -> 200 ready", async () => {
  const reply = await post(JSON.stringify({ text: "Когда будет доставка?" }));
  assert.equal(reply.status, 200);
  const body = await reply.json();
  assert.deepEqual(Object.keys(body).sort(), ["draft", "status", "topic"]);
  assert.equal(body.status, "ready");
  assert.equal(body.topic, "delivery");
  assert.equal(typeof body.draft, "string");
  assert.ok(body.draft.trim().length > 0);
});

test("слишком большое тело -> 413", async () => {
  const reply = await post(JSON.stringify({ text: "а".repeat(70_000) }));
  assert.equal(reply.status, 413);
  assert.deepEqual(await reply.json(), { status: "payload_too_large" });
});

test("страница и её скрипт отдаются", async () => {
  const page = await fetch(`${baseUrl}/`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /\/ui\.mjs/);
  const script = await fetch(`${baseUrl}/ui.mjs`);
  assert.equal(script.status, 200);
  assert.match(script.headers.get("content-type"), /javascript/);
  assert.equal((await fetch(`${baseUrl}/missing`)).status, 404);
});
