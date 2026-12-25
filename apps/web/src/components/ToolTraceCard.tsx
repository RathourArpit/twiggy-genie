"use client";

import { useState } from "react";
import { CheckCircle2, ChevronDown, ChevronRight, Loader2, ShieldAlert, Wrench } from "lucide-react";
import type { ToolTrace } from "@/lib/types";

export function ToolTraceCard({ trace }: { trace: ToolTrace }) {
  const [open, setOpen] = useState(false);

  return (
    <div className="rounded-lg border border-stone-200 bg-stone-50 text-xs">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left hover:bg-stone-100 rounded-lg"
      >
        <div className="flex items-center gap-2 min-w-0">
          {trace.status === "pending" && <Loader2 className="h-3.5 w-3.5 animate-spin text-twiggy-600 shrink-0" />}
          {trace.status === "ok" && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />}
          {trace.status === "error" && <ShieldAlert className="h-3.5 w-3.5 text-rose-600 shrink-0" />}
          <Wrench className="h-3 w-3 text-stone-400 shrink-0" />
          <span className="font-mono font-medium text-stone-800 truncate">{trace.name}</span>
          {trace.status === "error" && (
            <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-medium text-rose-700">
              blocked / error
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0 text-stone-500">
          {trace.latency_ms !== undefined && <span>{trace.latency_ms}ms</span>}
          {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        </div>
      </button>

      {open && (
        <div className="border-t border-stone-200 px-3 py-2 space-y-2 font-mono text-[11px] overflow-x-auto">
          <div>
            <div className="text-stone-400 mb-0.5">Arguments</div>
            <pre className="whitespace-pre-wrap text-stone-700">{JSON.stringify(trace.args, null, 2)}</pre>
          </div>
          {trace.result_preview && (
            <div>
              <div className="text-stone-400 mb-0.5">Result</div>
              <pre className="whitespace-pre-wrap text-stone-700 max-h-44 overflow-y-auto">{trace.result_preview}</pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
