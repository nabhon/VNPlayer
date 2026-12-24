import { describe, expect, test } from "bun:test";
import {
  parseDelivery,
  playerDeliveryComboGroups,
  playerDeliveryCombos,
  playerDeliveryGroups,
  playerExpressions,
  playerMoods,
} from "@vnplayer/shared";

describe("Player Delivery expanded moods and expressions", () => {
  test("every mood and expression has a 4-tuple and appears exactly once in playerDeliveryGroups", () => {
    const moodKeys = Object.keys(playerMoods);
    const exprKeys = Object.keys(playerExpressions);

    for (const [id, tuple] of Object.entries(playerMoods)) {
      expect(tuple.length, `mood ${id} tuple length`).toBe(4);
      expect(tuple.every((s) => typeof s === "string" && s.trim().length > 0)).toBe(true);
    }
    for (const [id, tuple] of Object.entries(playerExpressions)) {
      expect(tuple.length, `expression ${id} tuple length`).toBe(4);
      expect(tuple.every((s) => typeof s === "string" && s.trim().length > 0)).toBe(true);
    }

    const groupedMoods = playerDeliveryGroups.mood.flatMap(([, , ids]) => [...ids]);
    const groupedExprs = playerDeliveryGroups.expression.flatMap(([, , ids]) => [...ids]);

    expect(groupedMoods.length).toBe(moodKeys.length);
    expect(new Set(groupedMoods)).toEqual(new Set(moodKeys));
    expect(groupedExprs.length).toBe(exprKeys.length);
    expect(new Set(groupedExprs)).toEqual(new Set(exprKeys));
  });

  test("parseDelivery accepts new everyday and intimate moods/expressions and strips expression on voiceOnly", () => {
    expect(parseDelivery({ mood: "whispering", expression: "wink" })).toEqual({
      mood: "whispering",
      expression: "wink",
    });
    expect(parseDelivery({ mood: "breathless", expression: "ahegao" })).toEqual({
      mood: "breathless",
      expression: "ahegao",
    });
    expect(parseDelivery({ mood: "commanding", expression: "dominant_smirk" }, true)).toEqual({
      mood: "commanding",
    });
    expect(parseDelivery({ mood: "invalid_mood" as never })).toBeNull();
  });

  test("every Quick Combo has a unique id and valid mood/expression pair", () => {
    expect(playerDeliveryCombos.length).toBeGreaterThanOrEqual(26);
    const ids = new Set<string>();
    for (const [, , list] of playerDeliveryComboGroups) {
      for (const combo of list) {
        expect(ids.has(combo.id), `duplicate combo id ${combo.id}`).toBe(false);
        ids.add(combo.id);
        expect(Object.hasOwn(playerMoods, combo.mood)).toBe(true);
        expect(Object.hasOwn(playerExpressions, combo.expression)).toBe(true);
        expect(parseDelivery({ mood: combo.mood, expression: combo.expression })).toEqual({
          mood: combo.mood,
          expression: combo.expression,
        });
      }
    }
  });
});
