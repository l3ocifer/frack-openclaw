/**
 * Native A2A JSON-RPC ingress.
 *
 * Homelab-local (see homelab/PATCHES.md, patch id `a2a-gateway-ingress`).
 * Serves `/.well-known/agent-card.json`, `/a2a` and `/a2a/v1/*` so the
 * agent-bus and cross-agent handoffs reach this agent natively instead of
 * through a sidecar. Inbound A2A is bridged onto the same embedded agent
 * runtime as the WebSocket `chat.send` path.
 *
 * The release overlay mounts this on upstream HTTP work admission.
 */
import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { readJsonBodyOrError } from "./http-common.js";
import type { handleChatSend } from "./server-methods/chat-send-handler.js";
import type { GatewayRequestContext } from "./server-methods/types.js";

type A2aRequestBody = Record<string, unknown>;

const CARD_PATHS = new Set(["/.well-known/agent-card.json", "/.well-known/agent.json"]);
const RPC_PATHS = new Set(["/a2a", "/a2a/v1/message:send", "/a2a/v1/message/send", "/a2a/v1/tasks/get"]);
const MAX_BODY_BYTES = 64 * 1024;

function hasBusAuthorization(header: string | undefined, secret: string | undefined): boolean {
  if (!secret || !header) {
    return false;
  }
  const expected = Buffer.from(`Bearer ${secret}`);
  const supplied = Buffer.from(header);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

function writeA2aJson(res: ServerResponse, statusCode: number, body: unknown): void {
  const payload = Buffer.from(JSON.stringify(body));
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Content-Length", String(payload.length));
  res.end(payload);
}

function a2aParams(body: A2aRequestBody): A2aRequestBody {
  return body.params && typeof body.params === "object" && !Array.isArray(body.params)
    ? (body.params as A2aRequestBody)
    : body;
}

function a2aText(body: A2aRequestBody): string {
  const params = a2aParams(body);
  const message =
    params.message && typeof params.message === "object" && !Array.isArray(params.message)
      ? (params.message as A2aRequestBody)
      : params;
  const parts = Array.isArray(message.parts) ? message.parts : [];
  const chunks = parts
    .filter((part): part is A2aRequestBody => typeof part === "object" && part !== null)
    .map((part) => (typeof part.text === "string" ? part.text : ""))
    .filter(Boolean);
  if (chunks.length > 0) {
    return chunks.join("\n\n");
  }
  for (const key of ["text", "goal"]) {
    const value = params[key] ?? body[key];
    if (typeof value === "string" && value.trim()) {
      return value;
    }
  }
  return JSON.stringify(body);
}

function a2aTaskId(body: A2aRequestBody): string {
  const params = a2aParams(body);
  for (const key of ["task_id", "taskId", "id"]) {
    const value = params[key] ?? body[key];
    if (typeof value === "string" && value.trim()) {
      return value;
    }
  }
  return `a2a-${Date.now().toString(36)}`;
}

function a2aJsonRpcResult(id: unknown, result: unknown): A2aRequestBody {
  return { jsonrpc: "2.0", id: id ?? null, result };
}

/**
 * Builds the A2A ingress handler. Returns `true` when the request was handled
 * so the caller can fall through to normal gateway routing otherwise.
 *
 * `getGatewayRequestContext` is read per request, not captured: the context is
 * only populated once startup finishes, and this handler is constructed while
 * runtime state is still being assembled.
 */
export function createA2aIngressHandler(params: {
  getGatewayRequestContext: () => GatewayRequestContext | undefined;
  dispatch?: typeof handleChatSend;
}): (req: IncomingMessage, res: ServerResponse) => Promise<boolean> {
  return async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (!CARD_PATHS.has(url.pathname) && !RPC_PATHS.has(url.pathname)) {
      return false;
    }
    if (req.method === "GET" && CARD_PATHS.has(url.pathname)) {
      const agentId = process.env.AGENT_ID?.trim() || "main";
      writeA2aJson(res, 200, {
        name: agentId,
        description: `${agentId} OpenClaw native A2A endpoint`,
        url: `http://${agentId}.agents-shared.svc.cluster.local:8443`,
        version: "1.0.0",
        protocolVersion: "0.3.0",
        preferredTransport: "JSONRPC",
        capabilities: {
          streaming: false,
          pushNotifications: false,
          stateTransitionHistory: false,
        },
        defaultInputModes: ["text/plain", "application/json"],
        defaultOutputModes: ["application/json"],
        skills: [
          {
            id: "message-send",
            name: "message/send",
            description: "Send an A2A handoff into the native OpenClaw agent runtime.",
          },
        ],
      });
      return true;
    }
    if (req.method !== "POST" || !RPC_PATHS.has(url.pathname)) {
      writeA2aJson(res, 405, { error: "method not allowed" });
      return true;
    }
    if (!hasBusAuthorization(req.headers.authorization, process.env.A2A_BEARER_TOKEN)) {
      writeA2aJson(res, 401, { error: "unauthorized" });
      return true;
    }
    const body = await readJsonBodyOrError(req, res, MAX_BODY_BYTES, 10_000);
    if (body === undefined) {
      return true;
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      writeA2aJson(res, 400, { error: "expected a JSON-RPC object" });
      return true;
    }
    const rpc = body as A2aRequestBody;
    const taskId = a2aTaskId(rpc);
    if (!/^[A-Za-z0-9._-]{1,128}$/.test(taskId)) {
      writeA2aJson(res, 400, { error: "invalid task ID" });
      return true;
    }
    if (url.pathname === "/a2a/v1/tasks/get") {
      writeA2aJson(
        res,
        200,
        a2aJsonRpcResult(rpc.id, { id: taskId, status: { state: "submitted" } }),
      );
      return true;
    }
    const gatewayRequestContext = params.getGatewayRequestContext();
    if (!gatewayRequestContext) {
      writeA2aJson(
        res,
        503,
        a2aJsonRpcResult(rpc.id, {
          id: taskId,
          status: { state: "failed" },
          details: "gateway still starting",
        }),
      );
      return true;
    }
    const message = a2aText(rpc);
    // Per-task session key: each mission/handoff gets its own transcript +
    // session-write-lock lane, so inbound A2A turns never serialize behind a
    // single shared `agent:main:a2a:a2a` session (the documented re-entrant
    // lock self-deadlock). Re-dispatch of the same task_id resumes the same
    // session, preserving turn continuity.
    const sessionKey = `agent:main:a2a:${taskId}`;
    let accepted = false;
    let resultPayload: unknown;
    let resultError: unknown;
    const dispatch = params.dispatch ?? (await import("./server-methods/chat-send-handler.js")).handleChatSend;
    await dispatch({
      req: { type: "req", id: `a2a-${taskId}`, method: "chat.send" },
      client: null,
      isWebchatConnect: () => false,
      context: gatewayRequestContext,
      params: { sessionKey, message, idempotencyKey: taskId },
      respond: (ok: boolean, payload?: unknown, error?: unknown) => {
        accepted = ok === true;
        resultPayload = payload;
        resultError = error;
      },
    });
    writeA2aJson(
      res,
      accepted ? 202 : 500,
      a2aJsonRpcResult(rpc.id, {
        id: taskId,
        status: { state: accepted ? "submitted" : "failed" },
        details: accepted ? resultPayload : resultError,
      }),
    );
    return true;
  };
}
