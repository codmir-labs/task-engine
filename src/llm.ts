/**
 * The one thing the engine needs from a model: text in, text out, with token counts when the backend reports them.
 * Any backend fits behind it: a hosted API, a local llama.cpp / Ollama / vLLM server, a test fake.
 */
export interface LlmMessage {
  role: "user" | "assistant";
  content: string;
}

export interface LlmRequest {
  system?: string;
  messages: LlmMessage[];
  maxTokens: number;
  /** Overrides the provider's default model for this call. */
  model?: string;
  signal?: AbortSignal;
}

export interface LlmResponse {
  text: string;
  /** The model that answered (the backend's name for it). */
  model: string;
  inputTokens?: number;
  outputTokens?: number;
}

export interface LlmProvider {
  /** Short name for traces, e.g. "anthropic" or "local". */
  readonly name: string;
  complete(request: LlmRequest): Promise<LlmResponse>;
}

export interface OpenAICompatibleOptions {
  /** Base URL up to and including `/v1`, e.g. `http://127.0.0.1:8080/v1` (llama.cpp server) or `http://localhost:11434/v1` (Ollama). */
  baseUrl: string;
  model: string;
  apiKey?: string;
  name?: string;
  fetchImpl?: typeof fetch;
}

/** The OpenAI chat-completions wire format, which llama.cpp, Ollama, vLLM, LM Studio and most gateways speak. */
export function openAICompatibleProvider(options: OpenAICompatibleOptions): LlmProvider {
  const fetchImpl = options.fetchImpl ?? fetch;
  const url = `${options.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  return {
    name: options.name ?? "openai-compatible",
    async complete(request) {
      const model = request.model ?? options.model;
      const messages = [
        ...(request.system ? [{ role: "system", content: request.system }] : []),
        ...request.messages.map((m) => ({ role: m.role, content: m.content })),
      ];
      const res = await fetchImpl(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(options.apiKey ? { Authorization: `Bearer ${options.apiKey}` } : {}),
        },
        body: JSON.stringify({ model, messages, max_tokens: request.maxTokens, stream: false }),
        signal: request.signal,
      });
      if (!res.ok) throw new Error(`LLM backend answered HTTP ${res.status}`);
      const body = (await res.json()) as {
        model?: string;
        choices?: Array<{ message?: { content?: string | null } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const text = body.choices?.[0]?.message?.content;
      if (typeof text !== "string") throw new Error("LLM backend returned no message content");
      return {
        text,
        model: body.model ?? model,
        ...(typeof body.usage?.prompt_tokens === "number" ? { inputTokens: body.usage.prompt_tokens } : {}),
        ...(typeof body.usage?.completion_tokens === "number" ? { outputTokens: body.usage.completion_tokens } : {}),
      };
    },
  };
}
