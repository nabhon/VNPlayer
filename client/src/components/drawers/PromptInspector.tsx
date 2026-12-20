import type { TurnDebugInfo } from "@vnplayer/shared";

export interface PromptInspectorProps {
  open: boolean;
  debug: TurnDebugInfo | null;
  onClose: () => void;
}

export function PromptInspector({ open, debug, onClose }: PromptInspectorProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-6 backdrop-blur-sm">
      <div className="flex max-h-[85vh] w-full max-w-4xl flex-col rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-3">
            <h2 className="text-sm font-semibold text-white">Prompt Inspector</h2>
            {debug && (
              <span className="rounded bg-indigo-500/20 px-2 py-0.5 font-mono text-[11px] text-indigo-200">
                {debug.providerKind} · {debug.model} · ~{debug.estimatedTokens} tokens
                {debug.trimmedHistoryCount > 0
                  ? ` · ${debug.trimmedHistoryCount} old msg(s) trimmed`
                  : ""}
              </span>
            )}
          </div>
          <button
            onClick={onClose}
            className="rounded-lg bg-slate-800 px-3 py-1 text-xs text-slate-300 hover:bg-slate-700 cursor-pointer"
          >
            Close
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
          {!debug ? (
            <p className="text-slate-400 text-center py-10">
              Send a message first to inspect the assembled prompt and raw AI response.
            </p>
          ) : (
            <>
              <div>
                <h3 className="font-semibold uppercase tracking-wider text-slate-400 mb-2">
                  Sent Messages ({debug.messages.length})
                </h3>
                <div className="space-y-2">
                  {debug.messages.map((m, idx) => (
                    <div
                      key={idx}
                      className="rounded-xl border border-slate-800 bg-slate-950/75 p-3"
                    >
                      <div className="mb-1 font-mono text-[11px] font-semibold uppercase text-indigo-300">
                        #{idx + 1} · {m.role}
                      </div>
                      <pre className="whitespace-pre-wrap font-mono text-slate-200 leading-relaxed">
                        {m.content}
                      </pre>
                    </div>
                  ))}
                </div>
              </div>

              {debug.innerThought && (
                <div>
                  <h3 className="font-semibold uppercase tracking-wider text-amber-300/90 mb-2">
                    Character Inner Thought (&lt;mind&gt;)
                  </h3>
                  <pre className="rounded-xl border border-amber-500/30 bg-slate-950/90 p-3 whitespace-pre-wrap font-mono text-amber-100 leading-relaxed">
                    {debug.innerThought}
                  </pre>
                </div>
              )}

              <div>
                <h3 className="font-semibold uppercase tracking-wider text-slate-400 mb-2">
                  Raw AI Output
                </h3>
                <pre className="rounded-xl border border-emerald-500/30 bg-slate-950/90 p-3 whitespace-pre-wrap font-mono text-emerald-200 leading-relaxed">
                  {debug.rawOutput}
                </pre>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
