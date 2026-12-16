import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import type { FurnitureCatalogItem, Location3DProp } from "@vnplayer/shared";
import { furnitureLoader } from "../../renderer3d/furniture.ts";

const FOLDER_STORAGE_KEY = "vn.furnitureFolderPath";

export interface FurnitureCatalogModalProps {
  open: boolean;
  locationId: string;
  existingPropIds: string[];
  onClose: () => void;
  onAddProp: (prop: Location3DProp) => void;
}

function FurniturePreview3D({
  item,
  textureOverrideUrl,
}: {
  item: FurnitureCatalogItem | null;
  textureOverrideUrl?: string;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !item) {
      setStatus("idle");
      return;
    }

    let cancelled = false;
    setStatus("loading");
    const disposables: Array<THREE.BufferGeometry | THREE.Material | THREE.Texture> = [];

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      36,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.05,
      100
    );

    const ambient = new THREE.AmbientLight(0xffffff, 1.35);
    const dir = new THREE.DirectionalLight(0xfff5e6, 1.4);
    dir.position.set(4, 7, 5);
    const rim = new THREE.DirectionalLight(0x38bdf8, 0.55);
    rim.position.set(-4, 3, -4);
    scene.add(ambient, dir, rim);

    const loadProp = furnitureLoader(
      (p) => p,
      (res) => {
        if (cancelled) res.dispose();
        else disposables.push(res);
      }
    );

    let pivot: THREE.Group | null = null;
    const previewProp: Location3DProp = {
      id: "preview",
      objUrl: item.objUrl,
      textureUrl: textureOverrideUrl || item.textureUrl,
      matrix: item.matrix,
      cutout: item.cutout,
      parts: item.parts?.map((p) => ({
        objUrl: p.objUrl,
        textureUrl: p.textureUrl,
        matrix: p.matrix,
        cutout: p.cutout,
      })),
      x: 0,
      z: 0,
      scale: item.defaultScale > 0 ? item.defaultScale : 0.34,
      rotY: 0,
    };

    loadProp(previewProp)
      .then((group) => {
        if (cancelled) return;
        pivot = group;
        scene.add(group);
        const box = new THREE.Box3().setFromObject(group);
        const size = box.getSize(new THREE.Vector3());
        const center = box.getCenter(new THREE.Vector3());
        const radius = Math.max(size.x, size.y, size.z, 0.4) * 0.72;
        const dist = radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.15;
        camera.position.set(center.x + dist * 0.72, center.y + dist * 0.52, center.z + dist * 0.72);
        camera.lookAt(center);
        setStatus("ready");
      })
      .catch(() => {
        if (!cancelled) setStatus("error");
      });

    let rafId = 0;
    const animate = () => {
      if (cancelled) return;
      rafId = requestAnimationFrame(animate);
      if (pivot) pivot.rotation.y += 0.008;
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      for (const d of disposables) d.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [item, textureOverrideUrl]);

  return (
    <div className="relative h-52 w-full overflow-hidden rounded-lg border border-slate-800 bg-slate-950/90">
      <div ref={containerRef} className="h-full w-full" />
      {!item && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-slate-500">
          Select an item to preview in 3D
        </div>
      )}
      {status === "loading" && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-slate-950/60 text-xs text-cyan-300">
          Loading 3D preview…
        </div>
      )}
      {status === "error" && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-slate-950/70 text-xs text-rose-400">
          Failed to render preview
        </div>
      )}
    </div>
  );
}

export function FurnitureCatalogModal({
  open,
  locationId,
  existingPropIds,
  onClose,
  onAddProp,
}: FurnitureCatalogModalProps) {
  const [builtinItems, setBuiltinItems] = useState<FurnitureCatalogItem[]>([]);
  const [builtinLoading, setBuiltinLoading] = useState(false);

  const [folderPath, setFolderPath] = useState<string>(
    () => localStorage.getItem(FOLDER_STORAGE_KEY) ?? ""
  );
  const [folderItems, setFolderItems] = useState<FurnitureCatalogItem[]>([]);
  const [folderScanning, setFolderScanning] = useState(false);
  const [folderStatus, setFolderStatus] = useState<string | null>(null);
  const [pickingFolder, setPickingFolder] = useState(false);

  const [sourceFilter, setSourceFilter] = useState<"all" | "builtin" | "folder">("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [selectedItem, setSelectedItem] = useState<FurnitureCatalogItem | null>(null);
  const [textureOverride, setTextureOverride] = useState<{ url: string; relPath?: string } | null>(
    null
  );
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const scanFolder = async (targetPath: string) => {
    const trimmed = targetPath.trim();
    if (!trimmed) {
      setFolderItems([]);
      setFolderStatus(null);
      return;
    }
    setFolderScanning(true);
    setFolderStatus(null);
    setError(null);
    try {
      const res = await fetch("/api/furniture/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folderPath: trimmed }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFolderStatus(data.error || "Failed to scan folder");
        setFolderItems([]);
        return;
      }
      if (!data.exists) {
        setFolderItems([]);
        setFolderStatus("Folder not found on this PC — click Browse to locate a furniture folder.");
        return;
      }
      const items = (data.items ?? []) as FurnitureCatalogItem[];
      setFolderItems(items);
      localStorage.setItem(FOLDER_STORAGE_KEY, data.folderPath || trimmed);
      setFolderPath(data.folderPath || trimmed);
      setFolderStatus(
        items.length > 0
          ? `Found ${items.length} furniture item${items.length === 1 ? "" : "s"} in folder.`
          : "Folder exists, but no .obj + texture pairs were found inside."
      );
    } catch (err) {
      setFolderStatus(err instanceof Error ? err.message : "Failed to scan folder");
      setFolderItems([]);
    } finally {
      setFolderScanning(false);
    }
  };

  // Always load built-in library when opened, and auto-scan remembered folder if set
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setBuiltinLoading(true);
    fetch("/api/furniture/library")
      .then((r) => r.json())
      .then((data) => {
        if (!cancelled) setBuiltinItems((data.items ?? []) as FurnitureCatalogItem[]);
      })
      .catch(() => {
        if (!cancelled) setError("Failed to load built-in furniture library");
      })
      .finally(() => {
        if (!cancelled) setBuiltinLoading(false);
      });

    const savedFolder = localStorage.getItem(FOLDER_STORAGE_KEY);
    if (savedFolder && folderItems.length === 0) {
      void scanFolder(savedFolder);
    }

    return () => {
      cancelled = true;
    };
  }, [open]);

  const handleBrowseFolder = async () => {
    setPickingFolder(true);
    setError(null);
    try {
      const res = await fetch("/api/furniture/pick-folder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ initialPath: folderPath }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not open folder picker");
        return;
      }
      if (data.path) {
        setFolderPath(data.path);
        await scanFolder(data.path);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to open folder picker");
    } finally {
      setPickingFolder(false);
    }
  };

  const allItems = useMemo(() => {
    if (sourceFilter === "builtin") return builtinItems;
    if (sourceFilter === "folder") return folderItems;
    return [...folderItems, ...builtinItems];
  }, [sourceFilter, builtinItems, folderItems]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const item of allItems) set.add(item.category);
    return ["all", ...Array.from(set).sort()];
  }, [allItems]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allItems.filter((item) => {
      if (categoryFilter !== "all" && item.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        (item.theme?.toLowerCase().includes(q) ?? false) ||
        item.sourceLabel.toLowerCase().includes(q)
      );
    });
  }, [allItems, categoryFilter, search]);

  const handleImport = async () => {
    if (!selectedItem) return;
    setImporting(true);
    setError(null);
    try {
      const res = await fetch(`/api/locations/${encodeURIComponent(locationId)}/props/import`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          item: selectedItem,
          textureOverrideUrl: textureOverride?.url,
          textureOverrideRelPath: textureOverride?.relPath,
          existingIds: existingPropIds,
          x: 0,
          z: 0,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.prop) {
        setError(data.error || "Failed to import furniture");
        return;
      }
      onAddProp(data.prop as Location3DProp);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to import furniture");
    } finally {
      setImporting(false);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="flex h-[85vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3">
          <div>
            <h2 className="text-sm font-semibold text-white">Add Furniture to Room</h2>
            <p className="text-xs text-slate-400">
              Built-in location furniture is always loaded. Browse a local folder to load external furniture assets.
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-700 cursor-pointer"
          >
            Close
          </button>
        </div>

        {/* External Folder Picker Bar */}
        <div className="border-b border-slate-800 bg-slate-950/60 px-5 py-3 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-slate-300">External Furniture Folder:</span>
            <input
              type="text"
              value={folderPath}
              onChange={(e) => setFolderPath(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void scanFolder(folderPath);
              }}
              placeholder="e.g. D:\Develop\akresource\building_scrape"
              className="min-w-[260px] flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-white placeholder:text-slate-500"
            />
            <button
              disabled={pickingFolder}
              onClick={handleBrowseFolder}
              className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50 cursor-pointer"
            >
              {pickingFolder ? "Opening…" : "Browse Folder…"}
            </button>
            <button
              disabled={folderScanning || !folderPath.trim()}
              onClick={() => void scanFolder(folderPath)}
              className="rounded-lg bg-cyan-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50 cursor-pointer"
            >
              {folderScanning ? "Scanning…" : "Scan"}
            </button>
          </div>
          {folderStatus && (
            <div className="text-[11px] text-amber-300/90">{folderStatus}</div>
          )}
          {error && <div className="text-[11px] text-rose-400">{error}</div>}
        </div>

        {/* Main Body */}
        <div className="flex min-h-0 flex-1">
          {/* Left: Filter + Grid */}
          <div className="flex min-w-0 flex-1 flex-col border-r border-slate-800">
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 px-4 py-2.5">
              <div className="flex rounded-lg bg-slate-950 p-0.5 text-xs">
                {(
                  [
                    ["all", `All (${builtinItems.length + folderItems.length})`],
                    ["builtin", `Built-in (${builtinItems.length})`],
                    ["folder", `Folder (${folderItems.length})`],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    onClick={() => setSourceFilter(key)}
                    className={`rounded-md px-2.5 py-1 transition cursor-pointer ${
                      sourceFilter === key
                        ? "bg-indigo-600 text-white font-medium"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-200"
              >
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat === "all" ? "All Categories" : cat}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, theme, location…"
                className="min-w-[160px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1 text-xs text-white placeholder:text-slate-500"
              />
            </div>

            <div className="flex-1 overflow-y-auto p-3">
              {builtinLoading && builtinItems.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-400">
                  Loading built-in furniture library…
                </div>
              ) : filteredItems.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-500">
                  No matching furniture found.
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {filteredItems.map((item) => {
                    const isSelected = selectedItem?.key === item.key;
                    return (
                      <button
                        key={item.key}
                        onClick={() => {
                          setSelectedItem(item);
                          setTextureOverride(null);
                        }}
                        className={`flex flex-col items-start rounded-lg border p-2.5 text-left transition cursor-pointer ${
                          isSelected
                            ? "border-cyan-400 bg-cyan-950/40"
                            : "border-slate-800 bg-slate-950/60 hover:border-slate-600"
                        }`}
                      >
                        <div className="line-clamp-1 w-full text-xs font-medium text-white">
                          {item.name}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1 text-[10px]">
                          <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-300">
                            {item.category}
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 ${
                              item.source === "folder"
                                ? "bg-amber-900/50 text-amber-300"
                                : "bg-indigo-900/50 text-indigo-300"
                            }`}
                          >
                            {item.sourceLabel}
                          </span>
                          {item.parts && item.parts.length > 0 && (
                            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-cyan-300">
                              +{item.parts.length} parts
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Right: 3D Preview & Add */}
          <div className="flex w-80 shrink-0 flex-col justify-between bg-slate-950/40 p-4">
            <div className="space-y-3">
              <FurniturePreview3D
                item={selectedItem}
                textureOverrideUrl={textureOverride?.url}
              />

              {selectedItem && (
                <div className="space-y-2 text-xs">
                  <div>
                    <div className="font-semibold text-white">{selectedItem.name}</div>
                    <div className="text-[11px] text-slate-400">
                      Category: {selectedItem.category} • Source: {selectedItem.sourceLabel}
                    </div>
                  </div>

                  {selectedItem.availableTextures && selectedItem.availableTextures.length > 1 && (
                    <div>
                      <label className="mb-1 block text-[11px] text-slate-400">
                        Texture Override
                      </label>
                      <select
                        value={textureOverride?.url ?? selectedItem.textureUrl}
                        onChange={(e) => {
                          const found = selectedItem.availableTextures?.find(
                            (t) => t.url === e.target.value
                          );
                          setTextureOverride(
                            found ? { url: found.url, relPath: found.relPath } : null
                          );
                        }}
                        className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-white"
                      >
                        {selectedItem.availableTextures.map((tex) => (
                          <option key={tex.url} value={tex.url}>
                            {tex.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-2 font-mono text-[10px] text-slate-400 break-all">
                    <div>OBJ: {selectedItem.objRelPath || selectedItem.objUrl.split("/").pop()}</div>
                    <div>
                      TEX:{" "}
                      {textureOverride?.relPath ||
                        selectedItem.textureRelPath ||
                        selectedItem.textureUrl.split("/").pop()}
                    </div>
                  </div>
                </div>
              )}
            </div>

            <button
              disabled={!selectedItem || importing}
              onClick={handleImport}
              className="w-full rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-40 cursor-pointer"
            >
              {importing ? "Importing Assets…" : "+ Add to Room"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
