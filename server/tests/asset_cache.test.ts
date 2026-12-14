import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app.ts";

test("only the current image revision is immutable and older requests revalidate", async () => {
  const root = await mkdtemp(join(tmpdir(), "vn-images-"));
  try {
    await mkdir(join(root, "locations", "test"), { recursive: true });
    const path = join(root, "locations", "test", "room 1.webp");
    await writeFile(path, "first");
    const app = createApp({ dataRoot: root, dbPath: ":memory:" });
    const url = "/assets/locations/test/room%201.webp";
    const versions = async () => {
      const response = await app.request("/api/assets/versions");
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      return (await response.json() as Record<string, string>)[url];
    };
    const version = await versions();
    expect(version).toBeTruthy();
    const plain = await app.request(url);
    expect(plain.headers.get("Cache-Control")).toBe("no-cache");
    const headers = { "If-None-Match": plain.headers.get("ETag")! };
    const cached = await app.request(url, { headers });
    expect(cached.status).toBe(304);
    expect(await cached.text()).toBe("");
    const frozen = await app.request(url + "?v=" + version);
    expect(frozen.headers.get("Cache-Control")).toContain("immutable");
    expect(await frozen.text()).toBe("first");
    await writeFile(path, "replacement");
    expect(await versions()).not.toBe(version);
    const changed = await app.request(url + "?v=" + version, { headers });
    expect(changed.status).toBe(200);
    expect(changed.headers.get("Cache-Control")).toBe("no-cache");
    expect(await changed.text()).toBe("replacement");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
