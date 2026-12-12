import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import test from "node:test";
import { createA2aIngressHandler } from "./server-a2a-ingress.js";
import type { GatewayRequestContext } from "./server-methods/types.js";

test("A2A accepts authenticated fleet tasks into the native session and rejects invalid intake", async () => {
  const previous = process.env.A2A_BEARER_TOKEN;
  process.env.A2A_BEARER_TOKEN = "fixture-only";
  let ready = false;
  let calls = 0;
  const handler = createA2aIngressHandler({
    getGatewayRequestContext: () => ready ? {} as GatewayRequestContext : undefined,
    dispatch: async ({ params, respond }) => {
      calls++;
      assert.equal(params.sessionKey, "agent:main:a2a:task-fixture");
      assert.equal(params.idempotencyKey, "task-fixture");
      assert.equal(params.message, "fixture task");
      respond(true, { accepted: true });
    },
  });
  const server = createServer(async (req, res) => {
    if (!(await handler(req, res))) {
      res.writeHead(404).end();
    }
  });
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const base = `http://127.0.0.1:${address.port}`;
    const task = JSON.stringify({
      jsonrpc: "2.0", id: 1, params: { task_id: "task-fixture", text: "fixture task" },
    });
    const send = (body = task, authorization = "Bearer fixture-only") =>
      fetch(base + "/a2a/v1/message:send", {
        method: "POST", headers: { authorization, "content-type": "application/json" }, body,
      });
    assert.equal((await fetch(base + "/.well-known/agent-card.json")).status, 200);
    assert.equal((await fetch(base + "/normal")).status, 404);
    assert.equal((await send(task, "Bearer wrong")).status, 401);
    assert.equal((await send()).status, 503);
    ready = true;
    assert.equal((await send("null")).status, 400);
    assert.equal((await send(JSON.stringify({ params: { task_id: "invalid:session" } }))).status, 400);
    assert.equal((await send(JSON.stringify({ text: "x".repeat(65536) }))).status, 413);
    const response = await send();
    assert.equal(response.status, 202);
    assert.equal((await response.json()).result.status.state, "submitted");
    assert.equal(calls, 1);
  } finally {
    if (previous === undefined) {
      delete process.env.A2A_BEARER_TOKEN;
    } else {
      process.env.A2A_BEARER_TOKEN = previous;
    }
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});
