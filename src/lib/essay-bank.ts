/* ═══════════════════════════════════════════════════════════════
   面试间存档 —— AI 出的面试题 + 每一次回答 + 每一次 AI 点评都留在这。
   设计：一道题可以反复回答；每次提交都会追加一条 attempt（你的回答 + AI 判卷），
   并排对照就能看到自己的成长。streak（连对）也在这份存档里。
   key: ops-center-essay-v1（旧版只有 streak/best，自动迁移）
   ═══════════════════════════════════════════════════════════════ */

export type EssayVerdict = "excellent" | "pass" | "fail";

export type EssayAttempt = {
  at: number;
  answer: string;
  verdict: EssayVerdict;
  score: number;
  comment: string;
  strengths: string[];
  missing: string[];
};

export type EssayStoredQuestion = {
  /** es-{批次36} */
  id: string;
  /** 模块 id（字符串：未来 Python / AI 等新模块零改造） */
  section: string;
  topic: string;
  q: string;
  /** AI 判卷用的参考要点（不主动展示，展开才看） */
  keyPoints: string[];
  createdAt: number;
  attempts: EssayAttempt[];
};

export type EssayStore = {
  questions: EssayStoredQuestion[];
  streak: number;
  best: number;
};

const STORAGE_KEY = "ops-center-essay-v1";

export const ESSAY_EVENT = "ops-center-essay-change";

export function subscribeEssay(onChange: () => void): () => void {
  window.addEventListener(ESSAY_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(ESSAY_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function loadEssayStore(): EssayStore {
  if (typeof window === "undefined") return { questions: [], streak: 0, best: 0 };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { questions: [], streak: 0, best: 0 };
    const parsed = JSON.parse(raw) as Partial<EssayStore>;
    // 旧版存档只有 {streak, best}：迁移进来，题目列表从空开始
    return {
      questions: Array.isArray(parsed.questions) ? parsed.questions : [],
      streak: typeof parsed.streak === "number" ? parsed.streak : 0,
      best: typeof parsed.best === "number" ? parsed.best : 0,
    };
  } catch {
    return { questions: [], streak: 0, best: 0 };
  }
}

function saveStore(store: EssayStore): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    window.dispatchEvent(new Event(ESSAY_EVENT));
  } catch { /* 隐私模式忽略 */ }
}

export type EssayQuestionInput = { topic: string; q: string; keyPoints: string[] };

/** AI 出的面试题自动入库，返回带 id 的存档行 */
export function addEssayQuestion(section: string, question: EssayQuestionInput): EssayStoredQuestion {
  const store = loadEssayStore();
  const row: EssayStoredQuestion = {
    id: `es-${Date.now().toString(36)}`,
    section,
    topic: question.topic || "综合",
    q: question.q,
    keyPoints: question.keyPoints,
    createdAt: Date.now(),
    attempts: [],
  };
  saveStore({ ...store, questions: [...store.questions, row] });
  return row;
}

/** 提交一次回答：追加 attempt + 更新连对（通过/优秀连击，不通过清零） */
export function addEssayAttempt(id: string, answer: string, grade: { verdict: EssayVerdict; score: number; comment: string; strengths: string[]; missing: string[] }): EssayStore {
  const store = loadEssayStore();
  const questions = store.questions.map((q) =>
    q.id === id
      ? {
          ...q,
          attempts: [
            ...q.attempts,
            {
              at: Date.now(),
              answer,
              verdict: grade.verdict,
              score: grade.score,
              comment: grade.comment,
              strengths: grade.strengths,
              missing: grade.missing,
            },
          ],
        }
      : q,
  );
  const passed = grade.verdict !== "fail";
  const streak = passed ? store.streak + 1 : 0;
  const best = passed ? Math.max(store.best, streak) : store.best;
  const next: EssayStore = { questions, streak, best };
  saveStore(next);
  return next;
}

export function removeEssayQuestion(id: string): void {
  const store = loadEssayStore();
  saveStore({ ...store, questions: store.questions.filter((q) => q.id !== id) });
}
