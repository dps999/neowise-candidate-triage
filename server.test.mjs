import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { after, before, test } from "node:test";

let server;
let endpoint;

before(async () => {
  server = spawn(process.execPath, ["server.mjs"], {
    cwd: new URL(".", import.meta.url),
    env: { ...process.env, PORT: "0" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const lines = createInterface({ input: server.stdout });
  for await (const url of lines) {
    endpoint = new URL("/api/triage", url);
    break;
  }
  assert.ok(endpoint, "Сервер должен сообщить адрес после запуска");
});

after(async () => {
  if (server?.pid && server.exitCode === null && server.signalCode === null) {
    const exited = once(server, "exit");
    server.kill();
    await exited;
  }
});

async function triage(body, signal) {
  const reply = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    signal,
  });
  return { status: reply.status, data: await reply.json() };
}

test("возвращает тему и черновик для корректной заявки", async () => {
  assert.deepEqual(await triage(JSON.stringify({ text: "  Когда будет доставка?  " })), {
    status: 200,
    data: {
      status: "ready",
      topic: "delivery",
      draft: "Спасибо за обращение. Уточним детали заявки.",
    },
  });
});

for (const [label, body] of [
  ["пустая строка", '{"text":""}'],
  ["строка из пробелов", '{"text":"  "}'],
  ["нет поля text", "{}"],
  ["число вместо строки", '{"text":42}'],
  ["null вместо объекта", "null"],
  ["битый JSON", '{"text":'],
]) {
  test(`возвращает 400 при некорректном вводе (${label})`, async () => {
    assert.deepEqual(await triage(body), {
      status: 400,
      data: { status: "invalid_input" },
    });
  });
}

for (const marker of ["[timeout]", "[error]", "[bad-json]", "[bad-topic]", "[empty-draft]"]) {
  test(`переводит заявку на ручной разбор при ${marker}`, async () => {
    const signal = marker === "[timeout]" ? AbortSignal.timeout(1_000) : undefined;
    assert.deepEqual(await triage(JSON.stringify({ text: marker }), signal), {
      status: 200,
      data: { status: "manual_review", topic: null, draft: null },
    });
  });
}
