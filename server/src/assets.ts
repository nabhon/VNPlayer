import { stat } from "node:fs/promises";
import { join, sep } from "node:path";

export async function imageVersion(path: string) {
  if (!/\.(webp|png|jpe?g)$/i.test(path)) return null;
  try {
    const info = await stat(path, { bigint: true });
    return info.isFile()
      ? [info.mtimeNs, info.ctimeNs, info.size].map((n) => n.toString(36)).join("-")
      : null;
  } catch {
    return null;
  }
}

// Read metadata only on startup and content refresh, never on each chat turn.
export async function imageVersions(root: string) {
  const versions: Record<string, string> = {};
  const files = new Bun.Glob("{characters,locations,defaults}/**/*");
  const batch: Promise<void>[] = [];
  for await (const path of files.scan({ cwd: root, onlyFiles: true })) {
    batch.push(imageVersion(join(root, path)).then((version) => {
      if (version) versions["/assets/" + path.split(sep).map(encodeURIComponent).join("/")] = version;
    }));
    if (batch.length === 32) await Promise.all(batch.splice(0));
  }
  await Promise.all(batch);
  return versions;
}
