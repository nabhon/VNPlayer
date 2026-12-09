import { Hono } from "hono";
import type { ChatTurnResult } from "@vnplayer/shared";
import { loadAllGameData } from "../loaders/dataLoader.ts";
import { parseTagTurn, parseToolTurn } from "../engine/parser.ts";
import type { WorldStateManager } from "../engine/worldState.ts";
import type { LLMProvider } from "../providers/types.ts";

export function createChatRoutes(
  dataRoot: string,
  worldState: WorldStateManager,
  provider: LLMProvider
) {
  const chat = new Hono();

  chat.get("/history/:characterId", async (c) => {
    const characterId = c.req.param("characterId");
    const data = await loadAllGameData(dataRoot);
    const character = data.characters.find((ch) => ch.id === characterId);
    if (!character) {
      return c.json({ error: `Unknown character "${characterId}"` }, 404);
    }

    const characterState = worldState.getCharacterState(character);
    const history = worldState.getChatHistory(character.id);
    const effectiveBase = worldState.getEffectiveBase(character);

    return c.json({
      character,
      characterState: {
        ...characterState,
        currentBase: effectiveBase,
      },
      history,
    });
  });

  chat.post("/turn", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      characterId?: string;
      message?: string;
    } | null;

    if (!body?.characterId || typeof body.characterId !== "string") {
      return c.json({ error: "Missing characterId" }, 400);
    }
    if (!body?.message || typeof body.message !== "string" || !body.message.trim()) {
      return c.json({ error: "Message cannot be empty" }, 400);
    }

    const data = await loadAllGameData(dataRoot);
    const character = data.characters.find((ch) => ch.id === body.characterId);
    if (!character) {
      return c.json({ error: `Unknown character "${body.characterId}"` }, 404);
    }

    const scene = worldState.getScene(data.characters, data.locations);
    const characterState = worldState.getCharacterState(character);
    const effectiveBase = worldState.getEffectiveBase(character);
    const history = worldState.getChatHistory(character.id);

    const providerOutput = await provider.generateTurn({
      character,
      characterState: { ...characterState, currentBase: effectiveBase },
      location: scene.location,
      clock: scene.clock,
      playerMessage: body.message.trim(),
      history,
    });

    const parsed = providerOutput.toolArgs
      ? parseToolTurn(
          providerOutput.toolArgs,
          character,
          effectiveBase,
          3,
          characterState.currentFace
        )
      : parseTagTurn(
          providerOutput.rawText,
          character,
          effectiveBase,
          3,
          characterState.currentFace
        );

    const { characterState: updatedState, clock } = worldState.recordChatTurn(
      character,
      scene.location.id,
      body.message.trim(),
      providerOutput.rawText,
      parsed,
      5
    );

    const result: ChatTurnResult = {
      characterId: character.id,
      beats: parsed.beats,
      ...(parsed.moodUpdate ? { moodUpdate: parsed.moodUpdate } : {}),
      characterState: {
        ...updatedState,
        currentBase: worldState.getEffectiveBase(character),
      },
      clock,
      rawOutput: providerOutput.rawText,
    };

    return c.json(result);
  });

  return chat;
}
