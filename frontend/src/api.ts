export type ChatMode = "cloud" | "direct" | "mock";

export type ChatEvent =
  | { type: "message_delta" | "message_complete"; messageId: string; text: string; mode?: ChatMode }
  | { type: "await_input" | "completed"; mode?: ChatMode }
  | { type: "error"; code: string; mode?: ChatMode };

const VALID_MODES = new Set<string>(["cloud", "direct", "mock"]);

export async function createSession(signal?: AbortSignal): Promise<string> {
  const response = await fetch("/api/sessions", { method: "POST", signal });
  if (!response.ok) throw new Error("create_session");
  const { id, mode } = await response.json();
  if (!VALID_MODES.has(mode) || typeof id !== "string") throw new Error("invalid_session");
  return id;
}

export async function* sendTurn(session: string, query: string, signal?: AbortSignal): AsyncGenerator<ChatEvent> {
  const response = await fetch(`/api/sessions/${session}/turns`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query }),
    signal,
  });
  if (!response.ok || !response.body) throw new Error("turn_unavailable");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        if (buffer.trim()) throw new Error("incomplete_stream");
        return;
      }
      buffer += value;
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line);
        if (!VALID_MODES.has(event.mode)) throw new Error("unexpected_mode");
        yield event as ChatEvent;
      }
    }
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
}
