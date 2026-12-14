# Asset performance

## Check the running client

Start `bun run dev`, open DevTools, and leave **Disable cache** unchecked.
Record a cold load, return to the same location, and advance several dialogue
beats. In the Network panel, filter by `/assets/`. Unchanged versioned images
should come from memory or disk on repeat visits. After an editor upload or
world import, check that the replaced image has a new `v` query parameter.
Reload the page after replacing files outside the app.

Run this in the browser console to inspect timings in milliseconds.

```js
console.table(performance.getEntriesByType("measure")
  .filter(({ name }) => name.startsWith("vn:"))
  .map(({ name, duration }) => ({ name, ms: duration.toFixed(1) })))
```

| Measure | Interval |
| --- | --- |
| `vn:scene-api` | Scene request through JSON parsing |
| `vn:asset-versions` | Version lookup through publication to the client |
| `vn:image-decode-ready` | Start of an uncached image load through decoding |
| `vn:scene-assets-ready` | Scheduling through decoding all visible scene images |
| `vn:scene-assets-incomplete` | Same interval with missing or invalidated images |
| `vn:sprite-swap` | Renderer request through React committing the decoded layers |

These timings exclude the subsequent screen paint. Each measure resets after
100 samples. During Vite development, inspect cache counters and estimated
decoded bytes with `(await import("/src/services/assetManager.ts")).assets.snapshot()`.

## Limits and validation

The manager retains up to 128 MiB of estimated RGBA data with four concurrent
loads. Narrow screens or coarse pointers use 48 MiB and two loads. Browser
caches, GPU textures, and mounted images can consume additional memory.

Run `bun test client/tests/asset_manager.test.ts server/tests/asset_cache.test.ts`.
For a manual race check, throttle image requests, skip several beats, then
confirm the final expression stays visible after older requests complete.

A local Chromium comparison used Hana's starter sprites, 80 ms simulated
image latency, and 220 ms between advances. From advance to target image
decode, the first three new faces took 94, 89, and 107 ms before preloading
and 7, 6, and 2 ms with queued preloading. Both runs reused previously seen
faces in 1–3 ms. This single synthetic run excludes AI response time and
does not predict performance for a full world pack.

## Navigation and dialogue

Map travel and dialogue moves keep the current scene visible while destination images decode. The loading indicator appears after 250 ms. Preparation stops waiting after 1.5 seconds. Browsers with View Transitions use a crossfade unless reduced motion is enabled. Queued speculative loads are dropped on travel. Active downloads can finish. The decoded cache keeps at most four backgrounds on desktop and two on narrow or coarse-pointer devices.

Use the React Profiler to check that character reveals update only `DialogueText` until the beat finishes. Check click-to-reveal, keyboard advance, and resumed dialogue with Thai text.
