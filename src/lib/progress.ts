/* ═══════════════════════════════════════════════════════════════
   闯关进度持久化 —— 浏览器本地保存，刷新/关闭后不丢
   ═══════════════════════════════════════════════════════════════ */

import type { PlatformId } from "./platforms";

const STORAGE_KEY = "ops-center-progress-v1";

/** 进度变化事件名，页面之间用它互相通知 */
export const PROGRESS_EVENT = "ops-center-progress-change";

export type PlatformProgress = {
  /** 已通关的关卡 id */
  levels: number[];
  /** 使用过提示的次数（用于自我评估，不做惩罚） */
  hints: number;
  /** 没做完就离开的关卡：key 是关卡 id，值是已完成的小任务 id */
  steps?: Record<string, string[]>;
  /** 各关看过提示的步骤（用来判断「这步是不是自己想的」） */
  revealed?: Record<string, string[]>;
};

export type ProgressState = Partial<Record<PlatformId, PlatformProgress>>;

function emptyState(): ProgressState {
  return {};
}

export function loadProgress(): ProgressState {
  if (typeof window === "undefined") return emptyState();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyState();
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return emptyState();
    return parsed as ProgressState;
  } catch {
    return emptyState();
  }
}

function saveProgress(state: ProgressState) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    window.dispatchEvent(new Event(PROGRESS_EVENT));
  } catch {
    /* 隐私模式下 localStorage 可能不可用，忽略即可 */
  }
}

export function getCompletedLevels(platform: PlatformId): number[] {
  return loadProgress()[platform]?.levels ?? [];
}

export function isLevelCompleted(platform: PlatformId, levelId: number): boolean {
  return getCompletedLevels(platform).includes(levelId);
}

export function markLevelCompleted(platform: PlatformId, levelId: number): PlatformProgress {
  const all = loadProgress();
  const entry = all[platform] ?? { levels: [], hints: 0 };
  if (!entry.levels.includes(levelId)) {
    entry.levels = [...entry.levels, levelId].sort((a, b) => a - b);
  }
  all[platform] = entry;
  saveProgress(all);
  return entry;
}

/** 读到「这关上次做到哪儿了」，中途离开也能接着做 */
export function loadStepProgress(platform: PlatformId, levelId: number): string[] {
  return loadProgress()[platform]?.steps?.[String(levelId)] ?? [];
}

/** 记下当前这关已完成的小任务（未通关才有意义） */
export function saveStepProgress(platform: PlatformId, levelId: number, stepIds: string[]): void {
  const all = loadProgress();
  const entry = all[platform] ?? { levels: [], hints: 0 };
  entry.steps = { ...(entry.steps ?? {}), [String(levelId)]: stepIds };
  all[platform] = entry;
  saveProgress(all);
}

/** 记下这关看过提示的步骤 */
export function saveRevealedHints(platform: PlatformId, levelId: number, stepIds: string[]): void {
  const all = loadProgress();
  const entry = all[platform] ?? { levels: [], hints: 0 };
  entry.revealed = { ...(entry.revealed ?? {}), [String(levelId)]: stepIds };
  all[platform] = entry;
  saveProgress(all);
}

/** 读过这关看过的提示 */
export function loadRevealedHints(platform: PlatformId, levelId: number): string[] {
  return loadProgress()[platform]?.revealed?.[String(levelId)] ?? [];
}

/** 重练某关时清掉「做到一半」的记录，从第一步重新开始 */
export function resetLevelProgress(platform: PlatformId, levelId: number): void {
  const entry = loadProgress()[platform];
  const key = String(levelId);
  if (!entry?.steps?.[key] && !entry?.revealed?.[key]) return;
  const steps = { ...(entry.steps ?? {}) };
  const revealed = { ...(entry.revealed ?? {}) };
  delete steps[key];
  delete revealed[key];
  saveProgress({ ...loadProgress(), [platform]: { ...entry, steps, revealed } });
}

export function markHintUsed(platform: PlatformId): void {
  const all = loadProgress();
  const entry = all[platform] ?? { levels: [], hints: 0 };
  entry.hints += 1;
  all[platform] = entry;
  saveProgress(all);
}

export function resetProgress(): void {
  saveProgress(emptyState());
}

/** 只清掉一个平台（闯关记录 + 提示次数 + 做到一半的步骤） */
export function resetPlatformProgress(platform: PlatformId): void {
  const all = loadProgress();
  delete all[platform];
  saveProgress(all);
}

/** 学生已完成的关卡数 / 总关卡数 */
export function progressRatio(platform: PlatformId, total: number): number {
  if (total <= 0) return 0;
  return getCompletedLevels(platform).length / total;
}
