import {
  BASE_KEYS,
  BEAT_EFFECTS,
  FACE_KEYS,
  SPRITE_POSITIONS,
  type ChatMessagePayload,
  type ProviderConfig,
} from "@vnplayer/shared";
import type { LLMProvider, ProviderTurnContext, ProviderTurnOutput } from "./types.ts";

export interface OpenAIProviderOptions {
  config: ProviderConfig;
  fetchImpl?: typeof fetch;
}

export function buildDeliverVnTurnTool(
  maxBeats = 3,
  availableLocationIds: readonly string[] = [],
  isRemoteCall = false,
  ownPrivateRoomId?: string,
  speakerLocationId?: string | null,
  listenerIds: string[] = [],
  timingHints = false
) {
  const remoteInviteIds = [
    ...new Set(
      [speakerLocationId, ownPrivateRoomId].filter(
        (id): id is string => Boolean(id)
      )
    ),
  ];
  const movementProp = isRemoteCall
    ? {
        agreeToComeOver: {
          type: "object",
          description:
            "Optional: ONLY include if the player asked YOU to come over to their location AND you genuinely agree in-character to head over. Never use this when the player offered to come meet you instead.",
          properties: {
            reason: { type: "string" },
          },
        },
        ...(remoteInviteIds.length > 0
          ? {
              suggestMove: {
                type: "object",
                description:
                  "Optional: ONLY include if the player asks to come meet you at your current location (or you invite them to your current location or your own private room) AND you agree.",
                properties: {
                  locationId: { type: "string", enum: remoteInviteIds },
                  reason: { type: "string" },
                },
                required: ["locationId"],
              },
            }
          : {}),
      }
    : {
        suggestMove: {
          type: "object",
          description:
            "Optional: call when suggesting to move to another location together, inviting the player to your private room, or agreeing to the player's request to go somewhere.",
          properties: {
            locationId:
              availableLocationIds.length > 0
                ? { type: "string", enum: [...availableLocationIds] }
                : { type: "string" },
            reason: { type: "string" },
          },
          required: ["locationId"],
        },
      };

  return {
    type: "function",
    function: {
      name: "deliver_vn_turn",
      description: `Deliver 1 to ${maxBeats} sequential Visual Novel beats with character face/outfit changes, optional mood update, and optional ${isRemoteCall ? "agreement to come over" : "location move suggestion"}.`,
      parameters: {
        type: "object",
        properties: {
          innerThought: {
            type: "string",
            description:
              "Private first-person ('I') inner reaction before speaking or acting: what you are doing right now, how what just happened lands against your feelings/history/schedule, and what you choose to say aloud vs. hold back. Never shown to the other person.",
          },
          beats: {
            type: "array",
            minItems: 1,
            maxItems: maxBeats,
            items: {
              type: "object",
              properties: {
                face: { type: "string", enum: [...FACE_KEYS] },
                ...(timingHints ? {
                  pauseBeforeMs: { type: "integer", minimum: 0, maximum: 1200 },
                  speed: { type: "string", enum: ["instant", "slow", "normal", "fast"] },
                } : {}),
                ...(!isRemoteCall && listenerIds.length ? {
                  reaction: {
                    type: "object", required: ["character"],
                    properties: {
                      character: { type: "string", enum: listenerIds },
                      face: { type: "string", enum: [...FACE_KEYS] },
                      fx: { type: "string", enum: BEAT_EFFECTS.filter((fx) => !fx.startsWith("shake")) },
                    },
                  },
                } : {}),
                base: { type: "string", enum: [...BASE_KEYS] },
                ...(isRemoteCall
                  ? {
                      fx: {
                        type: "string",
                        enum: ["hop", "nod", "tremble", "recoil"],
                      },
                    }
                  : {
                      pos: { type: "string", enum: [...SPRITE_POSITIONS] },
                      fx: { type: "string", enum: [...BEAT_EFFECTS] },
                    }),
                action: { type: "string" },
                dialogue: { type: "string" },
              },
              required: ["face"],
            },
          },
          ...(!isRemoteCall && listenerIds.length ? {
            nextSpeaker: { type: "string", enum: [...listenerIds, "user"] },
          } : {}),
          appointment: {
            type: "object",
            properties: {
              dayOffset: { type: "integer", minimum: 0, maximum: 7 },
              time: { type: "string", description: "24-hour HH:MM" },
              location: { type: "string", description: "Public venue ID" },
              activity: { type: "string" },
              duration: { type: "integer", minimum: 5, maximum: 180 },
            },
            required: ["dayOffset", "time", "location", "activity", "duration"],
          },
          mood: { type: "string" },
          trustDelta: { type: "number" },
          moraleDelta: { type: "number" },
          energyDelta: { type: "number" },
          note: { type: "string" },
          relationshipUpdates: {
            type: "array",
            description:
              "Optional: include ONLY when your opinion or standing toward another operator meaningfully shifts this turn.",
            items: {
              type: "object",
              properties: {
                targetCharacterId: { type: "string" },
                delta: { type: "number" },
                standing: { type: "string" },
                note: { type: "string" },
              },
              required: ["targetCharacterId"],
            },
          },
          ...movementProp,
        },
        required: ["beats"],
      },
    },
  };
}

export class OpenAICompatibleProvider implements LLMProvider {
  readonly kind: string;
  readonly model: string;
  private config: ProviderConfig;
  private fetchImpl: typeof fetch;

  constructor(options: OpenAIProviderOptions) {
    this.config = options.config;
    this.kind = options.config.kind;
    this.model = options.config.model;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private getApiKey(): string {
    return (
      this.config.apiKey?.trim() ||
      process.env.OPENROUTER_API_KEY?.trim() ||
      process.env.OPENAI_API_KEY?.trim() ||
      ""
    );
  }

  private buildHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    const apiKey = this.getApiKey();
    if (apiKey) {
      headers["Authorization"] = `Bearer ${apiKey}`;
    }
    if (this.config.kind === "openrouter") {
      headers["HTTP-Referer"] = "http://localhost:5173";
      headers["X-Title"] = "VNPlayer";
    }
    if (this.config.extraHeaders) {
      Object.assign(headers, this.config.extraHeaders);
    }
    return headers;
  }

  private getEndpoint(): string {
    const base = this.config.baseUrl.replace(/\/+$/, "");
    return `${base}/chat/completions`;
  }

  /**
   * Adds explicit OpenRouter `cache_control: { type: "ephemeral" }` breakpoints for
   * Anthropic Claude and Google Gemini models, caching both the static system prefix
   * and the append-only conversation history prior to the current turn's dynamic tail.
   */
  private applyPromptCaching(
    messages: readonly ChatMessagePayload[]
  ): Array<
    | ChatMessagePayload
    | {
        role: ChatMessagePayload["role"];
        content: Array<{
          type: "text";
          text: string;
          cache_control?: { type: "ephemeral" };
        }>;
      }
  > {
    const needsExplicitCacheControl =
      this.config.kind === "openrouter" &&
      /^(anthropic|google)\//i.test(this.config.model.trim());

    if (!needsExplicitCacheControl || messages.length === 0) {
      return [...messages];
    }

    // Breakpoint 1: last leading system message (static system prompt + character card + memory)
    let lastLeadingSystemIdx = -1;
    for (let i = 0; i < messages.length; i++) {
      if (messages[i]!.role === "system") {
        lastLeadingSystemIdx = i;
      } else {
        break;
      }
    }

    // Breakpoint 2: last history turn before the current user message
    let currentUserIdx = -1;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i]!.role === "user") {
        currentUserIdx = i;
        break;
      }
    }
    let lastHistoryIdx = -1;
    if (currentUserIdx > 0) {
      for (let i = currentUserIdx - 1; i > lastLeadingSystemIdx; i--) {
        if (messages[i]!.role === "assistant" || messages[i]!.role === "user") {
          lastHistoryIdx = i;
          break;
        }
      }
    }

    const breakpointIndices = new Set<number>();
    if (lastLeadingSystemIdx >= 0) breakpointIndices.add(lastLeadingSystemIdx);
    if (lastHistoryIdx >= 0) breakpointIndices.add(lastHistoryIdx);

    return messages.map((msg, idx) => {
      if (!breakpointIndices.has(idx)) return msg;
      return {
        role: msg.role,
        content: [
          {
            type: "text" as const,
            text: msg.content,
            cache_control: { type: "ephemeral" as const },
          },
        ],
      };
    });
  }

  async generateTurn(ctx: ProviderTurnContext): Promise<ProviderTurnOutput> {
    if (!this.config.baseUrl?.trim()) {
      throw new Error(
        "AI API Base URL is not configured. Open PRTS Terminal → AI & Prompt Config."
      );
    }
    if (this.config.kind === "openrouter" && !this.getApiKey()) {
      throw new Error(
        "OpenRouter API key is missing. Open PRTS Terminal → AI & Prompt Config to enter your API key."
      );
    }
    const { preset, messages } = ctx;
    const formattedMessages = this.applyPromptCaching(messages);
    const payload: Record<string, unknown> = {
      model: this.config.model,
      messages: formattedMessages,
      temperature: preset.sampler.temperature,
      top_p: preset.sampler.top_p,
      frequency_penalty: preset.sampler.frequency_penalty,
      presence_penalty: preset.sampler.presence_penalty,
      max_tokens: preset.sampler.max_tokens,
    };

    if (typeof preset.sampler.min_p === "number" && preset.sampler.min_p > 0) {
      payload.min_p = preset.sampler.min_p;
    }

    if (preset.controlMode === "tools") {
      const otherLocIds = (ctx.allLocations ?? [])
        .filter(
          (l) =>
            l.id !== ctx.location.id &&
            (!l.isPrivateRoom || l.ownerCharacterId === ctx.character.id)
        )
        .map((l) => l.id);
      const ownPrivateRoom = (ctx.allLocations ?? []).find(
        (l) =>
          l.isPrivateRoom &&
          l.ownerCharacterId === ctx.character.id &&
          l.id !== ctx.location.id
      );
      payload.tools = [
        buildDeliverVnTurnTool(
          preset.maxBeats || 3,
          otherLocIds,
          Boolean(ctx.isRemoteCall),
          ownPrivateRoom?.id,
          ctx.characterLocationId && ctx.characterLocationId !== ctx.location.id
            ? ctx.characterLocationId
            : null,
          ctx.listenerIds,
          preset.timingHints
        ),
      ];
      payload.tool_choice = {
        type: "function",
        function: { name: "deliver_vn_turn" },
      };
    }

    const res = await this.fetchImpl(this.getEndpoint(), {
      method: "POST",
      headers: this.buildHeaders(),
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(
        `LLM API error (${res.status}): ${errText.slice(0, 300) || res.statusText}`
      );
    }

    const json = (await res.json()) as {
      choices?: Array<{
        message?: {
          content?: string | null;
          tool_calls?: Array<{
            function?: { name?: string; arguments?: string };
          }>;
        };
      }>;
    };

    const message = json.choices?.[0]?.message;
    const toolCall = message?.tool_calls?.[0];
    if (toolCall?.function?.arguments) {
      try {
        const parsedArgs = JSON.parse(toolCall.function.arguments);
        return {
          rawText: message?.content ?? toolCall.function.arguments,
          toolArgs: parsedArgs,
        };
      } catch {
        // Fall through to rawText parsing
      }
    }

    return {
      rawText: message?.content ?? "",
    };
  }

  async summarize(
    messages: readonly ChatMessagePayload[],
    maxTokens = 300,
    temperature = 0.3
  ): Promise<string> {
    const res = await this.fetchImpl(this.getEndpoint(), {
      method: "POST",
      headers: this.buildHeaders(),
      body: JSON.stringify({
        model: this.config.model,
        messages,
        temperature,
        max_tokens: maxTokens,
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(
        `Summarize API error (${res.status}): ${errText.slice(0, 200) || res.statusText}`
      );
    }

    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string | null } }>;
    };
    return (json.choices?.[0]?.message?.content ?? "").trim();
  }

  async testConnection(): Promise<{ ok: boolean; message: string }> {
    if (!this.config.model.trim()) {
      return { ok: false, message: "Model ID is required." };
    }
    try {
      const res = await this.fetchImpl(this.getEndpoint(), {
        method: "POST",
        headers: this.buildHeaders(),
        body: JSON.stringify({
          model: this.config.model,
          messages: [{ role: "user", content: "Reply with OK." }],
          max_tokens: 8,
          temperature: 0,
        }),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        return {
          ok: false,
          message: `HTTP ${res.status}: ${errText.slice(0, 180) || res.statusText}`,
        };
      }
      return {
        ok: true,
        message: `Connected to ${this.config.kind} (${this.config.model}).`,
      };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : "Network error",
      };
    }
  }
}
