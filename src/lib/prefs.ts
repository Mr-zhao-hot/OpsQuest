/* ═══════════════════════════════════════════════════════════════
   用户偏好 —— 双风格主题（纸感浅色 / 墨色深色）与每日练习目标。
   主题在 layout.tsx 的首屏内联脚本里提前落到 <html data-theme>，
   避免暗色用户刷新时白闪。
   ═══════════════════════════════════════════════════════════════ */

export type ThemeMode = "paper" | "dark";

const THEME_KEY = "ops-center-theme";
const GOAL_KEY = "ops-center-daily-goal";

export const DEFAULT_DAILY_GOAL = 20;

/** 读当前主题（SSR / 未设置时返回 paper） */
export function loadTheme(): ThemeMode {
  if (typeof window === "undefined") return "paper";
  try {
    const saved = window.localStorage.getItem(THEME_KEY);
    return saved === "dark" ? "dark" : "paper";
  } catch {
    return "paper";
  }
}

/** 落主题：写存档 + 立即应用到 <html data-theme> */
export function applyTheme(mode: ThemeMode): void {
  if (typeof window === "undefined") return;
  try { window.localStorage.setItem(THEME_KEY, mode); } catch { /* 忽略 */ }
  if (mode === "dark") document.documentElement.dataset.theme = "dark";
  else delete document.documentElement.dataset.theme;
}

export function loadDailyGoal(): number {
  if (typeof window === "undefined") return DEFAULT_DAILY_GOAL;
  try {
    const saved = Number(window.localStorage.getItem(GOAL_KEY));
    return Number.isFinite(saved) && saved >= 1 && saved <= 500 ? Math.round(saved) : DEFAULT_DAILY_GOAL;
  } catch {
    return DEFAULT_DAILY_GOAL;
  }
}

/** 偏好变更事件：练习本学伴条按它实时刷新「今日目标」进度 */
export const PREFS_EVENT = "ops-center-prefs-change";

export function saveDailyGoal(n: number): void {
  if (typeof window === "undefined") return;
  try { window.localStorage.setItem(GOAL_KEY, String(Math.max(1, Math.min(500, Math.round(n))))); } catch { /* 忽略 */ }
  window.dispatchEvent(new Event(PREFS_EVENT));
}

export function subscribePrefs(onChange: () => void): () => void {
  window.addEventListener(PREFS_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(PREFS_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

/** useSyncExternalStore 的客户端快照（返回字符串，同值不同引用也不会白重渲） */
export function dailyGoalSnapshot(): string {
  return String(loadDailyGoal());
}
