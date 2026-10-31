"use client";

import { useMemo } from "react";
import { findGuideItem } from "@/lib/command-guide";
import { commandNameOf } from "@/lib/step-match";
import { getCommandInfo } from "@/lib/tab-completion";
import { Lightbulb, PlatformIcon, Target, Wrench } from "@/components/icons";
import type { ChallengeLevel, PlatformId } from "@/lib/platforms";

interface Props {
  level: ChallengeLevel;
  platform: PlatformId;
  completed: string[];
  revealedHints: string[];
  onRevealHint: () => void;
  onFillCommand: (command: string) => void;
}

const stars = (level: 1 | 2 | 3 | 4 | 5) => "★".repeat(level) + "☆".repeat(5 - level);

export default function QuestSidebar({
  level,
  platform,
  completed,
  revealedHints,
  onRevealHint,
  onFillCommand,
}: Props) {
  const currentStep = level.steps.find((step) => !completed.includes(step.id));
  const progress = level.steps.length ? (completed.length / level.steps.length) * 100 : 0;

  // 本关会用到的工具：只给「叫什么、干什么」，不给具体语法
  const tools = useMemo(() => {
    const seen = new Set<string>();
    return level.steps
      .map((step) => commandNameOf(step.command))
      .filter((name) => name && !seen.has(name) && seen.add(name))
      .map((name) => ({
        name,
        desc: findGuideItem(platform, name)?.desc.split("；")[0] || getCommandInfo(name, platform) || "",
      }));
  }, [level, platform]);

  return (
    <aside className="lab-side">
      {/* ── 关卡信息 ── */}
      <div className="lab-panel" style={{ animation: "labFadeUp .45s ease backwards" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <span style={{ color: "var(--lab-cyan)" }}><PlatformIcon platform={platform} size={34} /></span>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 11, color: "var(--lab-dim)", letterSpacing: ".08em" }}>
              MISSION {String(level.id).padStart(2, "0")} · <span style={{ color: "var(--lab-amber)" }}>{stars(level.difficulty)}</span>
            </div>
            <h1 style={{ fontSize: 19, fontWeight: 700, marginTop: 2 }}>{level.title}</h1>
          </div>
        </div>
        <p style={{ marginTop: 10, fontSize: 12.5, lineHeight: 1.75, color: "var(--lab-dim)" }}>{level.subtitle}</p>

        <div style={{ marginTop: 12, fontSize: 11.5, color: "var(--lab-dim)", marginBottom: 6 }}className="flex items-center gap-1.5"><Wrench size={12} />本关会用到这些工具（想不起来在学习助手「参数笔记」里查）</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {tools.map((tool) => (
            <span key={tool.name} className="lab-chip"><b>{tool.name}</b>{tool.desc ? `　${tool.desc}` : ""}</span>
          ))}
        </div>
      </div>

      {/* ── 任务清单 ── */}
      <div className="lab-panel" style={{ animation: "labFadeUp .45s ease .05s backwards" }}>
        <div className="lab-panel-head">
          <span className="flex items-center gap-1.5"><Target size={13} />任务清单</span>
          <span><b>{completed.length}</b> / {level.steps.length}</span>
        </div>
        <div className="lab-progress" style={{ marginBottom: 12 }}><div style={{ width: `${progress}%` }} /></div>

        {level.steps.map((step, index) => {
          const isDone = completed.includes(step.id);
          const isCurrent = step.id === currentStep?.id;
          const hintRevealed = revealedHints.includes(step.id);
          const state = isDone ? "is-done" : isCurrent ? "is-current" : "is-upcoming";
          return (
            <div key={step.id} className={`lab-task ${state}`} style={{ animationDelay: `${index * 0.05}s` }}>
              <div className="lab-task-box">✓</div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="lab-task-title">
                  <span className="lab-task-num">{String(index + 1).padStart(2, "0")}　</span>
                  {step.title}
                  {isDone && <span className="lab-task-state is-done">已完成</span>}
                  {isCurrent && <span className="lab-task-state is-now">正在做</span>}
                  {hintRevealed && !isDone && <span style={{ marginLeft: 6, fontSize: 11, color: "var(--lab-amber)" }}>看过提示</span>}
                </div>

                {/* 每一步都写清楚「做什么」和「做完看到什么」—— 不用等变成当前步才看得见 */}
                <div className="lab-task-line">
                  <span className="tag">要做</span>
                  <span className="txt">{step.prompt}</span>
                </div>

                {step.check && (
                  <div className="lab-task-line is-check">
                    <span className="tag">看到</span>
                    <span className="txt">{step.check}</span>
                  </div>
                )}

                {/* 要照抄进 vim 的内容：题面里写的「右边这段」就是它。
                    这不是答案（答案是怎么把 vim 用起来），所以不藏在提示里，
                    和「要做 / 看到」一样始终可见 —— 不然学生得靠猜配置写什么 */}
                {(step.vimAppend || step.vimSubstitute) && (
                  <div className="lab-config-block">
                    <span className="tag">{step.vimSubstitute ? "⌨ vim 命令模式里敲这一条" : "📄 按 i 进插入模式，把下面这段敲进去"}</span>
                    <pre>{step.vimSubstitute || step.vimAppend}</pre>
                  </div>
                )}

                {isCurrent && (
                  <>
                    {hintRevealed ? (
                      <>
                        <div className="lab-hint-box">
                          参考写法：<span className="lab-kbd">{step.hint || step.command}</span>
                          <div style={{ marginTop: 6, color: "#b99a3d" }}>看提示不丢人，但先试着理解每个参数在做什么，再自己敲一遍。</div>
                        </div>
                        {step.pagerKeys?.length ? (
                          // 分页器的快捷键不经过命令行，「填入终端」会填出一句错命令 —— 改成把要按的键列出来
                          <div className="lab-hint-box">
                            在分页器里直接按：{step.pagerKeys.map((key) => (
                              <span key={key} className="lab-kbd">{key === " " ? "空格" : key.startsWith("/") ? `${key} ⏎` : key}</span>
                            ))}
                            <div style={{ marginTop: 6, color: "#b99a3d" }}>这些键不用回车、也不进命令行 —— 分页器开着的时候，键盘就归它了。</div>
                          </div>
                        ) : (
                          <div className="lab-ask" style={{ display: "flex", gap: 8 }}>
                            <button className="lab-btn-fill" onClick={() => onFillCommand(step.command)}>填入终端（再自己确认）→</button>
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="lab-ask">
                        <button className="lab-btn-hint flex items-center gap-1.5" onClick={onRevealHint}><Lightbulb size={13} />卡住了？看提示</button>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>

    </aside>
  );
}
