import { useEffect, useState } from "react";

export function MemoryReports({ thai, disabled, onInsert }: {
  thai: boolean;
  disabled: boolean;
  onInsert: (text: string) => void;
}) {
  const [reports, setReports] = useState<{ source: string; text: string }[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/memory/reports", { signal: controller.signal })
      .then((res) => res.ok ? res.json() : [])
      .then((items) => { if (Array.isArray(items)) setReports(items); })
      .catch(() => {});
    return () => controller.abort();
  }, []);
  if (!reports.length) return null;
  return <details className="border border-white/20 p-3 text-sm">
    <summary className="cursor-pointer text-cyan-200">{thai ? "เล่าความทรงจำ" : "Share a memory"}</summary>
    <p className="my-2 text-xs text-neutral-300">
      {thai ? "เลือกเพื่อเพิ่มในร่าง ส่งข้อความฉบับเต็มเพื่อเล่าให้ทุกคนในบทสนทนานี้ฟัง"
        : "Choose a report to add to your draft. Send the full report to inform everyone in this conversation."}
    </p>
    <div className="max-h-48 space-y-1 overflow-y-auto">
      {reports.map((item) => <button key={item.source} type="button" disabled={disabled}
        className="w-full cursor-pointer border border-white/15 p-2 text-left hover:bg-white/10 disabled:opacity-40"
        onClick={() => onInsert(item.text)}>{item.text}</button>)}
    </div>
  </details>;
}
