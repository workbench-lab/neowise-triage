// Логика страницы без привязки к настоящему DOM: view — объект с элементами
// (status, result, topic, draft, button). В браузере это реальные элементы,
// в тестах — простые объекты с теми же свойствами.

export const TOPIC_LABELS = Object.freeze({
  delivery: "Доставка",
  pricing: "Цена и стоимость",
  other: "Другое",
});

export const MESSAGES = Object.freeze({
  loading: "Разбираем заявку…",
  ready: "Готово. Проверьте черновик перед отправкой клиенту.",
  manual_review:
    "AI не смог разобрать эту заявку. Определите тему и напишите ответ вручную — черновика нет.",
  invalid_input: "Введите текст заявки.",
  error: "Сервис не ответил. Разберите заявку вручную или попробуйте ещё раз позже.",
});

const CLIENT_TIMEOUT_MS = 5_000;

// Ответ API -> состояние страницы. Ответ проверяется ещё раз: страница
// показывает черновик, только если он действительно есть.
export function outcomeFromResponse(httpStatus, body) {
  const status = body?.status;
  if (httpStatus === 200 && status === "ready") {
    const { topic, draft } = body;
    if (Object.hasOwn(TOPIC_LABELS, topic) && typeof draft === "string" && draft.trim() !== "") {
      return { kind: "ready", topic, draft };
    }
    return { kind: "manual_review" };
  }
  if (httpStatus === 200 && status === "manual_review") return { kind: "manual_review" };
  if (httpStatus === 400 && status === "invalid_input") return { kind: "invalid_input" };
  return { kind: "error" };
}

// Единственное место, которое меняет экран. Всё, кроме ready, очищает тему и черновик.
export function render(view, outcome) {
  const ready = outcome.kind === "ready";
  view.status.textContent = MESSAGES[outcome.kind];
  view.status.dataset.kind = outcome.kind;
  view.topic.textContent = ready ? TOPIC_LABELS[outcome.topic] : "";
  view.draft.value = ready ? outcome.draft : "";
  view.result.hidden = !ready;
  view.button.disabled = outcome.kind === "loading";
}

export function createTriageController({ view, fetch, timeoutMs = CLIENT_TIMEOUT_MS }) {
  let lastRequest = 0;

  async function submit(text) {
    const requestId = ++lastRequest;
    if (typeof text !== "string" || text.trim() === "") {
      render(view, { kind: "invalid_input" });
      return;
    }
    render(view, { kind: "loading" });

    let outcome;
    try {
      const reply = await fetch("/api/triage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      outcome = outcomeFromResponse(reply.status, await reply.json());
    } catch {
      outcome = { kind: "error" };
    }
    // Ответ на устаревший запрос не должен перезаписать более новый результат.
    if (requestId === lastRequest) render(view, outcome);
  }

  return { submit };
}
