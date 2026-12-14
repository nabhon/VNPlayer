import { describe, expect, test } from "bun:test";
import type { LoadedCharacter } from "@vnplayer/shared";
import { parseTagTurn, parseToolTurn } from "../src/engine/parser.ts";
import { buildDeliverVnTurnTool } from "../src/providers/openai.ts";

const TEST_CHAR = {
  id: "texas",
  name: "Texas",
  availableBases: ["default", "alternate"],
  availableFaces: ["neutral", "happy", "surprise", "annoy", "blush"],
} as unknown as LoadedCharacter;

describe("VN Stage Kinetics (pos & fx)", () => {
  test("parseTagTurn parses pos and fx attributes and ignores removed/invalid values", () => {
    const raw = [
      '<beat face="surprise" pos="close" fx="shake">*She slams her hand on the desk.* "Watch it."</beat>',
      '<beat face="blush" pos="very_close" fx="lunge">*She leans right in.* "Are you listening?"</beat>',
      '<beat face="neutral" pos="far" fx="flash">*She steps away.* "Never mind."</beat>',
    ].join("\n");

    const parsed = parseTagTurn(raw, TEST_CHAR, "default", 3, "neutral");
    expect(parsed.beats.length).toBe(3);
    expect(parsed.beats[0]?.pos).toBe("close");
    expect(parsed.beats[0]?.fx).toBe("shake");
    expect(parsed.beats[1]?.pos).toBe("very_close");
    expect(parsed.beats[1]?.fx).toBe("lunge");
    // Removed "far" and "flash" should be ignored
    expect(parsed.beats[2]?.pos).toBeUndefined();
    expect(parsed.beats[2]?.fx).toBeUndefined();
  });

  test("parseToolTurn normalizes pos and fx identically to tag mode", () => {
    const parsed = parseToolTurn(
      {
        beats: [
          {
            face: "happy",
            pos: "close",
            fx: "hop",
            action: "*Bounces over.*",
            dialogue: "Hey Doctor!",
          },
          {
            face: "surprise",
            pos: "normal",
            fx: "shake_hard",
            action: "*Tackles you onto the sofa.*",
            dialogue: "Gotcha!",
          },
        ],
      },
      TEST_CHAR,
      "default",
      3,
      "neutral"
    );

    expect(parsed.beats[0]?.pos).toBe("close");
    expect(parsed.beats[0]?.fx).toBe("hop");
    expect(parsed.beats[1]?.pos).toBe("normal");
    expect(parsed.beats[1]?.fx).toBe("shake_hard");
  });

  test("remote calls strip pos and physical impact fx while keeping self-end sprite motions", () => {
    const raw = [
      '<beat face="surprise" pos="very_close" fx="shake_hard">*Impact*</beat>',
      '<beat face="annoy" pos="close" fx="lunge">*Lunges*</beat>',
      '<beat face="blush" pos="close" fx="tremble">*Shivers on her end of the phone.* "H-hey..."</beat>',
    ].join("\n");

    const parsed = parseTagTurn(
      raw,
      TEST_CHAR,
      "default",
      3,
      "neutral",
      undefined,
      "doctor_office",
      true
    );

    expect(parsed.beats[0]?.pos).toBeUndefined();
    expect(parsed.beats[0]?.fx).toBeUndefined();
    expect(parsed.beats[1]?.pos).toBeUndefined();
    expect(parsed.beats[1]?.fx).toBeUndefined();
    expect(parsed.beats[2]?.pos).toBeUndefined();
    expect(parsed.beats[2]?.fx).toBe("tremble");
  });

  test("buildDeliverVnTurnTool includes pos/fx enums face-to-face and restricts them during remote calls", () => {
    const faceToFace = buildDeliverVnTurnTool(3, ["canteen"], false);
    const f2fProps = faceToFace.function.parameters.properties.beats.items.properties as Record<
      string,
      { enum?: string[] }
    >;
    expect(f2fProps.pos?.enum).toEqual(["normal", "close", "very_close"]);
    expect(f2fProps.fx?.enum).toEqual([
      "emphasis", "hesitate", "lean_in", "startled",
      "shake",
      "shake_hard",
      "hop",
      "nod",
      "tremble",
      "lunge",
      "recoil",
    ]);

    const remote = buildDeliverVnTurnTool(3, ["canteen"], true);
    const remoteProps = remote.function.parameters.properties.beats.items.properties as Record<
      string,
      { enum?: string[] }
    >;
    expect(remoteProps.pos).toBeUndefined();
    expect(remoteProps.fx?.enum).toEqual(["hop", "nod", "tremble", "recoil"]);
  });
});
