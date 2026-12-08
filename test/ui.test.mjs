// Логика страницы на простых объектах вместо DOM: главное — при сбое
// предыдущий черновик не остаётся на экране.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MESSAGES, createTriageController, outcomeFromResponse } from "../ui.mjs";

function fakeView() {
  return {
    status: { textContent: "", dataset: {} },
    result: { hidden: true },
    topic: { textContent: "" },
    draft: { value: "" },
    button: { disabled: false },
  };
}

const reply = (status, body) => Promise.resolve({ status, json: async () => body });
const READY = { status: "ready", topic: "delivery", draft: "Спасибо, уточним сроки доставки." };
const MANUAL = { status: "manual_review", topic: null, draft: null };

test("после manual_review предыдущий черновик очищается и показано сообщение", async () => {
  const view = fakeView();
  const answers = [reply(200, READY), reply(200, MANUAL)];
  const { submit } = createTriageController({ view, fetch: () => answers.shift() });

  await submit("Когда доставка?");
  assert.equal(view.draft.value, READY.draft);
  assert.equal(view.topic.textContent, "Доставка");
  assert.equal(view.result.hidden, false);

  await submit("Когда доставка? [timeout]");
  assert.equal(view.draft.value, "");
  assert.equal(view.topic.textContent, "");
  assert.equal(view.result.hidden, true);
  assert.equal(view.status.textContent, MESSAGES.manual_review);
  assert.equal(view.button.disabled, false);
});

test("если сервер недоступен, черновик тоже очищается", async () => {
  const view = fakeView();
  const answers = [reply(200, READY), Promise.reject(new TypeError("Failed to fetch"))];
  const { submit } = createTriageController({ view, fetch: () => answers.shift() });

  await submit("Когда доставка?");
  await submit("Ещё вопрос");
  assert.equal(view.draft.value, "");
  assert.equal(view.result.hidden, true);
  assert.equal(view.status.textContent, MESSAGES.error);
});

test("пока идёт запрос, старый черновик уже скрыт, а кнопка заблокирована", async () => {
  const view = fakeView();
  let release;
  const answers = [reply(200, READY), new Promise((resolve) => (release = resolve))];
  const { submit } = createTriageController({ view, fetch: () => answers.shift() });

  await submit("Когда доставка?");
  const pending = submit("Сколько стоит?");
  assert.equal(view.draft.value, "");
  assert.equal(view.result.hidden, true);
  assert.equal(view.button.disabled, true);
  release({ status: 200, json: async () => MANUAL });
  await pending;
  assert.equal(view.button.disabled, false);
});

test("пустой ввод не уходит на сервер", async () => {
  const view = fakeView();
  let calls = 0;
  const { submit } = createTriageController({ view, fetch: () => (calls++, reply(200, READY)) });
  await submit("   ");
  assert.equal(calls, 0);
  assert.equal(view.status.textContent, MESSAGES.invalid_input);
});

test("ответ на устаревший запрос не перезаписывает новый", async () => {
  const view = fakeView();
  let releaseFirst;
  const answers = [new Promise((resolve) => (releaseFirst = resolve)), reply(200, MANUAL)];
  const { submit } = createTriageController({ view, fetch: () => answers.shift() });

  const first = submit("Первая заявка");
  await submit("Вторая заявка [error]");
  releaseFirst({ status: 200, json: async () => READY });
  await first;
  assert.equal(view.draft.value, "");
  assert.equal(view.status.textContent, MESSAGES.manual_review);
});

test("страница не верит ready без темы из списка или с пустым черновиком", () => {
  assert.equal(outcomeFromResponse(200, { status: "ready", topic: "refund", draft: "x" }).kind, "manual_review");
  assert.equal(outcomeFromResponse(200, { status: "ready", topic: "other", draft: " " }).kind, "manual_review");
  assert.equal(outcomeFromResponse(400, { status: "invalid_input" }).kind, "invalid_input");
  assert.equal(outcomeFromResponse(500, { status: "server_error" }).kind, "error");
  assert.equal(outcomeFromResponse(200, null).kind, "error");
});
