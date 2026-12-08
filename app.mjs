import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { classify as mockClassify } from "./mock-ai.mjs";
import { INVALID_INPUT, MODEL_TIMEOUT_MS, readTriageInput, triage } from "./triage.mjs";

const MAX_BODY_BYTES = 64 * 1024;

const STATIC_FILES = {
  "/": { file: "./index.html", type: "text/html; charset=utf-8" },
  "/ui.mjs": { file: "./ui.mjs", type: "text/javascript; charset=utf-8" },
};

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

// Читает тело целиком; сверх лимита байты не копятся, а отбрасываются.
async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size <= MAX_BODY_BYTES) chunks.push(chunk);
  }
  return size > MAX_BODY_BYTES ? null : Buffer.concat(chunks).toString("utf8");
}

export function createTriageServer({
  classify = mockClassify,
  timeoutMs = MODEL_TIMEOUT_MS,
  log = (message) => console.warn(message),
} = {}) {
  // Map: поиск только по своим ключам, без свойств прототипа объекта.
  const files = new Map(
    Object.entries(STATIC_FILES).map(([path, { file, type }]) => [
      path,
      { body: readFileSync(new URL(file, import.meta.url)), type },
    ]),
  );

  async function handleTriage(request, response) {
    const rawBody = await readBody(request);
    if (rawBody === null) return json(response, 413, { status: "payload_too_large" });

    const text = readTriageInput(rawBody);
    if (text === null) return json(response, 400, INVALID_INPUT);

    const { body, reason } = await triage(text, { classify, timeoutMs });
    if (reason) log(`[triage] manual_review: ${reason}`);
    return json(response, 200, body);
  }

  return createServer(async (request, response) => {
    const file = request.method === "GET" && files.get(request.url);
    if (file) {
      response.writeHead(200, { "Content-Type": file.type });
      response.end(file.body);
      return;
    }
    if (request.method !== "POST" || request.url !== "/api/triage") {
      return json(response, 404, { status: "not_found" });
    }
    try {
      await handleTriage(request, response);
    } catch (error) {
      log(`[triage] server_error: ${error?.message ?? error}`);
      if (!response.headersSent) json(response, 500, { status: "server_error" });
      else response.end();
    }
  });
}
