"use client";

/* ═══════════════════════════════════════════════════════════════
   错题本 —— 铺满屏幕的模块卡片墙（一行 6 个），点卡片弹出 2/3 屏抽屉，
   抽屉里一行行列该模块的错题；点任意一题当场重做，答对自动出本。
   AI 分析薄弱点也在本页（真 AI，未配置会右上角提醒）。
   ═══════════════════════════════════════════════════════════════ */

import Link from "next/link";
import { Suspense, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { QUIZ_BANK, QUIZ_SECTIONS, sectionOfQuestion, type QuizQuestion } from "@/lib/quiz-bank";
import { recordQuizAnswer, statsOf, wrongIds, type QuizProgress } from "@/lib/quiz-progress";
import { analyzeWeakPoints, isAIConfigured, type WeakReport } from "@/lib/ai-quiz";
import { Brain, ChevronRight, Eraser, Sparkles } from "@/components/icons";
import { ConfigToast, EmptyState } from "@/components/feedback";
import SideDrawer from "@/components/SideDrawer";
import QuestionCard from "@/components/QuestionCard";

const LETTERS = ["A", "B", "C", "D"];

export default function WrongPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-gradient-tech bg-tech-grid" />}>
      <WrongContent />
    </Suspense>
  );
}

function snapshot(): string {
  try { return window.localStorage.getItem("ops-center-quiz-v1") ?? "{}"; } catch { return "{}"; }
}

function subscribeQuiz(onChange: () => void) {
  window.addEventListener("ops-center-quiz-change", onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener("ops-center-quiz-change", onChange);
    window.removeEventListener("storage", onChange);
  };
}

function WrongContent() {
  const progressSnapshot = useSyncExternalStore(subscribeQuiz, snapshot, () => "{}");
  const progress = useMemo<QuizProgress>(() => {
    try {
      const parsed: unknown = JSON.parse(progressSnapshot);
      const obj = (parsed ?? {}) as { answers?: QuizProgress };
      return (obj.answers ?? (parsed as QuizProgress)) as QuizProgress;
    } catch { return {}; }
  }, [progressSnapshot]);

  const wrongList = useMemo(() => wrongIds(), [progressSnapshot]);
  const wrongQuestions = useMemo(
    () => wrongList.map((id) => QUIZ_BANK.find((item) => item.id === id)).filter((item): item is QuizQuestion => Boolean(item)),
    [wrongList],
  );
  const stats = useMemo(() => statsOf(progress), [progress]);

  /** 抽屉：当前打开的模块 id */
  const [openSection, setOpenSection] = useState<string | null>(null);

  const grouped = useMemo(() => {
    const map = new Map<string, QuizQuestion[]>();
    for (const item of wrongQuestions) {
      const section = sectionOfQuestion(item);
      const list = map.get(section.id) ?? [];
      list.push(item);
      map.set(section.id, list);
    }
    return map;
  }, [wrongQuestions]);

  const [report, setReport] = useState<WeakReport | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [needAI, setNeedAI] = useState(false);

  const topicStats = useMemo(() => {
    const map = new Map<string, { topic: string; attempts: number; right: number }>();
    for (const question of QUIZ_BANK) {
      const record = progress[question.id];
      if (!record) continue;
      const stat = map.get(question.topic) ?? { topic: question.topic, attempts: 0, right: 0 };
      stat.attempts += record.right + record.wrong;
      stat.right += record.right;
      map.set(question.topic, stat);
    }
    return [...map.values()];
  }, [progress]);

  const wrongSamples = useMemo(() => wrongQuestions.slice(0, 15).map((item) => ({ q: item.q, topic: item.topic })), [wrongQuestions]);

  const runAnalysis = async () => {
    if (!isAIConfigured()) {
      setNeedAI(true);
      return;
    }
    setAnalyzing(true);
    setReport(null);
    try {
      setReport(await analyzeWeakPoints(topicStats, wrongSamples));
    } finally {
      setAnalyzing(false);
    }
  };

  const opened = openSection ? QUIZ_SECTIONS.find((s) => s.id === openSection) : null;
  const openedQuestions = openSection ? grouped.get(openSection) ?? [] : [];

  return (
    <div className="min-h-screen bg-gradient-tech bg-tech-grid px-5 py-8 sm:px-8">
      <ConfigToast open={needAI} onClose={() => setNeedAI(false)} />
      <div className="space-y-6">
        {/* ── 标题 ── */}
        <div className="flex flex-wrap items-end justify-between gap-5">
          <div className="flex items-start gap-4">
            <span className="flex h-12 w-12 items-center justify-center rounded-xl border border-destructive/30 bg-card shadow-sm"><Eraser size={24} strokeWidth={1.8} className="text-destructive" /></span>
            <div>
              <p className="mb-1 font-mono text-xs tracking-[0.24em] text-primary">OPS CENTER / 错题本</p>
              <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">错题本{wrongQuestions.length > 0 ? `（${wrongQuestions.length}）` : ""}</h1>
              <p className="mt-2 max-w-3xl text-sm leading-7 text-muted-foreground">点模块卡片打开抽屉，一行行过你的错题；点任意一题当场重做，答对自动出本。AI 分析薄弱点在下方。</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="border-border font-mono text-[10px]">练过 {stats.answered} 题 · 正确率 {stats.attempts ? Math.round(stats.accuracy * 100) : 0}%</Badge>
            <Link href="/quiz?mode=wrong"><Button size="sm" className="btn-tech">只刷错题 →</Button></Link>
          </div>
        </div>

        {/* ── 模块卡片墙：一行 6 个，左右留间距 ── */}
        {wrongQuestions.length === 0 ? (
          <EmptyState
            tall
            text="错题本是空的 —— 去练习本挑个单元开始练，答错的题会自动收进这里。"
            action={<Link href="/quiz"><Button className="btn-tech">打开练习本 →</Button></Link>}
          />
        ) : (
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4 xl:grid-cols-6">
            {QUIZ_SECTIONS.filter((s) => !s.locked && (grouped.get(s.id)?.length ?? 0) > 0).map((section) => {
              const items = grouped.get(section.id) ?? [];
              return (
                <button key={section.id} className="text-left" onClick={() => setOpenSection(section.id)}>
                  <Card className="card-tech h-full transition-transform hover:-translate-y-0.5">
                    <CardContent className="pt-5">
                      <div className="flex items-start justify-between">
                        <span className="flex h-10 w-10 items-center justify-center rounded-lg border border-destructive/30 bg-destructive/5 text-destructive"><Eraser size={18} /></span>
                        <Badge variant="outline" className="border-destructive/40 font-mono text-[11px] text-destructive">{items.length}</Badge>
                      </div>
                      <CardTitle className="mt-3 text-[15px]">{section.name}</CardTitle>
                      <p className="mt-1 flex items-center text-[11px] text-muted-foreground">打开抽屉重做 <ChevronRight size={12} /></p>
                    </CardContent>
                  </Card>
                </button>
              );
            })}
          </div>
        )}

        {/* ── AI 薄弱点分析 ── */}
        {wrongQuestions.length > 0 && (
          <Card className="card-tech">
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <CardTitle className="flex items-center gap-2 text-base"><Brain size={18} className="text-primary" />AI 分析薄弱点</CardTitle>
                <Button size="sm" variant="outline" className="btn-tech-outline" onClick={runAnalysis} disabled={analyzing}>
                  <Sparkles size={14} className="mr-1" />{analyzing ? "分析中…" : "让 AI 诊断我的薄弱点"}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">AI 结合你全部作答记录找出错得最集中的知识点；没配 AI 到<Link href="/settings" className="mx-0.5 text-primary underline">设置</Link>页配置。</p>
            </CardHeader>
            {(report || analyzing) && (
              <CardContent>
                {analyzing ? (
                  <p className="text-sm text-muted-foreground">正在结合你的作答记录分析薄弱点…</p>
                ) : report ? (
                  <div className="grid gap-3 md:grid-cols-3">
                    <div className="md:col-span-3">
                      <Badge variant="outline" className="border-primary/30 font-mono text-[10px] text-primary">{report.source === "ai" ? "AI 诊断" : "本地统计诊断"}</Badge>
                      <p className="mt-2 text-sm leading-7">{report.summary}</p>
                    </div>
                    {report.weakTopics.map((w) => (
                      <div key={w.topic} className="rounded-lg border border-border bg-background/40 p-3">
                        <div className="flex items-baseline justify-between gap-2">
                          <b className="text-sm">{w.topic}</b>
                          <span className="font-mono text-[10px] text-muted-foreground">{Math.round(w.accuracy * 100)}% · {w.attempts} 次</span>
                        </div>
                        <Progress value={w.accuracy * 100} className="mt-1.5 h-1.5 bg-secondary [&>div]:bg-primary" />
                        <p className="mt-1.5 text-[12.5px] leading-5 text-muted-foreground">{w.advice}</p>
                      </div>
                    ))}
                  </div>
                ) : null}
              </CardContent>
            )}
          </Card>
        )}
      </div>

      {/* ── 抽屉：该模块的错题，一行行 ── */}
      <SideDrawer
        open={Boolean(opened)}
        onClose={() => setOpenSection(null)}
        title={`错题本 · ${opened?.name ?? ""}`}
        subtitle={`${openedQuestions.length} 道待消灭 —— 点任意一题当场重做，答对自动出本`}
      >
        <div className="space-y-3">
          {openedQuestions.map((item) => (
            <WrongRow key={item.id} item={item} record={progress[item.id]} platform={opened?.platform} />
          ))}
          {openedQuestions.length === 0 && <p className="text-sm text-muted-foreground">这个模块的错题刚刚全部消灭了 —— 干得漂亮。</p>}
        </div>
      </SideDrawer>
    </div>
  );
}

/** 抽屉里的一行错题：点开就地重做（统一卡片样式） */
function WrongRow({ item, record, platform }: { item: QuizQuestion; record: { right: number; wrong: number } | undefined; platform?: string }) {
  const [picked, setPicked] = useState<number | null>(null);
  const ok = picked === item.answer;

  return (
    <QuestionCard
      topic={item.topic}
      question={item.q}
      options={item.options}
      answer={item.answer}
      picked={picked}
      onPick={(i) => { setPicked(i); recordQuizAnswer(item.id, i, i === item.answer); }}
      explain={item.explain}
      badges={<span className="font-mono text-[10px] text-destructive">错 {record?.wrong ?? 1} 次</span>}
      okLabel="✓ 答对了 —— 已出本"
      failLabel={`✗ 又错了 —— 正确答案是 ${LETTERS[item.answer]}：${item.options[item.answer]}`}
      judgeExtra={
        <>
          {item.level !== undefined && platform && (
            <Link href={`/lab?platform=${platform}&mode=quest&level=${item.level}`}>
              <Button size="sm" variant="outline" className="btn-tech-outline">去第 {item.level} 关练 →</Button>
            </Link>
          )}
          {!ok && (
            <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => setPicked(null)}>再试一次</Button>
          )}
        </>
      }
    />
  );
}
