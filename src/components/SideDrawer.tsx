"use client";

/* ═══════════════════════════════════════════════════════════════
   右侧抽屉 —— 点击卡片后从右边滑出，占屏幕约 2/3 宽，逐行展示题目。
   遮罩点击 / Esc / 右上角 × 均可关闭；内容区自行滚动。
   ═══════════════════════════════════════════════════════════════ */

import { useEffect } from "react";
import { X } from "lucide-react";

interface Props {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}

export default function SideDrawer({ open, onClose, title, subtitle, children }: Props) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[110]">
      {/* 遮罩 */}
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      {/* 抽屉本体：占 2/3 屏宽（窄屏全屏） */}
      <div
        className="drawer-panel absolute right-0 top-0 flex h-full w-screen flex-col border-l border-[#e0d9c3] bg-[#f6f4ec] shadow-[-24px_0_60px_rgba(60,52,28,0.3)] md:w-[66vw]"
      >
        <div className="flex items-center gap-3 border-b border-border bg-card px-5 py-3.5">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[16px] font-bold">{title}</h2>
            {subtitle && <p className="truncate text-[12px] text-muted-foreground">{subtitle}</p>}
          </div>
          <button
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
            onClick={onClose}
            aria-label="关闭抽屉"
          >
            <X size={18} />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-5">{children}</div>
      </div>
    </div>
  );
}
