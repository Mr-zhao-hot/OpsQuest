"use client";

/* ═══════════════════════════════════════════════════════════════
   QuestionCard —— 全站统一的题目卡片（AI 题库样式）。
   练习本 / 错题本 / AI 题库三处共用：题干大字、选项整行按钮、
   选中后选项区锁定并在下方展开判分 + 解析。
   差异部分全部通过插槽传入：badges（左上角）、headerRight（右上角操作）、
   judgeExtra（解析下的延伸按钮）、judgeNote（学伴短句）。
   ═══════════════════════════════════════════════════════════════ */

import { CheckCircle2, XCircle } from "@/components/icons";

interface Props {
  topic: string;
  question: string;
  options: string[];
  /** 展示顺序下的正确项下标 */
  answer: number;
  picked: number | null;
  onPick: (i: number) => void;
  explain: string;
  /** 左上角 chips（题号 / 历史 / 错几次…） */
  badges?: React.ReactNode;
  /** 卡片右上角操作（删除等） */
  headerRight?: React.ReactNode;
  /** 刚生成 / 新入库 的蓝框高亮 */
  fresh?: boolean;
  /** 判分面板里的延伸按钮（去练 / 下一题…） */
  judgeExtra?: React.ReactNode;
  /** 判分面板右上角的一句话（学伴短句） */
  judgeNote?: string;
  /** 判分第一行的文案覆盖（默认「答对了 / 答错了」） */
  okLabel?: string;
  failLabel?: string;
}

export default function QuestionCard({
  topic,
  question,
  options,
  answer,
  picked,
  onPick,
  explain,
  badges,
  headerRight,
  fresh,
  judgeExtra,
  judgeNote,
  okLabel,
  failLabel,
}: Props) {
  const revealed = picked !== null;
  return (
    <div className={`rounded-xl border bg-card p-4 shadow-sm ${fresh ? "border-primary/50 shadow-[0_0_18px_rgba(36,86,166,0.12)]" : "border-border"}`}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge_>{topic}</Badge_>
        {badges}
        {headerRight && <span className="ml-auto flex items-center gap-2">{headerRight}</span>}
      </div>
      <p className="mt-2 text-[15px] font-medium leading-7">{question}</p>
      <div className="mt-2.5 space-y-2">
        {options.map((option, i) => {
          const isRight = i === answer;
          const isPicked = i === picked;
          const tone = !revealed
            ? "border-border bg-background/50 hover:border-primary/50 hover:bg-primary/5"
            : isRight
              ? "border-neon-green/60 bg-neon-green/10"
              : isPicked
                ? "border-destructive/60 bg-destructive/10"
                : "border-border bg-background/30 opacity-60";
          return (
            <button
              key={option}
              type="button"
              disabled={revealed}
              onClick={() => onPick(i)}
              className={`flex w-full items-start gap-3 rounded-lg border p-2.5 text-left text-sm transition-colors ${tone}`}
            >
              <span className={`mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-md border font-mono text-[11px] ${revealed && isRight ? "border-neon-green/60 text-neon-green" : revealed && isPicked ? "border-destructive/60 text-destructive" : "border-border text-muted-foreground"}`}>{String.fromCharCode(65 + i)}</span>
              <span className="leading-6">{option}</span>
            </button>
          );
        })}
      </div>
      {revealed && (
        <div className={`mt-3 rounded-lg border p-3 ${picked === answer ? "border-neon-green/40 bg-neon-green/5" : "border-destructive/40 bg-destructive/5"}`}>
          <div className="flex items-center gap-2">
            {picked === answer ? <CheckCircle2 size={15} className="text-neon-green" /> : <XCircle size={15} className="text-destructive" />}
            <p className={`text-sm font-medium ${picked === answer ? "text-neon-green" : "text-destructive"}`}>
              {picked === answer ? okLabel ?? "答对了" : failLabel ?? "答错了"}
            </p>
            {judgeNote && <span className="ml-auto text-xs text-muted-foreground">{judgeNote}</span>}
          </div>
          <p className="mt-1.5 text-[13px] leading-6 text-muted-foreground">{explain}</p>
          {judgeExtra && <div className="mt-2 flex flex-wrap items-center gap-2">{judgeExtra}</div>}
        </div>
      )}
    </div>
  );
}

/** 内部小徽章（避免每个调用处重复 import Badge 调样式） */
function Badge_({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded-md border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">{children}</span>
  );
}
