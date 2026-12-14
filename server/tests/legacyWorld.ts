import { afterAll } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { seedWorld } from "./seedWorld.ts";

// A 24x24 WebP with two colored squares. No player-installed art is required.
const sprite = Buffer.from(
  "UklGRqgAAABXRUJQVlA4IJwAAAAwBQCdASoYABgAPm0cmUmkISMhlACADYlsAJ0zNDA3qv4AOYBNIAPxEmSeBwU4PqZAAAD+nKl1gJniYyLn/yR/TLyCRLf/elMu5+QRrwTr/8HJlm178xj4//Jvpt1UlnS1XXXEtfi6W84pXGnc+34+P/wb+HL93bHs8dhM+Df5uoW7C7K0fb38HJihM8fQzJgwSkgCV+Luco7wcAA=",
  "base64"
);

export async function legacyWorld() {
  const root = await mkdtemp(join(tmpdir(), "vn-starter-"));
  afterAll(() => rm(root, { recursive: true, force: true }));
  await seedWorld(root);
  const dir = join(root, "characters/hana");
  const path = join(dir, "character.json");
  const hana = await Bun.file(path).json();
  hana.routine = [{ days: ["Mon", "Tue", "Wed", "Thu", "Fri"], from: "08:00", to: "16:00", locationId: "classroom" }];
  await writeFile(path, JSON.stringify(hana));
  for (const key of ["base/default", "base/alternate", "face/neutral", "face/surprise", "face/blush", "face/happy"]) {
    await writeFile(join(dir, "sprites", key + ".webp"), sprite);
  }
  const room = join(root, "locations/classroom");
  await mkdir(room);
  await writeFile(join(room, "location.json"), JSON.stringify({
    id: "classroom", name: "Classroom", description: "Classroom", background: "room.webp",
    slots: [{ id: "center", xPercent: 50, yPercent: 64, scale: 1, zIndex: 1 }],
  }));
  await writeFile(join(room, "room.webp"), sprite);
  const presetPath = join(root, "presets/default_vn.json");
  const preset = await Bun.file(presetPath).json();
  preset.blocks.push({ id: "context", name: "Context", role: "system", enabled: true,
    content: "{{userPersona}} Nearby NPCs: {{nearbyNpcs}}. Destinations: {{availableLocations}}" });
  await writeFile(presetPath, JSON.stringify(preset));
  return root;
}
