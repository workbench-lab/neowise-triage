// Логика разбора заявки без HTTP: проверка ввода, вызов модели с таймаутом
// и проверка ответа модели. Сервер и тесты используют одни и те же функции.

export const TOPICS = Object.freeze(["delivery", "pricing", "other"]);
export const MODEL_TIMEOUT_MS = 300;

export const INVALID_INPUT = Object.freeze({ status: "invalid_input" });
export const MANUAL_REVIEW = Object.freeze({ status: "manual_review", topic: null, draft: null });

// Тело запроса -> текст заявки или null, если ввод некорректен
// (битый JSON, не объект, нет поля text, не строка, пустая строка или одни пробелы).
export function readTriageInput(rawBody) {
  let body;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return null;
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
  const { text } = body;
  if (typeof text !== "string" || text.trim() === "") return null;
  return text.trim();
}

// Сырой ответ модели -> { topic, draft } или причина, по которой ответ не годится.
// Здесь проверяется результат AI: JSON-объект, тема из списка, непустой черновик.
export function checkModelOutput(output) {
  if (typeof output !== "string") return { ok: false, reason: "not_a_string" };
  let parsed;
  try {
    parsed = JSON.parse(output);
  } catch {
    return { ok: false, reason: "bad_json" };
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, reason: "not_an_object" };
  }
  const { topic, draft } = parsed;
  if (!TOPICS.includes(topic)) return { ok: false, reason: "bad_topic" };
  if (typeof draft !== "string" || draft.trim() === "") return { ok: false, reason: "empty_draft" };
  // Берём только известные поля: лишнее из ответа модели клиенту не уходит.
  return { ok: true, topic, draft: draft.trim() };
}

// Вызывает модель и ждёт не дольше timeoutMs. Таймер срабатывает, даже если
// модель не умеет останавливаться по signal; signal всё равно передаём,
// чтобы имитатор прекратил ожидание.
export async function callModel(classify, text, timeoutMs) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(Object.assign(new Error(`model timeout after ${timeoutMs} ms`), { reason: "timeout" }));
    }, timeoutMs);
  });
  try {
    const answer = Promise.resolve().then(() => classify(text, { signal: controller.signal }));
    return await Promise.race([answer, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

// Текст заявки -> ответ API и причина для лога сервера (текст заявки в лог не пишем).
export async function triage(text, { classify, timeoutMs = MODEL_TIMEOUT_MS }) {
  let output;
  try {
    output = await callModel(classify, text, timeoutMs);
  } catch (error) {
    return { body: MANUAL_REVIEW, reason: error?.reason ?? "model_error" };
  }
  const checked = checkModelOutput(output);
  if (!checked.ok) return { body: MANUAL_REVIEW, reason: checked.reason };
  return { body: { status: "ready", topic: checked.topic, draft: checked.draft }, reason: null };
}
