import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

export async function seedWorld(dir: string) {
  const charDir = join(dir, "characters", "hana");
  await mkdir(join(charDir, "sprites", "base"), { recursive: true });
  await mkdir(join(charDir, "sprites", "face"), { recursive: true });
  await writeFile(
    join(charDir, "character.json"),
    JSON.stringify({
      id: "hana",
      name: "Hana Sato",
      shortDescription: "Cheerful classmate",
      attributes: {
        gender: "Female",
        species: "Human",
        age: "19",
        height: "162 cm",
        weight: "50 kg",
        eyeColor: "Amber",
        hairColor: "Brown",
        hairStyle: "Wavy",
        likes: ["Coffee"],
        dislikes: [],
        personality: "Friendly",
        speechStyle: "Casual",
        backstory: "Cafe helper",
      },
      defaultMood: { mood: "neutral", energy: 80, trust: 10, note: "" },
      routine: [],
    }),
    "utf-8"
  );
  await writeFile(
    join(charDir, "sprites", "base", "default.webp"),
    new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3])
  );
  await writeFile(
    join(charDir, "sprites", "face", "happy.webp"),
    new Uint8Array([0x52, 0x49, 0x46, 0x46, 4, 5, 6])
  );

  const locDir = join(dir, "locations", "cafe");
  await mkdir(locDir, { recursive: true });
  await writeFile(
    join(locDir, "location.json"),
    JSON.stringify({
      id: "cafe",
      name: "Corner Cafe",
      description: "Warm coffee shop",
      background: "cafe.webp",
      slots: [{ id: "slot_1", xPercent: 50, yPercent: 70, scale: 0.8, zIndex: 2 }],
    }),
    "utf-8"
  );
  await writeFile(
    join(locDir, "cafe.webp"),
    new Uint8Array([0x52, 0x49, 0x46, 0x46, 7, 8, 9])
  );

  await mkdir(join(dir, "presets"), { recursive: true });
  await writeFile(
    join(dir, "presets", "default_vn.json"),
    JSON.stringify({
      id: "default_vn",
      name: "Default VN",
      controlMode: "tags",
      maxBeats: 3,
      sampler: {
        temperature: 0.85,
        top_p: 0.95,
        min_p: 0.05,
        frequency_penalty: 0,
        presence_penalty: 0,
        max_tokens: 512,
      },
      blocks: [
        { id: "sys", name: "Sys", role: "system", enabled: true, content: "Roleplay as {{char}}" },
      ],
    }),
    "utf-8"
  );
}
