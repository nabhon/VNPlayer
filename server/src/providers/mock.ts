import type { ChatMessagePayload } from "@vnplayer/shared";
import type { LLMProvider, ProviderTurnContext, ProviderTurnOutput } from "./types.ts";

/**
 * Deterministic local Mock AI provider for offline / $0 testing of
 * 3-beat VN pacing, *action* narration, face switching, outfit switching,
 * mood updates, and timeline summarization.
 */
export class MockLLMProvider implements LLMProvider {
  readonly kind = "mock";
  readonly model = "mock-vn-local";

  async generateTurn(ctx: ProviderTurnContext): Promise<ProviderTurnOutput> {
    const msg = ctx.playerMessage.trim();
    const lower = msg.toLowerCase();
    const locName = ctx.location.name;
    const timeStr = `${ctx.clock.formattedTime} (${ctx.clock.period})`;

    if (msg.startsWith("[SCENE_OPENING]")) {
      return {
        rawText: [
          `<beat face="surprise">*${ctx.character.name} glances up as you walk over in ${locName}.* "Oh, hey! Fancy seeing you here at ${timeStr}."</beat>`,
          `<beat face="happy">*She gives you a warm smile and gestures for you to come closer.* "It's been a little while — how has your ${ctx.clock.period} been going?"</beat>`,
          `<state mood="happy" affection_delta="0" note="Greeted the player at ${locName}." />`,
        ].join("\n"),
      };
    }

    if (msg.startsWith("[NPC_EXCHANGE]")) {
      return {
        rawText: [
          `<beat face="surprise">*${ctx.character.name} tilts her head, listening intently before jumping into the conversation.* "Hold on, wait a second — are you sure about that?"</beat>`,
          `<beat face="happy">*She laughs lightly and glances between everyone in ${locName}.* "I actually see it a bit differently, though I guess we can let the player decide who's right!"</beat>`,
          `<state mood="amused" affection_delta="1" note="Bantered during group chat at ${locName}." />`,
        ].join("\n"),
      };
    }

    // Test keyword: move / go somewhere
    const otherLocs = (ctx.allLocations ?? []).filter(
      (l) => l.id !== ctx.location.id
    );
    const mentionedLoc = otherLocs.find(
      (l) =>
        lower.includes(l.id.toLowerCase()) ||
        lower.includes(l.name.toLowerCase())
    );
    if (
      mentionedLoc ||
      (otherLocs.length > 0 &&
        (lower.includes("move") || lower.includes("go to") || lower.includes("head to")))
    ) {
      const target = mentionedLoc ?? otherLocs[0]!;
      return {
        rawText: [
          `<beat face="happy">*${ctx.character.name}'s eyes light up at the idea.* "Ooh, going to ${target.name} sounds great right now!"</beat>`,
          `<beat face="blush">*She gathers her things and looks at you expectantly.* "Shall we head over to ${target.name} together?"</beat>`,
          `<move location="${target.id}" reason="Wants to hang out at ${target.name} with you." />`,
          `<state mood="happy" affection_delta="1" note="Suggested going to ${target.name}." />`,
        ].join("\n"),
      };
    }

    if (lower.includes("outfit") || lower.includes("change")) {
      const nextBase =
        ctx.characterState.currentBase === "alternate" ? "default" : "alternate";
      return {
        rawText: [
          `<beat face="surprise">*${ctx.character.name} blinks and glances down at her clothes.* "Oh, you want me to change outfits?"</beat>`,
          `<beat face="happy" base="${nextBase}">*She steps aside for a moment and comes back in a different look.* "There! How does this one look for ${locName}?"</beat>`,
          `<state mood="happy" affection_delta="2" note="Changed outfit during conversation." />`,
        ].join("\n"),
      };
    }

    if (lower.includes("mad") || lower.includes("annoy") || lower.includes("rude")) {
      return {
        rawText: [
          `<beat face="surprise">*${ctx.character.name} pauses mid-sentence, caught off guard.* "Wait... did you really just say that?"</beat>`,
          `<beat face="mad">*She crosses her arms and narrows her eyes.* "That's not very nice, especially right here in ${locName}."</beat>`,
          `<beat face="annoy">*She lets out a small sigh and looks away.* "Hmph... you owe me an apology later."</beat>`,
          `<state mood="annoyed" affection_delta="-2" note="Got teased by the player." />`,
        ].join("\n"),
      };
    }

    const preview = msg.length > 60 ? `${msg.slice(0, 57)}...` : msg;
    return {
      rawText: [
        `<beat face="surprise">*${ctx.character.name} looks up as you speak in ${locName}.* "Oh! I didn't expect to hear '${preview}' at ${timeStr}."</beat>`,
        `<beat face="blush">*She fidgets slightly, a faint smile tugging at her lips.* "Honestly, it's nice having you stop by and talk with me."</beat>`,
        `<beat face="happy">*Her expression brightens as she leans forward.* "So, what should we do next today?"</beat>`,
        `<state mood="happy" affection_delta="1" note="Had a warm chat at ${locName}." />`,
      ].join("\n"),
    };
  }

  async summarize(messages: readonly ChatMessagePayload[]): Promise<string> {
    const userContent = messages.find((m) => m.role === "user")?.content ?? "";
    const lines = userContent
      .split("\n")
      .filter((l) => l.startsWith("[Day "))
      .slice(-4);
    if (lines.length === 0) {
      return "- Earlier conversation summarized (Mock AI).";
    }
    return lines
      .map((l) => `- ${l.length > 110 ? `${l.slice(0, 107)}...` : l}`)
      .join("\n");
  }

  async testConnection(): Promise<{ ok: boolean; message: string }> {
    return {
      ok: true,
      message: "Mock AI provider is active (offline, $0 cost).",
    };
  }
}
