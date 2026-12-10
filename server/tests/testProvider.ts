import type { ChatMessagePayload } from "@vnplayer/shared";
import type {
  LLMProvider,
  ProviderTurnContext,
  ProviderTurnOutput,
} from "../src/providers/types.ts";

/**
 * Deterministic test-only LLMProvider stub for unit/integration tests.
 */
export class TestStubProvider implements LLMProvider {
  readonly kind = "test-stub";
  readonly model = "test-stub-v1";

  async generateTurn(ctx: ProviderTurnContext): Promise<ProviderTurnOutput> {
    const locName = ctx.location.name;
    const msgLower = ctx.playerMessage.toLowerCase();

    // Support move-suggestion test cases when player asks to go somewhere
    const otherLoc = ctx.allLocations?.find((l) => l.id !== ctx.location.id);
    if (
      otherLoc &&
      (msgLower.includes("go to") ||
        msgLower.includes("move to") ||
        msgLower.includes("head to") ||
        msgLower.includes("cafe") ||
        msgLower.includes("rooftop"))
    ) {
      const target =
        ctx.allLocations?.find(
          (l) =>
            l.id !== ctx.location.id &&
            (msgLower.includes(l.id.toLowerCase()) ||
              msgLower.includes(l.name.toLowerCase()))
        ) ?? otherLoc;
      const rawText = [
        `<beat face="happy">*${ctx.character.name} nods toward the exit.* "Sure, let's head over to ${target.name}."</beat>`,
        `<move location="${target.id}" reason="Heading to ${target.name} together." />`,
        `<state mood="happy" trust_delta="1" note="Suggested moving to ${target.name}." />`,
      ].join("\n");
      return { rawText };
    }

    const rawText = [
      `<beat face="neutral">*${ctx.character.name} looks over at ${locName}.* "Understood, Doctor."</beat>`,
      `<beat face="happy">*${ctx.character.name} adjusts their gear with a slight nod.* "Everything is in order here."</beat>`,
      `<beat face="happy">"Let me know what you need next."</beat>`,
      `<state mood="happy" trust_delta="1" note="Spoke with Doctor at ${locName}." />`,
    ].join("\n");
    return { rawText };
  }

  async summarize(
    messages: readonly ChatMessagePayload[],
    _maxTokens?: number
  ): Promise<string> {
    const userMsg = messages.find((m) => m.role === "user")?.content ?? "";
    const excerptLines = userMsg
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.startsWith("[Day "));
    if (excerptLines.length > 0) {
      return `- ${excerptLines.slice(0, 4).join(" | ")}`;
    }
    return "- Summary of recent Rhodes Island conversation.";
  }

  async testConnection(): Promise<{ ok: boolean; message: string }> {
    return { ok: true, message: "Test stub connected." };
  }
}
