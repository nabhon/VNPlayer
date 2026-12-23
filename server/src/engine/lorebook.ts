import type {
  ChatHistoryEntry,
  LorebookConfig,
  LorebookEntry,
  LorebookPosition,
  SelectiveLogic,
  TriggeredLoreEntry,
} from "@vnplayer/shared";

function toStringArray(val: unknown): string[] {
  if (Array.isArray(val)) {
    return val
      .map((v) => String(v ?? "").trim())
      .filter(Boolean);
  }
  if (typeof val === "string") {
    return val
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

function normalizePosition(pos: unknown): LorebookPosition {
  if (pos === 0 || pos === "before_char") return 0;
  if (pos === 4 || pos === "at_depth") return 4;
  return 1;
}

function normalizeSelectiveLogic(val: unknown): SelectiveLogic {
  if (val === 1 || val === 2 || val === 3) return val;
  return 0;
}

function sanitizeSlug(raw: string): string {
  return (
    raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "") || `lorebook_${Date.now()}`
  );
}

/**
 * Imports a SillyTavern World Info JSON ({ entries: { "0": {...} } })
 * OR a Character Card V2 character_book ({ entries: [...] }) into VNPlayer's LorebookConfig.
 */
export function importSillyTavernLorebook(
  raw: unknown,
  fallbackName = "Imported Lorebook"
): LorebookConfig {
  if (!raw || typeof raw !== "object") {
    throw new Error("Invalid lorebook JSON: expected an object");
  }
  const obj = raw as Record<string, unknown>;
  const name =
    typeof obj.name === "string" && obj.name.trim()
      ? obj.name.trim()
      : fallbackName;
  const id =
    typeof obj.id === "string" && obj.id.trim()
      ? sanitizeSlug(obj.id)
      : sanitizeSlug(name);

  let rawEntries: unknown[] = [];
  if (Array.isArray(obj.entries)) {
    rawEntries = obj.entries;
  } else if (obj.entries && typeof obj.entries === "object") {
    rawEntries = Object.values(obj.entries as Record<string, unknown>);
  } else {
    throw new Error('Invalid lorebook JSON: missing "entries" object or array');
  }

  const entries: LorebookEntry[] = rawEntries
    .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === "object"))
    .map((e, idx) => {
      const uid =
        typeof e.uid === "number"
          ? e.uid
          : typeof e.id === "number"
            ? e.id
            : idx;
      const key = toStringArray(e.key ?? e.keys);
      const keysecondary = toStringArray(e.keysecondary ?? e.secondary_keys);
      const comment =
        typeof e.comment === "string"
          ? e.comment
          : typeof e.name === "string"
            ? e.name
            : `Entry ${idx + 1}`;
      const content = typeof e.content === "string" ? e.content : "";
      const disable =
        typeof e.disable === "boolean"
          ? e.disable
          : typeof e.enabled === "boolean"
            ? !e.enabled
            : false;
      const order =
        typeof e.order === "number"
          ? e.order
          : typeof e.insertion_order === "number"
            ? e.insertion_order
            : 100;
      const probability =
        typeof e.probability === "number"
          ? Math.max(0, Math.min(100, e.probability))
          : 100;

      return {
        uid,
        key,
        keysecondary,
        comment,
        content,
        constant: Boolean(e.constant),
        selective:
          typeof e.selective === "boolean"
            ? e.selective
            : keysecondary.length > 0,
        selectiveLogic: normalizeSelectiveLogic(e.selectiveLogic),
        order,
        position: normalizePosition(e.position),
        ...(typeof e.depth === "number" ? { depth: e.depth } : {}),
        disable,
        probability,
        ...(typeof e.caseSensitive === "boolean"
          ? { caseSensitive: e.caseSensitive }
          : {}),
        ...(typeof e.matchWholeWords === "boolean"
          ? { matchWholeWords: e.matchWholeWords }
          : {}),
        ...(typeof e.scanDepth === "number" ? { scanDepth: e.scanDepth } : {}),
      };
    });

  return {
    id,
    name,
    description: typeof obj.description === "string" ? obj.description : "",
    enabled: typeof obj.enabled === "boolean" ? obj.enabled : true,
    scanDepth:
      typeof obj.scanDepth === "number"
        ? Math.max(1, Math.floor(obj.scanDepth))
        : typeof obj.scan_depth === "number"
          ? Math.max(1, Math.floor(obj.scan_depth))
          : 4,
    tokenBudget:
      typeof obj.tokenBudget === "number"
        ? Math.max(64, Math.floor(obj.tokenBudget))
        : typeof obj.token_budget === "number"
          ? Math.max(64, Math.floor(obj.token_budget))
          : 1024,
    recursiveScanning: Boolean(obj.recursiveScanning ?? obj.recursive_scanning),
    entries,
  };
}

/**
 * Exports a VNPlayer LorebookConfig in exact SillyTavern World Info JSON format
 * ({ name, description, entries: { "0": {...}, "1": {...} } }).
 */
export function exportSillyTavernLorebook(lorebook: LorebookConfig) {
  const entriesMap: Record<string, Record<string, unknown>> = {};
  lorebook.entries.forEach((entry, idx) => {
    const uid = typeof entry.uid === "number" ? entry.uid : idx;
    entriesMap[String(uid)] = {
      uid,
      key: entry.key,
      keysecondary: entry.keysecondary,
      comment: entry.comment,
      content: entry.content,
      constant: entry.constant,
      selective: entry.selective,
      selectiveLogic: entry.selectiveLogic,
      addMemo: true,
      order: entry.order,
      position: entry.position,
      depth: entry.depth ?? 4,
      disable: entry.disable,
      probability: entry.probability ?? 100,
      useProbability: true,
      caseSensitive: entry.caseSensitive ?? null,
      matchWholeWords: entry.matchWholeWords ?? null,
      scanDepth: entry.scanDepth ?? null,
    };
  });

  return {
    name: lorebook.name,
    description: lorebook.description ?? "",
    scanDepth: lorebook.scanDepth,
    tokenBudget: lorebook.tokenBudget,
    recursiveScanning: lorebook.recursiveScanning,
    entries: entriesMap,
  };
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchKeyword(
  haystack: string,
  keyword: string,
  caseSensitive = false,
  matchWholeWords = false
): boolean {
  const trimmed = keyword.trim();
  if (!trimmed) return false;

  // Support SillyTavern /regex/flags syntax
  const regexMatch = /^\/(.+)\/([a-z]*)$/.exec(trimmed);
  if (regexMatch) {
    try {
      const re = new RegExp(regexMatch[1]!, regexMatch[2] || (caseSensitive ? "" : "i"));
      return re.test(haystack);
    } catch {
      return false;
    }
  }

  if (matchWholeWords && /^[a-z0-9_\s-]+$/i.test(trimmed)) {
    const flags = caseSensitive ? "" : "i";
    const re = new RegExp(`(?<![a-z0-9_])${escapeRegex(trimmed)}(?![a-z0-9_])`, flags);
    return re.test(haystack);
  }

  if (caseSensitive) {
    return haystack.includes(trimmed);
  }
  return haystack.toLowerCase().includes(trimmed.toLowerCase());
}

function matchesEntry(entry: LorebookEntry, haystack: string): boolean {
  if (entry.disable || !entry.content.trim()) return false;
  if (entry.constant) return true;
  if (entry.key.length === 0) return false;

  const primaryHit = entry.key.some((k) =>
    matchKeyword(haystack, k, entry.caseSensitive, entry.matchWholeWords)
  );
  if (!primaryHit) return false;

  if (!entry.selective || entry.keysecondary.length === 0) {
    return true;
  }

  const secondaryHits = entry.keysecondary.map((k) =>
    matchKeyword(haystack, k, entry.caseSensitive, entry.matchWholeWords)
  );

  switch (entry.selectiveLogic) {
    case 0: // AND ANY
      return secondaryHits.some(Boolean);
    case 1: // NOT ALL
      return !secondaryHits.every(Boolean);
    case 2: // NOT ANY
      return !secondaryHits.some(Boolean);
    case 3: // AND ALL
      return secondaryHits.every(Boolean);
    default:
      return true;
  }
}

export interface EvaluateLorebooksInput {
  lorebooks: readonly LorebookConfig[];
  playerMessage: string;
  history: readonly ChatHistoryEntry[];
  locationName: string;
  locationDescription: string;
  characterNames: readonly string[];
  rng?: () => number;
}

/**
 * Evaluates all enabled lorebooks against the current turn context,
 * supporting constant entries, regex/keyword/selective triggers, recursive scanning,
 * priority ordering, and token budget caps.
 */
export function evaluateLorebooks(
  input: EvaluateLorebooksInput
): TriggeredLoreEntry[] {
  const {
    lorebooks,
    playerMessage,
    history,
    locationName,
    locationDescription,
    characterNames,
    rng = Math.random,
  } = input;

  const activeBooks = lorebooks.filter((b) => b.enabled && b.entries.length > 0);
  if (activeBooks.length === 0) return [];

  const allTriggered: TriggeredLoreEntry[] = [];

  for (const book of activeBooks) {
    const recentHistory = history
      .slice(-Math.max(1, book.scanDepth || 4))
      .map((h) => h.rawText)
      .join("\n");

    let haystack = [
      playerMessage,
      recentHistory,
      locationName,
      locationDescription,
      characterNames.join(" "),
    ]
      .filter(Boolean)
      .join("\n");

    const triggeredUids = new Set<number>();
    const bookTriggered: LorebookEntry[] = [];

    const maxPasses = book.recursiveScanning ? 2 : 1;
    for (let pass = 0; pass < maxPasses; pass++) {
      let addedInPass = false;
      const newlyTriggeredText: string[] = [];

      for (const entry of book.entries) {
        if (triggeredUids.has(entry.uid)) continue;
        if (!matchesEntry(entry, haystack)) continue;

        const prob = entry.probability ?? 100;
        if (prob < 100 && rng() * 100 > prob) continue;

        triggeredUids.add(entry.uid);
        bookTriggered.push(entry);
        newlyTriggeredText.push(entry.content);
        addedInPass = true;
      }

      if (!addedInPass) break;
      haystack = `${haystack}\n${newlyTriggeredText.join("\n")}`;
    }

    // Sort by ST order ascending (lower order inserted earlier; constant first on tie)
    bookTriggered.sort((a, b) => {
      if (a.order !== b.order) return a.order - b.order;
      if (a.constant !== b.constant) return a.constant ? -1 : 1;
      return a.uid - b.uid;
    });

    // Enforce book's token budget (~4 chars/token)
    let usedTokens = 0;
    const budget = Math.max(64, book.tokenBudget || 1024);
    for (const entry of bookTriggered) {
      const est = Math.ceil(entry.content.length / 4) + 4;
      if (usedTokens + est > budget && bookTriggered.length > 1) {
        continue;
      }
      usedTokens += est;
      allTriggered.push({
        lorebookId: book.id,
        lorebookName: book.name,
        entry,
      });
    }
  }

  return allTriggered;
}
