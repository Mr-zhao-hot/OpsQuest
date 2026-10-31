"use client";

/* ═══════════════════════════════════════════════════════════════
   Git 工作台 —— git 平台专属的「每一步发生了什么」面板（在学习助手弹窗里展示，宽度充裕）。
   学生每敲一条命令，这里实时回答三个问题：
   ① 这个文件现在在哪一格（工作区 → 暂存区 → 本地仓库 → 远程）
   ② 提交历史长成了什么样（每个提交一个节点，分支/HEAD 就挂在节点上）
   ③ 撞冲突了吗 —— 撞了就整块变红，把 <<<<<<< ======= >>>>>>> 摆出来，
      陪着走完「改 → add → 收尾」三步；不想合了就指给它 --abort 逃生门。
   排版规矩：大字号、大间距、一格一句话 —— 让人「记住原理」，不是看密电码。
   ═══════════════════════════════════════════════════════════════ */

import type { ShellState } from "@/lib/platforms";

interface Props {
  state: ShellState;
  /** 引擎的 focus（"stage" / "local" / "branches"…），用来高亮刚才动过的那一格 */
  focus: string;
  onFillCommand?: (command: string) => void;
}

const BRANCH_COLORS = ["#2456a6", "#a97e22", "#2f7d4f", "#c2453a", "#6b5aa5", "#2b7a78"];

function branchColor(name: string, all: string[]): string {
  const i = all.indexOf(name);
  return BRANCH_COLORS[(i < 0 ? 0 : i) % BRANCH_COLORS.length];
}

function Zone({ active, step, title, hint, children }: { active: boolean; step: string; title: string; hint: string; children: React.ReactNode }) {
  return (
    <div
      className="rounded-xl border-2 p-4 transition-all duration-300"
      style={{
        borderColor: active ? "#2f7d4f" : "var(--lab-border)",
        background: active ? "rgba(47,125,79,.06)" : "var(--lab-panel-2)",
        boxShadow: active ? "0 2px 14px rgba(47,125,79,.14)" : "none",
      }}
    >
      <div className="mb-1 flex items-center gap-2">
        <span className="rounded-md px-1.5 py-0.5 font-mono text-[11px] font-bold" style={{ background: active ? "#2f7d4f" : "var(--lab-panel-3)", color: active ? "#fff" : "var(--lab-dim)" }}>{step}</span>
        <span className="text-[15px] font-bold" style={{ color: "var(--lab-text)" }}>{title}</span>
        {active && <span className="rounded-full bg-[#2f7d4f] px-2 py-0.5 text-[11px] font-bold text-white">← 刚动过</span>}
      </div>
      <div className="mb-2.5 text-[12.5px]" style={{ color: "var(--lab-dim)" }}>{hint}</div>
      <div className="font-mono text-[13.5px] leading-[1.9]">{children}</div>
    </div>
  );
}

function Chip({ children, color = "#7d755f", big = false }: { children: React.ReactNode; color?: string; big?: boolean }) {
  return (
    <span
      className={`shrink-0 rounded-md px-2 py-0.5 font-bold ${big ? "text-[13px]" : "text-[12px]"}`}
      style={{ color, border: `1.5px solid ${color}66`, background: `${color}14` }}
    >
      {children}
    </span>
  );
}

/** 冲突专态：merge / rebase 撞车时占住面板最顶上，红到不能忽视 */
function ConflictCard({ state, onFillCommand }: { state: ShellState; onFillCommand?: (command: string) => void }) {
  const c = state.conflict;
  if (!c) return null;
  const finish = c.kind === "merge" ? "git commit" : "git rebase --continue";
  const finishLabel = c.kind === "merge" ? "填入 git commit →" : "填入 git rebase --continue →";

  return (
    <div
      className="rounded-xl border-2 p-4"
      style={{
        borderColor: c.resolved ? "#2f7d4f" : "#c2453a",
        background: c.resolved ? "rgba(47,125,79,.08)" : "rgba(194,69,58,.07)",
        boxShadow: c.resolved ? "none" : "0 2px 18px rgba(194,69,58,.16)",
      }}
    >
      <div className="mb-2 flex items-center gap-2 text-[17px] font-bold" style={{ color: c.resolved ? "#2f7d4f" : "#c2453a" }}>
        <span>{c.resolved ? "✓" : "⚔"}</span>
        <span>{c.resolved ? "冲突已解决，就差最后一步" : c.kind === "merge" ? "合并冲突！两个分支都改了 " + c.file : "变基冲突！两个分支都改了 " + c.file}</span>
      </div>

      {/* 真机上文件里长这样的冲突标记：上半边是 HEAD，下半边是对方的 */}
      {!c.resolved && (
        <pre className="mb-3 overflow-x-auto rounded-lg p-3 font-mono text-[13.5px] leading-7" style={{ background: "#101418", color: "#e8eef7", border: "1px solid rgba(194,69,58,.4)" }}>
{`<<<<<<< HEAD
（你在 ${state.branch} 上写的这半边）
=======
（${c.theirs} 分支写的另外半边）
>>>>>>> ${c.theirs}`}
        </pre>
      )}

      <div className="space-y-2 text-[14px]" style={{ color: "var(--lab-text)" }}>
        <div className="flex items-center gap-2.5">
          <Chip color="#a97e22" big>第 1 步</Chip>
          <span>打开文件，把两半改成你要的最终样子</span>
          {onFillCommand && !c.resolved && (
            <button className="ml-auto shrink-0 font-bold underline" style={{ color: "#2456a6" }} onClick={() => onFillCommand(`git edit ${c.file}`)}>
              填入 git edit →
            </button>
          )}
        </div>
        <div className="flex items-center gap-2.5">
          <Chip color="#a97e22" big>第 2 步</Chip>
          <span className="font-mono">git add {c.file}</span>
          <span style={{ color: "var(--lab-dim)" }}>← 告诉 Git「我处理完了」</span>
          {onFillCommand && !c.resolved && (
            <button className="ml-auto shrink-0 font-bold underline" style={{ color: "#2456a6" }} onClick={() => onFillCommand(`git add ${c.file}`)}>
              填入 →
            </button>
          )}
        </div>
        <div className="flex items-center gap-2.5">
          <Chip color="#2f7d4f" big>第 3 步</Chip>
          <span className="font-mono">{finish}</span>
          <span style={{ color: "var(--lab-dim)" }}>← {c.kind === "merge" ? "合并正式收尾" : "变基正式收尾"}</span>
          {onFillCommand && c.resolved && (
            <button className="ml-auto shrink-0 font-bold underline" style={{ color: "#2f7d4f" }} onClick={() => onFillCommand(finish)}>
              {finishLabel}
            </button>
          )}
        </div>
      </div>

      {c.kind === "merge" && !c.resolved && onFillCommand && (
        <div className="mt-3 border-t pt-3 text-[13.5px]" style={{ borderColor: "rgba(194,69,58,.25)" }}>
          <span style={{ color: "var(--lab-dim)" }}>不想合了？跑一次：</span>
          <button className="ml-2 font-mono font-bold underline" style={{ color: "#a97e22" }} onClick={() => onFillCommand("git merge --abort")}>
            git merge --abort
          </button>
          <span style={{ color: "var(--lab-dim)" }}> —— 一键回到合并前，什么都没发生过。</span>
        </div>
      )}
    </div>
  );
}

export default function GitWorkbench({ state, focus, onFillCommand }: Props) {
  const tracked = Object.keys(state.files);
  const branches = Object.keys(state.branches);
  const commits = state.commits;
  const headHash = state.branches[state.branch] || null;

  // 每个提交挂在哪些分支引用上（log 里 (HEAD -> main) 那对括号说的就是这件事）
  const refsOf = (hash: string) =>
    branches
      .filter((b) => state.branches[b] === hash)
      .map((b) => (b === state.branch ? `HEAD → ${b}` : b));

  const last = (fragment: string) => focus.includes(fragment);

  return (
    <div className="space-y-4">
      {/* 冲突来了它排第一 —— 这一栏存在的意义就是让学生撞得明白 */}
      {state.conflict && <ConflictCard state={state} onFillCommand={onFillCommand} />}

      {/* ── 四区流：文件现在在哪一格 ── */}
      <div>
        <div className="mb-2 text-[15px] font-bold" style={{ color: "var(--lab-text)" }}>文件的旅程：四个格子</div>
        <div className="mb-3 flex flex-wrap items-center gap-1.5 font-mono text-[12px]" style={{ color: "var(--lab-dim)" }}>
          <span>工作区</span><span>—git add→</span><span>暂存区</span><span>—git commit→</span><span>本地仓库</span><span>—git push→</span><span>远程</span>
        </div>
        <div className="space-y-3">
          <Zone active={last("work") || last("git-edit")} step="①" title="工作区" hint="你正在改的文件 —— 改了但 Git 还没「记账」">
            {tracked.length ? tracked.map((f) => {
              const dirty = state.modified.includes(f);
              return (
                <div key={f} className="lab-diagram-card flex items-center gap-2" style={{ color: dirty ? "#a97e22" : "var(--lab-dim)" }}>
                  {dirty ? <><span className="font-bold">* 已修改</span><span>{f}</span></> : <><span>·</span><span>{f}</span></>}
                </div>
              );
            }) : <div style={{ color: "var(--lab-faint)" }}>(空)</div>}
          </Zone>
          <Zone active={last("stage") || last("git-add")} step="②" title="暂存区" hint="下次 commit 要打包的清单 —— git add 放进来">
            {state.staged.length ? state.staged.map((f) => (
              <div key={f} className="lab-diagram-card font-bold" style={{ color: "#2f7d4f" }}>✓ {f}</div>
            )) : <div style={{ color: "var(--lab-faint)" }}>(空 —— 敲 git add 试试)</div>}
          </Zone>
          <Zone active={last("local") || last("git-commit")} step="③" title="本地仓库" hint="commit 过的快照，永远可以回退到这里">
            {commits.length ? (
              <div className="lab-diagram-card" style={{ color: "var(--lab-text)" }}>
                <span className="font-bold" style={{ color: "#a97e22" }}>最新：</span>
                <span className="font-mono">{commits.at(-1)!.hash.slice(0, 7)}</span> {commits.at(-1)!.message}
              </div>
            ) : <div style={{ color: "var(--lab-faint)" }}>(还没有提交 —— 第一次 git commit 会在这里长出节点)</div>}
          </Zone>
          <Zone active={last("remote") || last("git-push")} step="④" title="远程仓库" hint="git push 之后队友才看得到">
            {state.remote
              ? <div className="lab-diagram-card font-bold" style={{ color: "#2f7d4f" }}>origin → {state.remote}</div>
              : <div style={{ color: "var(--lab-faint)" }}>(未配置 —— 敲 git remote add 试试)</div>}
          </Zone>
        </div>
      </div>

      {/* ── 提交图：每个提交一个节点，分支和 HEAD 就挂在节点上 ── */}
      <div className="border-t-2 pt-4" style={{ borderColor: "var(--lab-border)" }}>
        <div className="mb-1 flex items-center justify-between">
          <span className="text-[15px] font-bold" style={{ color: "var(--lab-text)" }}>提交历史：一条会生长的时间线</span>
          <span className="font-mono text-[12px]" style={{ color: "var(--lab-dim)" }}>{commits.length} 个节点</span>
        </div>
        <p className="mb-3 text-[12.5px]" style={{ color: "var(--lab-dim)" }}>每个圆点是一次 commit；分支名字挂在哪个点上，那个分支就指向哪。</p>
        {commits.length ? (
          <div className="relative pl-1">
            <div className="absolute bottom-3 left-[9px] top-3 w-[3px] rounded" style={{ background: "var(--lab-border)" }} />
            {commits.slice().reverse().slice(0, 10).map((c) => {
              const color = branchColor(c.branch, branches);
              const refs = refsOf(c.hash);
              const isHead = headHash === c.hash;
              const isMerge = c.message.startsWith("Merge branch") || c.message.startsWith("Merge remote");
              return (
                <div key={c.hash} className="lab-diagram-card relative flex items-center gap-3 py-1.5 pl-7">
                  <span
                    className="absolute left-0 top-1/2 h-[18px] w-[18px] -translate-y-1/2 rounded-full"
                    style={{ background: color, boxShadow: isHead ? `0 0 0 4px ${color}33` : "none", border: isHead ? "3px solid #fff" : "none" }}
                  />
                  <span className="shrink-0 font-mono text-[13.5px] font-bold" style={{ color }}>{c.hash.slice(0, 7)}</span>
                  <span className="min-w-0 flex-1 truncate text-[14px]" style={{ color: isHead ? "var(--lab-text)" : "var(--lab-dim)", fontWeight: isHead ? 700 : 400 }}>
                    {isMerge && <span style={{ color: "#a97e22" }}>⑂ 合并 </span>}{c.message}
                  </span>
                  <span className="flex shrink-0 gap-1.5">
                    {isHead && <Chip color="#2f7d4f">HEAD</Chip>}
                    {refs.filter((r) => !r.startsWith("HEAD")).map((r) => (
                      <Chip key={r} color={branchColor(r, branches)}>{r}</Chip>
                    ))}
                  </span>
                </div>
              );
            })}
            {commits.length > 10 && (
              <div className="py-1 pl-7 text-[12px]" style={{ color: "var(--lab-faint)" }}>…更早还有 {commits.length - 10} 个提交</div>
            )}
          </div>
        ) : (
          <div className="rounded-lg p-3 text-[13.5px]" style={{ background: "var(--lab-panel-2)", color: "var(--lab-faint)" }}>
            还没有任何提交 —— git init 之后第一次 git commit，这里会长出第一个圆点。
          </div>
        )}

        {/* 分支清单：星号 = 你站的分支（git branch 输出的顺序） */}
        <div className="mt-3 border-t pt-3" style={{ borderColor: "var(--lab-border)" }}>
          <div className="mb-1.5 text-[12.5px] font-bold" style={{ color: "var(--lab-dim)" }}>分支（* = HEAD 在哪）</div>
          {branches.map((b) => (
            <div key={b} className="flex items-center gap-2.5 font-mono text-[13.5px]">
              <span className="w-4 font-bold" style={{ color: b === state.branch ? "#2f7d4f" : "var(--lab-faint)" }}>{b === state.branch ? "*" : " "}</span>
              <span style={{ color: b === state.branch ? "var(--lab-text)" : "var(--lab-dim)", fontWeight: b === state.branch ? 700 : 400 }}>{b}</span>
              <span style={{ color: "var(--lab-faint)" }}>{String(state.branches[b] || "").slice(0, 7) || "(还没提交)"}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
