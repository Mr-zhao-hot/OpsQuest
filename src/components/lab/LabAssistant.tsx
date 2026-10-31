"use client";

/* ═══════════════════════════════════════════════════════════════
   学习助手 —— 训练场右下角的一颗可拖动小方块。
   平时收成一枚按钮不占地方；点一下弹出学习面板，把「效果时间线 /
   状态图 / 命令速查 / Git 图」这些辅助内容收进去，排版放大、清晰明了。
   按钮可以拖到屏幕任何位置（位置记在本机），拖动和点击互不干扰：
   按下后移动超过 6px 算拖拽，原地松手算点击。
   ═══════════════════════════════════════════════════════════════ */

import { useCallback, useEffect, useRef, useState } from "react";
import { BookOpen, GitBranch, Radar, Sparkles, X } from "lucide-react";

export type AssistantTab = { id: string; label: string; content: React.ReactNode };

const TAB_ICONS: Record<string, React.ComponentType<{ size?: number; className?: string }>> = {
  timeline: Sparkles,
  state: Radar,
  notes: BookOpen,
  cheats: BookOpen,
  git: GitBranch,
};

const PANEL_W = 600;
const BTN = 46;
const POS_KEY = "ops-center-assistant-pos";

function loadPos(): { x: number; y: number } | null {
  try {
    const raw = window.localStorage.getItem(POS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { x: number; y: number };
    if (typeof parsed.x === "number" && typeof parsed.y === "number") return parsed;
  } catch { /* 忽略坏存档 */ }
  return null;
}

export default function LabAssistant({ tabs, defaultTab }: { tabs: AssistantTab[]; defaultTab?: string }) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState(defaultTab ?? tabs[0]?.id ?? "");
  const drag = useRef<{ startX: number; startY: number; posX: number; posY: number; moved: boolean } | null>(null);
  /** 刚拖完的那次 click 不算点击（防拖拽松手误开面板） */
  const justDragged = useRef(false);

  // 位置从本机存档恢复；没有就落在右下角（推迟一拍，避开同步 setState）
  useEffect(() => {
    const timer = setTimeout(() => {
      const saved = loadPos();
      setPos(saved ?? { x: window.innerWidth - BTN - 26, y: window.innerHeight - BTN - 30 });
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  const clamp = useCallback((x: number, y: number) => ({
    x: Math.min(Math.max(8, x), window.innerWidth - BTN - 8),
    y: Math.min(Math.max(8, y), window.innerHeight - BTN - 8),
  }), []);

  const onPointerDown = (event: React.PointerEvent) => {
    if (!pos) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { startX: event.clientX, startY: event.clientY, posX: pos.x, posY: pos.y, moved: false };
  };
  const onPointerMove = (event: React.PointerEvent) => {
    const state = drag.current;
    if (!state) return;
    const dx = event.clientX - state.startX;
    const dy = event.clientY - state.startY;
    if (!state.moved && Math.hypot(dx, dy) < 6) return;
    state.moved = true;
    setPos(clamp(state.posX + dx, state.posY + dy));
  };
  const onPointerUp = () => {
    const state = drag.current;
    drag.current = null;
    if (state?.moved) {
      justDragged.current = true;
      // 拖完记位置，下次进来还在原地
      setPos((current) => {
        if (current) {
          try { window.localStorage.setItem(POS_KEY, JSON.stringify(current)); } catch { /* 忽略 */ }
        }
        return current;
      });
      return;
    }
    // toggle 交给 onClick：有些环境只派发 click 不派发 pointerup（兼容性兜底）
  };
  const onClick = () => {
    if (justDragged.current) {
      justDragged.current = false;
      return;
    }
    setOpen((prev) => !prev);
  };

  if (!pos) return null;

  // 弹窗贴着按钮弹开，屏幕边缘内收
  const panelLeft = Math.min(Math.max(10, pos.x - PANEL_W - 14), Math.max(10, window.innerWidth - PANEL_W - 14));
  const panelTop = Math.min(Math.max(10, pos.y - 24), Math.max(10, window.innerHeight - 520));
  const active = tabs.find((item) => item.id === tab) ?? tabs[0];

  return (
    <>
      {/* 拖动 / 展开的小方块 */}
      <button
        aria-label="学习助手"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onClick={onClick}
        style={{ left: pos.x, top: pos.y, width: BTN, height: BTN }}
        className="fixed z-[90] flex touch-none select-none items-center justify-center rounded-full border-2 border-primary/35 bg-card text-primary shadow-[0_4px_16px_rgba(36,86,166,0.25)] transition-transform hover:scale-105 active:cursor-grabbing"
        title="学习助手（可拖动）· 点一下展开"
      >
        <Sparkles size={20} strokeWidth={1.9} />
      </button>

      {/* 学习面板 */}
      {open && (
        <div
          className="fixed z-[95] flex flex-col overflow-hidden rounded-2xl border border-[#e0d9c3] bg-card shadow-[0_18px_60px_rgba(60,52,28,0.3)]"
          style={{ left: panelLeft, top: panelTop, width: PANEL_W, maxHeight: "78vh" }}
        >
          {/* 头：标题 + 页签 + 关闭 */}
          <div className="flex items-center gap-1.5 border-b border-border bg-[#f3efe1] px-3 py-2">
            <span className="mr-1 text-[13px] font-bold text-foreground">学习助手</span>
            {tabs.map((item) => {
              const Icon = TAB_ICONS[item.id] ?? BookOpen;
              const isActive = item.id === active?.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setTab(item.id)}
                  className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium transition-colors ${isActive ? "bg-primary text-white" : "text-muted-foreground hover:bg-primary/10 hover:text-primary"}`}
                >
                  <Icon size={14} />
                  {item.label}
                </button>
              );
            })}
            <button
              className="ml-auto flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
              onClick={() => setOpen(false)}
              aria-label="收起学习助手"
            >
              <X size={16} />
            </button>
          </div>
          {/* 内容：14px 大字、宽松行距 */}
          <div className="flex-1 overflow-y-auto p-4 text-[14px] leading-relaxed">
            {active?.content}
          </div>
        </div>
      )}
    </>
  );
}
