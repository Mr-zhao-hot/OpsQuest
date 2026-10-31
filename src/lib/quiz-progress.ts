/* ═══════════════════════════════════════════════════════════════
   练习成绩持久化 —— 和闯关存档（ops-center-progress-v1）完全隔离：
   答错不该影响闯关记录，清空闯关也不该把错题本清掉。
   另存一份「学伴」数据（每日练习数 / 当前连击）在同一个 key 下：
   { answers: {...}, daily: { "2026-09-13": { done, right } }, streak: n, streakDay: "2026-09-13" }
   ═══════════════════════════════════════════════════════════════ */

const STORAGE_KEY = "ops-center-quiz-v1";

/** 练习成绩变化事件名，页面之间用它互相通知 */
export const QUIZ_EVENT = "ops-center-quiz-change";

export type DailyStat = { done: number; right: number };

type StoredState = {
  answers: QuizProgress;
  daily: Record<string, DailyStat>;
  /** 当前连击（答错清零）；streakDay 记录连击属于哪一天 */
  streak: number;
  streakDay: string;
};

const today = () => new Date().toISOString().slice(0, 10);

function emptyState(): StoredState {
  return { answers: {}, daily: {}, streak: 0, streakDay: today() };
}

function loadState(): StoredState {
  if (typeof window === "undefined") return emptyState();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyState();
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return emptyState();
    const obj = parsed as Partial<StoredState>;
    // 旧版存档是「题目进度对象本身」：迁移进新的 answers 字段，成绩零丢失
    if (!obj.answers) return { ...emptyState(), answers: parsed as QuizProgress };
    return {
      answers: (obj.answers ?? {}) as QuizProgress,
      daily: (obj.daily ?? {}) as Record<string, DailyStat>,
      streak: typeof obj.streak === "number" ? obj.streak : 0,
      streakDay: typeof obj.streakDay === "string" ? obj.streakDay : today(),
    };
  } catch {
    return emptyState();
  }
}

export type QuizAnswer = {
  /** 最后一次选的是第几项（0-3） */
  last: number;
  /** 最后一次答对了没有 —— 错题本按它算：答对一次就出本 */
  correct: boolean;
  /** 累计答对次数 */
  right: number;
  /** 累计答错次数 */
  wrong: number;
  /** 最后一次作答时间（ms） */
  at: number;
};

/** key 是题目 id */
export type QuizProgress = Record<string, QuizAnswer>;

export type QuizStats = {
  /** 做过的题数（去重） */
  answered: number;
  /** 做过的题里最后一次答对的数量 */
  mastered: number;
  /** 错题本里的题数（最后一次是错的） */
  wrong: number;
  /** 累计答题次数 */
  attempts: number;
  /** 累计答对次数 */
  right: number;
  /** 正确率（0-1） */
  accuracy: number;
};

export function loadQuizProgress(): QuizProgress {
  return loadState().answers;
}

function saveState(state: StoredState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    window.dispatchEvent(new Event(QUIZ_EVENT));
  } catch {
    /* 隐私模式下 localStorage 可能不可用，忽略即可 */
  }
}

/** 学伴数据：今日练习数 / 正确数 / 当前连击（答错清零，隔天不清） */
export type BuddyStats = { todayDone: number; todayRight: number; streak: number };

export function buddyStatsOf(): BuddyStats {
  const state = loadState();
  const day = today();
  const stat = state.daily[day] ?? { done: 0, right: 0 };
  // 连击只属于「最后一次答题的那天」，跨天再答就从 0 开始
  const streak = state.streakDay === day ? state.streak : 0;
  return { todayDone: stat.done, todayRight: stat.right, streak };
}

export function getQuizAnswer(id: string): QuizAnswer | undefined {
  return loadQuizProgress()[id];
}

/** 记一次作答。返回写盘后的完整进度，调用方可以直接拿去渲染 */
export function recordQuizAnswer(id: string, picked: number, correct: boolean): QuizProgress {
  const state = loadState();
  const prev = state.answers[id];
  state.answers[id] = {
    last: picked,
    correct,
    right: (prev?.right ?? 0) + (correct ? 1 : 0),
    wrong: (prev?.wrong ?? 0) + (correct ? 0 : 1),
    at: Date.now(),
  };
  // 学伴账本：今日计数 + 连击（连击只延续同一天的作答，隔天重新从 1 数起）
  const day = today();
  const stat = state.daily[day] ?? { done: 0, right: 0 };
  state.daily[day] = { done: stat.done + 1, right: stat.right + (correct ? 1 : 0) };
  const prevStreak = state.streakDay === day ? state.streak : 0;
  state.streakDay = day;
  state.streak = correct ? prevStreak + 1 : 0;
  saveState(state);
  return state.answers;
}

/** 错题本：最后一次作答是错的题 id（按最近错的排在前面） */
export function wrongIds(): string[] {
  const all = loadQuizProgress();
  return Object.entries(all)
    .filter(([, a]) => !a.correct)
    .sort((a, b) => b[1].at - a[1].at)
    .map(([id]) => id);
}

/** 纯函数版：已经拿到进度对象时用它，省一次 localStorage 读（也方便 React 里当 useMemo 的依赖） */
export function statsOf(all: QuizProgress): QuizStats {
  const entries = Object.values(all);
  const right = entries.reduce((n, a) => n + a.right, 0);
  const wrong = entries.reduce((n, a) => n + a.wrong, 0);
  const attempts = right + wrong;
  return {
    answered: entries.length,
    mastered: entries.filter((a) => a.correct).length,
    wrong: entries.filter((a) => !a.correct).length,
    attempts,
    right,
    accuracy: attempts ? right / attempts : 0,
  };
}

export function quizStatsOf(): QuizStats {
  return statsOf(loadQuizProgress());
}

/** 只清空练习成绩，不动闯关存档 */
export function resetQuizProgress(): void {
  saveState(emptyState());
}

/** 把一道题从错题本里删掉（答对了自动出本，这里给个手动入口） */
export function forgetQuestion(id: string): void {
  const state = loadState();
  if (!state.answers[id]) return;
  delete state.answers[id];
  saveState(state);
}
