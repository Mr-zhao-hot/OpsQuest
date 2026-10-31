"use client";

/* ═══════════════════════════════════════════════════════════════
   面试间 —— AI 面试官 1v1 简答。
   - 出题与判卷都由 AI 亲自完成（需在设置页配置；未配置点按钮会右上角提醒）
   - 出的题自动保留；同一道题可以反复回答：每次的回答 + AI 点评都留档，
     并排对照就能看到自己每次的新感悟 —— 答对连击会飘红旗
   - 「我的面试题」抽屉里翻全部留过的题与历史回答，可删除
   ═══════════════════════════════════════════════════════════════ */

import Link from "next/link";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardTitle } from "@/components/ui/card";
import { QUIZ_SECTIONS, questionsOfSection, type QuizSection } from "@/lib/quiz-bank";
import { generateEssayQuestion, gradeEssayAnswer, isAIConfigured, type EssayGrade } from "@/lib/ai-quiz";
import { addEssayAttempt, addEssayQuestion, removeEssayQuestion, type EssayStoredQuestion, type EssayStore } from "@/lib/essay-bank";
import { ArrowLeft, Brain, CheckCircle2, MessageSquare, RefreshCw, SectionIcon, Sparkles, Trash2, XCircle } from "@/components/icons";
import { ConfigToast, EmptyState, StreakFlag } from "@/components/feedback";
import SideDrawer from "@/components/SideDrawer";

const VERDICT_META: Record<string, { text: string; color: string }> = {
  excellent: { text: "优秀", color: "#2f7d4f" },
  pass: { text: "通过", color: "#2456a6" },
  fail: { text: "不通过", color: "#c2453a" },
};

const ENCOURAGE: Record<string, string> = {
  excellent: "漂亮，这题答得比很多真人都好 —— 面试官没话说了。",
  pass: "核心要点都在，把漏的补上就是满分答案。",
  fail: "这轮没过没关系 —— 对照「遗漏」逐条补齐，再答一次，对比两次的回答看自己的进步。",
};

export default function EssayPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-gradient-tech bg-tech-grid" />}>
      <EssayContent />
    </Suspense>
  );
}

function essaySnapshot(): string {
  try { return window.localStorage.getItem("ops-center-essay-v1") ?? "{}"; } catch { return "{}"; }
}

function subscribeEssay(onChange: () => void) {
  window.addEventListener("ops-center-essay-change", onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener("ops-center-essay-change", onChange);
    window.removeEventListener("storage", onChange);
  };
}

function EssayContent() {
  const params = useSearchParams();
  const router = useRouter();

  const storeSnapshot = useSyncExternalStore(subscribeEssay, essaySnapshot, () => "{}");
  const store = useMemo<EssayStore>(() => {
    try {
      const parsed = JSON.parse(storeSnapshot) as Partial<EssayStore>;
      return {
        questions: Array.isArray(parsed.questions) ? parsed.questions : [],
        streak: typeof parsed.streak === "number" ? parsed.streak : 0,
        best: typeof parsed.best === "number" ? parsed.best : 0,
      };
    } catch { return { questions: [], streak: 0, best: 0 }; }
  }, [storeSnapshot]);

  const [toast, setToast] = useState(false);
  const rawSection = params.get("section");
  const section = QUIZ_SECTIONS.find((s) => s.id === rawSection && !s.locked) ?? null;
  const qParam = params.get("q");

  const enterSection = (target: QuizSection) => {
    if (!isAIConfigured()) {
      setToast(true);
      return;
    }
    router.replace(`/essay?section=${target.id}`, { scroll: false });
  };

  /** 从「我的面试题」抽屉点再答一次：跳回面试现场并带上题目 */
  const reanswer = (sectionId: string, questionId: string) => {
    router.replace(`/essay?section=${sectionId}&q=${questionId}`, { scroll: false });
  };

  if (!section) {
    return <SectionHome store={store} onPick={enterSection} toastOpen={toast} onToastClose={() => setToast(false)} onReanswer={reanswer} />;
  }
  return (
    <InterviewView
      key={`${section.id}-${qParam ?? "new"}`}
      section={section}
      store={store}
      questionId={qParam}
      onBack={() => router.replace("/essay", { scroll: false })}
    />
  );
}

/* ═══════════════ 板块大厅 + 我的面试题 ═══════════════ */

function SectionHome({ store, onPick, toastOpen, onToastClose, onReanswer }: {
  store: EssayStore;
  onPick: (section: QuizSection) => void;
  toastOpen: boolean;
  onToastClose: () => void;
  onReanswer: (sectionId: string, questionId: string) => void;
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setMounted(true), 0);
    return () => clearTimeout(timer);
  }, []);
  const isConfigured = mounted ? isAIConfigured() : false;

  const [drawer, setDrawer] = useState(false);
  const sortedQuestions = useMemo(() => [...store.questions].sort((a, b) => b.createdAt - a.createdAt), [store.questions]);

  return (
    <div className="min-h-screen bg-gradient-tech bg-tech-grid px-4 py-8 sm:px-6">
      <ConfigToast open={toastOpen} onClose={onToastClose} />
      <div className="mx-auto max-w-6xl space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-5">
          <div className="flex items-start gap-4">
            <span className="flex h-12 w-12 items-center justify-center rounded-xl border border-primary/25 bg-card shadow-sm"><MessageSquare size={24} strokeWidth={1.8} className="text-primary" /></span>
            <div>
              <p className="mb-1 font-mono text-xs tracking-[0.24em] text-primary">OPS CENTER / 面试间</p>
              <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">AI 面试官</h1>
              <p className="mt-2 max-w-2xl text-sm leading-7 text-muted-foreground">挑一个方向，AI 面试官亲自出简答题 —— 每一次回答和点评都会留档，同一道题可以反复答，对照着看自己的成长。</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge className="badge-tech"><Sparkles size={12} className="mr-1 inline" />出题与判卷均为 AI 亲自完成</Badge>
            {store.best > 0 && <Badge variant="outline" className="border-border font-mono text-[10px]">连对纪录 {store.best}</Badge>}
            {store.questions.length > 0 && (
              <Button size="sm" variant="outline" className="btn-tech-outline" onClick={() => setDrawer(true)}>
                <Brain size={14} className="mr-1" />我的面试题（{store.questions.length}）
              </Button>
            )}
          </div>
        </div>

        {!isConfigured && (
          <div className="rounded-xl border border-accent/40 bg-accent/5 px-5 py-3.5 text-sm leading-7">
            <b className="text-foreground">先配 AI，再开面：</b>
            面试间的题目和判卷都由 AI 生成 —— 到<Link href="/settings" className="mx-0.5 font-semibold text-primary underline">设置</Link>页填好 API Key 与 Base URL（OpenAI / Anthropic / DeepSeek 均可，Key 只存本机浏览器）。
          </div>
        )}

        {store.streak >= 2 && <StreakFlag streak={store.streak} />}

        <div>
          <h2 className="mb-3 text-lg font-semibold">选择面试方向</h2>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {QUIZ_SECTIONS.map((section) => {
              const isLocked = Boolean(section.locked);
              const count = isLocked ? 0 : questionsOfSection(section.id).length;
              const body = (
                <>
                  <div className="flex items-start justify-between">
                    <span className={`flex h-11 w-11 items-center justify-center rounded-lg border ${isLocked || !isConfigured ? "border-border bg-secondary text-muted-foreground" : "border-primary/25 bg-primary/5 text-primary"}`}>
                      <SectionIcon name={section.icon} size={22} />
                    </span>
                    {isLocked ? (
                      <Badge variant="outline" className="border-border font-mono text-[10px] text-muted-foreground">即将上线</Badge>
                    ) : (
                      <Badge variant="outline" className="border-border font-mono text-[10px] text-muted-foreground">{count} 个知识点</Badge>
                    )}
                  </div>
                  <CardTitle className="mt-3 text-lg">{section.name}</CardTitle>
                  <p className="mt-1 text-sm leading-6 text-muted-foreground">{section.blurb}</p>
                </>
              );
              return isLocked ? (
                <Card key={section.id} className="card-tech opacity-70"><CardContent>{body}</CardContent></Card>
              ) : (
                <button key={section.id} className="text-left" onClick={() => onPick(section)}>
                  <Card className="card-tech h-full transition-transform hover:-translate-y-0.5"><CardContent>{body}</CardContent></Card>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* ── 我的面试题抽屉 ── */}
      <SideDrawer
        open={drawer}
        onClose={() => setDrawer(false)}
        title="我的面试题"
        subtitle={`${sortedQuestions.length} 道 · 每道题的回答与 AI 点评都留了档`}
      >
        <div className="space-y-3">
          {sortedQuestions.length === 0 ? (
            <EmptyState text="还没有保留的面试题 —— 选个方向让 AI 出第一道。" />
          ) : (
            sortedQuestions.map((q) => (
              <EssayHistoryRow key={q.id} item={q} onReanswer={onReanswer} />
            ))
          )}
        </div>
      </SideDrawer>
    </div>
  );
}

/** 我的面试题抽屉里的一行：展开看全部历史回答 */
function EssayHistoryRow({ item, onReanswer }: { item: EssayStoredQuestion; onReanswer: (sectionId: string, questionId: string) => void }) {
  const [open, setOpen] = useState(false);
  const latest = item.attempts.at(-1);
  const latestMeta = latest ? VERDICT_META[latest.verdict] : null;

  return (
    <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline" className="border-border font-mono text-[10px] text-muted-foreground">{item.topic}</Badge>
        <Badge variant="outline" className="border-border font-mono text-[10px] text-muted-foreground">{item.attempts.length} 次回答</Badge>
        {latestMeta && latest && (
          <span className="font-mono text-[10px]" style={{ color: latestMeta.color }}>上次：{latestMeta.text} {latest.score} 分</span>
        )}
        <button
          className="ml-auto flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs text-muted-foreground transition-colors hover:border-destructive/40 hover:text-destructive"
          onClick={() => removeEssayQuestion(item.id)}
        >
          <Trash2 size={12} />删除
        </button>
      </div>
      <p className="mt-1.5 text-sm leading-6">{item.q}</p>
      <button className="mt-2 flex items-center gap-1 text-xs text-primary hover:underline" onClick={() => setOpen((prev) => !prev)}>
        {open ? "收起历史" : "展开历史回答与点评"}
      </button>
      {open && (
        <div className="mt-2 space-y-3 border-t border-border/70 pt-3">
          {item.attempts.length === 0 && <p className="text-xs text-muted-foreground">这道题还没答过 —— 点「再答一次」开答。</p>}
          {item.attempts.map((attempt, i) => {
            const meta = VERDICT_META[attempt.verdict];
            return (
              <div key={attempt.at} className="rounded-lg border border-border bg-background/40 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[11px] font-bold" style={{ color: meta?.color ?? "#857e68" }}>第 {i + 1} 次 · {meta?.text} {attempt.score} 分</span>
                  <span className="ml-auto font-mono text-[10px] text-muted-foreground">{new Date(attempt.at).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
                </div>
                <p className="mt-1.5 whitespace-pre-wrap text-[12.5px] leading-6 text-muted-foreground">{attempt.answer}</p>
                <p className="mt-1.5 text-[12.5px] leading-6">{attempt.comment}</p>
              </div>
            );
          })}
          <Button size="sm" className="btn-tech" onClick={() => onReanswer(item.section, item.id)}>
            <RefreshCw size={13} className="mr-1" />再答一次（写下新的感悟）
          </Button>
        </div>
      )}
    </div>
  );
}

/* ═══════════════ 面试现场 ═══════════════ */

type Phase = "asking" | "answering" | "grading" | "graded";

function InterviewView({ section, store, questionId, onBack }: {
  section: QuizSection;
  store: EssayStore;
  questionId: string | null;
  onBack: () => void;
}) {
  const topics = useMemo(
    () => [...new Set(questionsOfSection(section.id).map((item) => item.topic))],
    [section],
  );

  const [questionIdState, setQuestionIdState] = useState<string | null>(
    questionId && store.questions.some((q) => q.id === questionId) ? questionId : null,
  );
  const question = useMemo(
    () => store.questions.find((q) => q.id === questionIdState) ?? null,
    [store, questionIdState],
  );
  const [phase, setPhase] = useState<Phase>(questionIdState ? "answering" : "asking");
  const [answer, setAnswer] = useState("");
  const [grade, setGrade] = useState<EssayGrade | null>(null);
  const [error, setError] = useState<string | null>(null);
  const askedOnce = useRef(false);

  const ask = useCallback(async () => {
    setPhase("asking");
    setQuestionIdState(null);
    setAnswer("");
    setGrade(null);
    setError(null);
    try {
      const q = await generateEssayQuestion(section.name, topics);
      const row = addEssayQuestion(section.id, q);
      setQuestionIdState(row.id);
      setPhase("answering");
    } catch (err) {
      setError(err instanceof Error ? err.message : "AI 出题失败，请重试");
    }
  }, [section, topics]);

  // 首次进入没有指定题目：让 AI 出一道（只自动出这一次，重试由按钮触发）
  useEffect(() => {
    if (questionIdState === null && !askedOnce.current && !error) {
      askedOnce.current = true;
      const timer = setTimeout(() => { void ask(); }, 0);
      return () => clearTimeout(timer);
    }
  }, [questionIdState, ask, askedOnce, error]);

  const submit = async () => {
    if (!question || answer.trim().length < 10) return;
    setPhase("grading");
    setError(null);
    try {
      const result = await gradeEssayAnswer(question, answer);
      addEssayAttempt(question.id, answer, result);
      setGrade(result);
      setPhase("graded");
    } catch (err) {
      setError(err instanceof Error ? err.message : "AI 判卷失败，请重试");
      setPhase("answering");
    }
  };

  const verdictMeta = grade ? VERDICT_META[grade.verdict] : null;
  const encourage = grade ? ENCOURAGE[grade.verdict] : "";

  return (
    <div className="min-h-screen bg-gradient-tech bg-tech-grid px-4 py-6 sm:px-6">
      <div className="mx-auto max-w-5xl space-y-4">
        {/* 顶栏 */}
        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm" variant="outline" className="btn-tech-outline" onClick={onBack}>
            <ArrowLeft size={14} className="mr-1" />换个方向
          </Button>
          <Badge className="badge-tech">面试间 · {section.name}</Badge>
          {store.streak > 0 && (
            <Badge variant="outline" className="border-destructive/40 font-mono text-[10px] text-destructive">当前连对 {store.streak} 题</Badge>
          )}
          <Badge variant="outline" className="ml-auto border-border font-mono text-[10px] text-muted-foreground"><Sparkles size={11} className="mr-1 inline" />AI 出题 · AI 判卷 · 全程留档</Badge>
        </div>

        {store.streak >= 2 && <StreakFlag streak={store.streak} />}

        {error && (
          <EmptyState
            text={error}
            action={
              <Button size="sm" className="btn-tech" onClick={() => void ask()}>
                <RefreshCw size={14} className="mr-1" />重新出题
              </Button>
            }
          />
        )}

        {/* 题卡：统一纸面（报错时不显示出题框，只留上面的错误提示） */}
        {!error && (
        <div className="relative overflow-hidden rounded-2xl border border-border bg-card shadow-[0_2px_6px_rgba(82,72,40,0.08),0_14px_36px_rgba(82,72,40,0.08)]">
          <div className="pointer-events-none absolute inset-y-0 left-14 border-l-2 border-destructive/25" />
          <div className="pointer-events-none absolute inset-y-0 left-[60px] border-l border-destructive/15" />
          <div className="py-7 pl-20 pr-7 sm:pl-24 sm:pr-10">
            {phase === "asking" ? (
              <EmptyState text="面试官正在出题，稍等几秒…" />
            ) : question ? (
              <>
                <div className="mb-5 flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-semibold text-primary">面试题</span>
                  <Badge variant="outline" className="border-border font-mono text-[10px] text-muted-foreground">{question.topic}</Badge>
                  {question.attempts.length > 0 && (
                    <Badge variant="outline" className="border-primary/30 font-mono text-[10px] text-primary">已答 {question.attempts.length} 次</Badge>
                  )}
                  <span className="ml-auto font-mono text-[11px] text-muted-foreground">{new Date().toISOString().slice(0, 10)}</span>
                </div>
                <p className="text-lg font-medium leading-8">{question.q}</p>

                {/* 历史回答：二刷前先看一刷写了什么、AI 怎么点评的 */}
                {question.attempts.length > 0 && (
                  <details className="mt-4 rounded-lg border border-border bg-background/40 p-3">
                    <summary className="cursor-pointer text-[12.5px] font-semibold text-primary">
                      历史回答与点评（{question.attempts.length} 次）—— 二刷前先看看上次写了什么
                    </summary>
                    <div className="mt-2 space-y-2">
                      {question.attempts.map((attempt, i) => {
                        const meta = VERDICT_META[attempt.verdict];
                        return (
                          <div key={attempt.at} className="rounded-lg border border-border bg-background/40 p-3">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-[11px] font-bold" style={{ color: meta?.color ?? "#857e68" }}>第 {i + 1} 次 · {meta?.text} {attempt.score} 分</span>
                              <span className="ml-auto font-mono text-[10px] text-muted-foreground">{new Date(attempt.at).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
                            </div>
                            <p className="mt-1.5 whitespace-pre-wrap text-[12.5px] leading-6 text-muted-foreground">{attempt.answer}</p>
                            <p className="mt-1 text-[12.5px] leading-6">{attempt.comment}</p>
                          </div>
                        );
                      })}
                    </div>
                  </details>
                )}

                {/* 大输入框 */}
                <textarea
                  value={answer}
                  onChange={(event) => setAnswer(event.target.value)}
                  disabled={phase === "grading" || phase === "graded"}
                  placeholder={question.attempts.length > 0
                    ? "第二次回答：这次试着把上次的遗漏补上，或者用你新踩过的坑来举例……"
                    : "用自己的话写 —— 就像面试官坐在对面。\n可以先讲结论，再讲为什么，最后补一个你遇到过的例子。"}
                  className="mt-5 min-h-[240px] w-full resize-y rounded-xl border border-border bg-background/60 p-4 text-[15px] leading-8 text-foreground shadow-inner outline-none transition-colors focus:border-primary/60"
                />
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  {phase === "graded" ? (
                    <>
                      <Button size="sm" className="btn-tech" onClick={() => void ask()}><RefreshCw size={14} className="mr-1" />下一题（AI 新题）</Button>
                      <Button size="sm" variant="outline" className="btn-tech-outline" onClick={() => { setGrade(null); setAnswer(""); setPhase("answering"); }}>再答一次</Button>
                      <Link href="/essay"><Button size="sm" variant="ghost" className="text-muted-foreground">我的面试题</Button></Link>
                    </>
                  ) : (
                    <Button size="sm" className="btn-tech" onClick={() => void submit()} disabled={phase === "grading" || answer.trim().length < 10}>
                      {phase === "grading" ? "面试官阅卷中…" : question.attempts.length > 0 ? `第 ${question.attempts.length + 1} 次提交，让面试官点评 →` : "交卷，让面试官点评 →"}
                    </Button>
                  )}
                  <span className="font-mono text-[11px] text-muted-foreground">{answer.trim().length} 字{answer.trim().length < 10 ? " · 至少写 10 个字" : ""}</span>
                </div>

                {/* 判卷结果 */}
                {phase === "graded" && grade && verdictMeta && (
                  <div className="mt-6 rounded-xl border-2 p-5" style={{ borderColor: `${verdictMeta.color}55`, background: `${verdictMeta.color}0d` }}>
                    <div className="flex flex-wrap items-center gap-3">
                      {grade.verdict === "fail" ? <XCircle size={20} style={{ color: verdictMeta.color }} /> : <CheckCircle2 size={20} style={{ color: verdictMeta.color }} />}
                      <span className="text-xl font-bold" style={{ color: verdictMeta.color }}>{verdictMeta.text}</span>
                      <span className="font-mono text-lg font-bold" style={{ color: verdictMeta.color }}>{grade.score} 分</span>
                      <span className="ml-auto text-[13px] text-muted-foreground">{encourage}</span>
                    </div>
                    <p className="mt-3 border-t pt-3 text-[14.5px] leading-8" style={{ borderColor: `${verdictMeta.color}33` }}>{grade.comment}</p>
                    <div className="mt-3 grid gap-3 md:grid-cols-2">
                      {grade.strengths.length > 0 && (
                        <div className="rounded-lg border border-neon-green/30 bg-neon-green/5 p-3">
                          <p className="mb-1 text-[12px] font-bold text-neon-green">✓ 你答对的</p>
                          <ul className="space-y-1 text-[13px] leading-6 text-muted-foreground">
                            {grade.strengths.map((item, i) => <li key={i}>· {item}</li>)}
                          </ul>
                        </div>
                      )}
                      {grade.missing.length > 0 && (
                        <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3">
                          <p className="mb-1 text-[12px] font-bold text-destructive">✗ 遗漏 / 讲错的</p>
                          <ul className="space-y-1 text-[13px] leading-6 text-muted-foreground">
                            {grade.missing.map((item, i) => <li key={i}>· {item}</li>)}
                          </ul>
                        </div>
                      )}
                    </div>
                    <details className="mt-3">
                      <summary className="cursor-pointer text-[12.5px] font-semibold text-primary">看参考答案要点（面试官判卷的依据）</summary>
                      <ul className="mt-2 space-y-1 text-[13px] leading-6 text-muted-foreground">
                        {question.keyPoints.map((point, i) => <li key={i}>{i + 1}. {point}</li>)}
                      </ul>
                    </details>
                  </div>
                )}
              </>
            ) : null}
          </div>
        </div>
        )}

        <p className="flex items-center gap-2 px-1 text-xs text-muted-foreground">
          <CheckCircle2 size={13} className="text-neon-green" />
          每次提交都会留档：题目、你的回答、AI 点评在「我的面试题」里随时翻看 —— 二次回答和第一次的对比，就是你的成长记录。
        </p>
      </div>
    </div>
  );
}
