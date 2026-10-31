"use client";

/* ═══════════════════════════════════════════════════════════════
   轻反馈组件：连对红旗（纯装饰，不挡操作）+ 「请先配置 AI」右上角提醒。
   练习本和面试间共用，视觉与行为保持一套。
   ═══════════════════════════════════════════════════════════════ */

import Link from "next/link";
import { useEffect } from "react";
import { Flag } from "lucide-react";

/** 连对 N 题的小红旗：左下角飘着，pointer-events-none 纯装饰，答错即消失 */
export function StreakFlag({ streak, threshold = 2 }: { streak: number; threshold?: number }) {
  if (streak < threshold) return null;
  return (
    <div
      key={streak}
      className="streak-flag streak-flag-enter pointer-events-none fixed bottom-6 left-6 z-[85] flex select-none items-center gap-2 rounded-xl border-2 border-[#c2453a]/60 bg-card px-3.5 py-2 shadow-[0_6px_22px_rgba(194,69,58,0.28)]"
    >
      <Flag size={20} className="text-[#c2453a]" fill="#c2453a" strokeWidth={1.5} />
      <div className="leading-tight">
        <div className="text-[15px] font-bold text-[#c2453a]">连对 {streak} 题</div>
        <div className="text-[11px] text-muted-foreground">继续保持这个节奏</div>
      </div>
    </div>
  );
}

/** 极简空状态：一段说明文字居中 + 一个按钮，不带任何卡片样式 */
export function EmptyState({ text, action, tall }: { text: string; action?: React.ReactNode; tall?: boolean }) {
  return (
    <div className={`${tall ? "min-h-[55vh]" : "py-14"} flex flex-col items-center justify-center gap-5 text-center`}>
      <p className="max-w-md text-sm leading-7 text-muted-foreground">{text}</p>
      {action}
    </div>
  );
}

/** 「请先配置 AI」右上角提醒：出现 3.5 秒自动消失，带去设置的快捷入口 */
export function ConfigToast({ open, onClose }: { open: boolean; onClose: () => void }) {
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(onClose, 3500);
    return () => clearTimeout(timer);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed right-5 top-28 z-[200] w-[340px] rounded-xl border-2 border-destructive/60 bg-card p-4 shadow-[0_10px_36px_rgba(194,69,58,0.35)]" style={{ animation: "labPop .4s cubic-bezier(.22,1,.36,1)" }}>
      <p className="flex items-center gap-2 text-[14px] font-bold text-destructive">⚠ 请先配置 AI</p>
      <p className="mt-1.5 text-[13px] leading-6 text-muted-foreground">
        这个功能由 AI 亲自出题/判卷 —— 到<Link href="/settings" className="mx-0.5 font-semibold text-primary underline">设置</Link>页填好 API Key 和 Base URL 就能用了。
      </p>
    </div>
  );
}
