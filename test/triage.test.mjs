import { test } from "node:test";
import assert from "node:assert/strict";
import { classify } from "../mock-ai.mjs";
import { MANUAL_REVIEW, checkModelOutput, readTriageInput, triage } from "../triage.mjs";

test("readTriageInput отклоняет пустой, отсутствующий, нестроковый ввод и битый JSON", () => {
  const invalid = [
    "",
    "{",
    "not json",
    "null",
    "42",
    '"text"',
    "[]",
    "{}",
    '{"text":""}',
    '{"text":"   \\n\\t"}',
    '{"text":42}',
    '{"text":null}',
    '{"text":["a"]}',
  ];
  for (const raw of invalid) assert.equal(readTriageInput(raw), null, `ввод ${raw} должен быть отклонён`);
  assert.equal(readTriageInput('{"text":"  Где доставка?  "}'), "Где доставка?");
});

test("checkModelOutput пропускает только объект с темой из списка и непустым черновиком", () => {
  assert.deepEqual(checkModelOutput('{"topic":"pricing","draft":" Ответ ","extra":1}'), {
    ok: true,
    topic: "pricing",
    draft: "Ответ",
  });
  const cases = [
    [undefined, "not_a_string"],
    ["model output is not JSON", "bad_json"],
    ["null", "not_an_object"],
    ['["delivery"]', "not_an_object"],
    ['{"topic":"refund","draft":"Ответ"}', "bad_topic"],
    ['{"topic":"Delivery","draft":"Ответ"}', "bad_topic"],
    ['{"draft":"Ответ"}', "bad_topic"],
    ['{"topic":"other","draft":"  "}', "empty_draft"],
    ['{"topic":"other","draft":7}', "empty_draft"],
    ['{"topic":"other"}', "empty_draft"],
  ];
  for (const [output, reason] of cases) {
    assert.deepEqual(checkModelOutput(output), { ok: false, reason }, `ответ модели ${output}`);
  }
});

test("каждый сценарий сбоя имитатора даёт manual_review", async () => {
  const cases = [
    ["Где мой заказ? [timeout]", "timeout"],
    ["Где мой заказ? [error]", "model_error"],
    ["Где мой заказ? [bad-json]", "bad_json"],
    ["Где мой заказ? [bad-topic]", "bad_topic"],
    ["Где мой заказ? [empty-draft]", "empty_draft"],
  ];
  for (const [text, reason] of cases) {
    assert.deepEqual(await triage(text, { classify }), { body: MANUAL_REVIEW, reason }, text);
  }
});

test("обычный текст даёт ready с темой", async () => {
  const delivery = await triage("Когда будет доставка?", { classify });
  assert.equal(delivery.body.status, "ready");
  assert.equal(delivery.body.topic, "delivery");
  assert.ok(delivery.body.draft.length > 0);
  assert.equal((await triage("Какая цена?", { classify })).body.topic, "pricing");
  assert.equal((await triage("Здравствуйте", { classify })).body.topic, "other");
});

test("таймаут срабатывает через ~300 мс, даже если модель игнорирует signal", async () => {
  const hangingModel = () => new Promise(() => {});
  const started = performance.now();
  const result = await triage("Где доставка?", { classify: hangingModel });
  const elapsed = performance.now() - started;
  assert.deepEqual(result, { body: MANUAL_REVIEW, reason: "timeout" });
  assert.ok(elapsed >= 250 && elapsed < 1_000, `ожидание ${Math.round(elapsed)} мс`);
});

test("модель, бросающая исключение синхронно, тоже даёт manual_review", async () => {
  const brokenModel = () => {
    throw new TypeError("boom");
  };
  assert.deepEqual(await triage("Где доставка?", { classify: brokenModel }), {
    body: MANUAL_REVIEW,
    reason: "model_error",
  });
});
