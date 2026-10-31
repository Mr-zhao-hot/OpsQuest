/* ═══════════════════════════════════════════════════════════════
   AI 题库存档 —— AI 生成的每一批题都自动收进这里（ops-center-ai-bank-v1）。
   保存是自动的，用户唯一要做的就是「删掉不要的」；
   题目可以在 AI 题库页直接作答，作答记录也记在这份存档里。
   和练习本成绩（ops-center-quiz-v1）、闯关存档完全隔离。
   ═══════════════════════════════════════════════════════════════ */

const STORAGE_KEY = "ops-center-ai-bank-v1";

/** AI 题库变化事件名，页面之间用它互相通知 */
export const AI_BANK_EVENT = "ops-center-ai-bank-change";

export type AIStoredQuestion = {
  /** ai-{批次}-{序号} */
  id: string;
  /** 模块 id：直接用字符串存 —— 未来 Python / AI 等新模块不需要改表结构 */
  section: string;
  topic: string;
  q: string;
  /** 题包原序：正确项固定在第一位，展示时按 id 确定性打散 */
  options: string[];
  /** 恒为 0（原序正确项） */
  answer: number;
  explain: string;
  /** 入库时间（ms），同时用来识别「最新一批」 */
  createdAt: number;
  right: number;
  wrong: number;
};

function loadAll(): AIStoredQuestion[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as AIStoredQuestion[]) : [];
  } catch {
    return [];
  }
}

function saveAll(list: AIStoredQuestion[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
    window.dispatchEvent(new Event(AI_BANK_EVENT));
  } catch { /* 隐私模式忽略 */ }
}

export function loadAIBank(): AIStoredQuestion[] {
  return loadAll();
}

export function subscribeAIBank(onChange: () => void): () => void {
  window.addEventListener(AI_BANK_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(AI_BANK_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export type AIQuestionInput = { topic: string; q: string; options: string[]; answer: number; explain: string };

/** 一批 AI 题自动入库：返回这批的存档行（调用方用它高亮「刚生成的」） */
export function addAIBatch(questions: AIQuestionInput[], section: string): AIStoredQuestion[] {
  const stamp = Date.now();
  const rows = questions.map((q, i) => ({
    id: `ai-${stamp.toString(36)}-${i}`,
    section,
    topic: q.topic || "综合",
    q: q.q,
    options: q.options,
    answer: q.answer,
    explain: q.explain,
    createdAt: stamp + i,
    right: 0,
    wrong: 0,
  }));
  saveAll([...loadAll(), ...rows]);
  return rows;
}

/** 用户唯一的手动操作：删掉不要的题 */
export function removeAIQuestion(id: string): void {
  saveAll(loadAll().filter((item) => item.id !== id));
}

/** AI 题库页里的作答记录 */
export function recordAIAnswer(id: string, correct: boolean): void {
  saveAll(loadAll().map((item) => (item.id === id ? { ...item, right: item.right + (correct ? 1 : 0), wrong: item.wrong + (correct ? 0 : 1) } : item)));
}

export function clearAIBank(): void {
  saveAll([]);
}

export type AIBankStats = { total: number; answered: number; right: number; wrong: number };

export function aiBankStatsOf(list: AIStoredQuestion[]): AIBankStats {
  const answered = list.filter((item) => item.right + item.wrong > 0);
  const right = answered.reduce((n, item) => n + item.right, 0);
  const wrong = answered.reduce((n, item) => n + item.wrong, 0);
  return { total: list.length, answered: answered.length, right, wrong };
}
