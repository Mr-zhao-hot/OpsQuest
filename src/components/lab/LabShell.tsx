"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Confetti from "./Confetti";
import FlagNotesPanel from "./FlagNotesPanel";
import { Flag, FlaskConical, Lock, PlatformIcon, RotateCcw, Target } from "@/components/icons";
import GitWorkbench from "./GitWorkbench";
import LabAssistant, { type AssistantTab } from "./LabAssistant";
import QuestSidebar from "./QuestSidebar";
import SandboxSidebar from "./SandboxSidebar";
import StateDiagram from "./StateDiagram";
import TerminalPane, { type TerminalPaneHandle } from "./TerminalPane";
import type { TimelineItem } from "./types";
import {
  createInitialState,
  executeCommand,
  levelsByPlatform,
  pagerKey,
  pagerSearch,
  platformCatalog,
  seedQuestState,
  submitPassword,
  type ChallengeLevel,
  type PlatformId,
  type ShellLine,
  type ShellState,
} from "@/lib/platforms";
import { findGuideItem } from "@/lib/command-guide";
import { pathToDisplay } from "@/lib/linux-fs";
import { getCommandInfo } from "@/lib/tab-completion";
import { commandNameOf, outcomeAchieved, stepMatchesCommand } from "@/lib/step-match";
import {
  isLevelCompleted,
  loadRevealedHints,
  loadStepProgress,
  PROGRESS_EVENT,
  markHintUsed,
  markLevelCompleted,
  resetLevelProgress,
  saveRevealedHints,
  saveStepProgress,
} from "@/lib/progress";

interface LabShellProps {
  platform: PlatformId;
  mode: "quest" | "sandbox";
  level?: ChallengeLevel;
  onBack?: () => void;
  onNextLevel?: () => void;
  /** 当前训练目标里的关卡（Git 选完目标后传进来；其它平台不传＝整个平台） */
  levelPool?: ChallengeLevel[];
  /** 训练目标的名字，显示在侧栏关卡列表上方 */
  poolLabel?: string;
}

function homeOf(state: ShellState): string {
  const user = state.currentUser || "student";
  return state.users?.[user]?.home || "/home/student";
}

/**
 * 结果断言（outcome）里的相对路径按「学生自己的家目录」展开。
 * 理由：关卡里写的 documents/hello.txt 是站在学生视角写的，即使中途 su 成了 root，
 * 它指的仍是 /home/student 下那一份 —— 用 root 的 /root 去拼会永远判不过（第 17 关 chown 就是这种）。
 */
function outcomeHomeOf(state: ShellState): string {
  const user = state.originalUser || state.currentUser || "student";
  return state.users?.[user]?.home || "/home/student";
}

function buildPrompt(state: ShellState): string {
  // linux 和 deploy 共用同一套提示符推导（deploy 就是一台装好 nginx 的应用服务器，
  // 登录的是 deploy 账号、家目录 /home/deploy）—— 别写死 /home/student，
  // 否则 deploy 平台里提示符永远显示成 /home/student/... 那种不存在的路径
  if (state.platform === "linux" || state.platform === "deploy") {
    const user = state.currentUser || "student";
    const suffix = user === "root" ? "#" : "$";
    return `${user}@ops-lab:${pathToDisplay(state.cwd, homeOf(state))}${suffix}`;
  }
  return platformCatalog[state.platform].prompt;
}

/** 时间线上怎么称呼分页器里的一个键（空格、Enter 这类键直接打出来看不出按了什么） */
const PAGER_KEY_LABEL: Record<string, string> = {
  " ": "空格",
  Enter: "Enter",
  ArrowUp: "↑",
  ArrowDown: "↓",
  PageUp: "PgUp",
  PageDown: "PgDn",
  Escape: "Esc",
};

/** 进度存在 localStorage，用订阅的方式读，避免在 effect 里 setState */
function subscribeProgress(onChange: () => void) {
  window.addEventListener(PROGRESS_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(PROGRESS_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export default function LabShell({ platform, mode, level, onBack, onNextLevel, levelPool, poolLabel }: LabShellProps) {
  const catalog = platformCatalog[platform];
  // 剧情大题（37 关往后）每关有自己的「开场世界」：业务目录、挂载表、入侵痕迹都是种进来的，
  // 所以初始状态必须带上关卡号 —— 换关就是换机器，不是换题。
  const initialState = useMemo(
    () => seedQuestState(createInitialState(platform), platform, level?.id),
    [platform, level?.id],
  );

  const [shellState, setShellState] = useState<ShellState>(initialState);
  const [focus, setFocus] = useState("terminal");
  // 终端就是终端：开场不打印任何横幅，学生看到的第一样东西应该是空的提示符
  const [lines, setLines] = useState<ShellLine[]>([]);

  // 已完成的小任务：直接从 localStorage 派生，刷新 / 中途离开都不会丢
  const completedSnapshot = useSyncExternalStore(
    subscribeProgress,
    () => (mode === "quest" && level ? JSON.stringify(loadStepProgress(platform, level.id)) : "[]"),
    () => "[]",
  );
  const completed = useMemo<string[]>(() => JSON.parse(completedSnapshot), [completedSnapshot]);

  const revealedSnapshot = useSyncExternalStore(
    subscribeProgress,
    () => (mode === "quest" && level ? JSON.stringify(loadRevealedHints(platform, level.id)) : "[]"),
    () => "[]",
  );
  const revealedHints = useMemo<string[]>(() => JSON.parse(revealedSnapshot), [revealedSnapshot]);
  const [timeline, setTimeline] = useState<TimelineItem[]>([]);
  const [shakeToken, setShakeToken] = useState(0);
  const [toast, setToast] = useState<{ title: string; body: string } | null>(null);
  /** vim 会话：open = 编辑器开着（只能 :命令 或 i），insert = 插入模式敲内容 */
  const [vimSession, setVimSession] = useState<"open" | "insert" | null>(null);
  /** 分页器里按了 / 之后正在输搜索词（真正的「分页器开着」看的是 shellState.pagerSession） */
  const [pagerSearchInput, setPagerSearchInput] = useState(false);

  const terminalRef = useRef<TerminalPaneHandle>(null);
  const timelineSeq = useRef(0);
  /** 触发密码输入的原始 su 命令，用于密码通过后的步骤匹配 */
  const pendingSuCommand = useRef<string | null>(null);

  const prompt = buildPrompt(shellState);
  const steps = level?.steps ?? [];
  const currentStep = steps.find((step) => !completed.includes(step.id));
  // 分页器开着的时候键盘归它：view = 只认快捷键，search = 正在输搜索词
  const pagerMode: "view" | "search" | null = shellState.pagerSession
    ? (pagerSearchInput ? "search" : "view")
    : null;
  // 「下一关」只在当前训练目标里走：Git 选了「分支开发」就不该跳到「远程协作」去
  const allLevels = levelPool?.length ? levelPool : levelsByPlatform[platform];
  const isLastLevel = !!level && allLevels[allLevels.length - 1]?.id === level.id;
  // 本关全部步骤做完了吗 —— 右上角「下一关」的解锁条件
  const levelDone = steps.length > 0 && completed.length === steps.length;
  const badges = Array.from(new Set(steps.map((step) => commandNameOf(step.command)).filter(Boolean)));

  // ── 学习助手页签：把「时间线 / 状态图 / Git 图 / 速查」收进右下角那颗可拖动的小方块 ──
  const tools = useMemo(() => {
    const seen = new Set<string>();
    return steps
      .map((step) => commandNameOf(step.command))
      .filter((name) => name && !seen.has(name) && seen.add(name))
      .map((name) => ({ name, item: findGuideItem(platform, name) }));
  }, [steps, platform]);
  const assistantTabs: AssistantTab[] = useMemo(() => {
    const tabs: AssistantTab[] = [
      {
        id: "timeline",
        label: "时间线",
        content: (
          <div className="space-y-2">
            {timeline.length ? timeline.map((item) => (
              <div key={item.id} className={`rounded-lg border p-3 ${item.hit ? "border-neon-green/40 bg-neon-green/5" : "border-border bg-background/40"}`}>
                <div className="font-mono text-[13px]"><b className="text-primary">$</b> <span className="font-semibold">{item.command}</span></div>
                <div className="mt-1 text-[13.5px] text-muted-foreground">{item.effect}</div>
              </div>
            )) : <div className="text-[13.5px] text-muted-foreground">每敲一条命令，这里都会记录它真正改变了什么…</div>}
          </div>
        ),
      },
      {
        id: "state",
        label: "状态图",
        content: <StateDiagram state={shellState} focus={focus} platform={platform} />,
      },
    ];
    if (platform === "git") {
      tabs.unshift({
        id: "git",
        label: "Git 图",
        content: <GitWorkbench state={shellState} focus={focus} onFillCommand={(command) => terminalRef.current?.fill(command)} />,
      });
    }
    tabs.push({
      id: "notes",
      label: "参数笔记",
      content: <FlagNotesPanel platform={platform} commands={steps.map((step) => step.command)} />,
    });
    tabs.push({
      id: "cheats",
      label: "命令速查",
      content: (
        <div className="space-y-2">
          {tools.map(({ name, item }) => (
            <div key={name} className="rounded-lg border border-border bg-background/40 p-3">
              <div className="font-mono text-[13px] font-bold text-primary">$ {item?.cmd || name}</div>
              <div className="mt-1 text-[13.5px] text-muted-foreground">{item?.desc || getCommandInfo(name, platform) || ""}</div>
              {item?.example && <div className="mt-1 font-mono text-[12.5px] text-muted-foreground">例：{item.example}</div>}
            </div>
          ))}
          {!tools.length && <div className="text-[13.5px] text-muted-foreground">沙盒模式没有关卡任务，用搜索式手册（左侧）查命令。</div>}
        </div>
      ),
    });
    return tabs;
  }, [platform, shellState, focus, timeline, tools]);

  useEffect(() => {
    terminalRef.current?.focus();
  }, []);

  // 已经通关的关卡再进来就是「重练」，把上次的记录清掉，从第一步重新开始
  const levelId = level?.id;
  useEffect(() => {
    if (mode !== "quest" || levelId === undefined) return;
    if (isLevelCompleted(platform, levelId)) resetLevelProgress(platform, levelId);
  }, [mode, platform, levelId]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(timer);
  }, [toast]);

  const pushTimeline = (item: Omit<TimelineItem, "id" | "time">) => {
    timelineSeq.current += 1;
    const entry: TimelineItem = {
      ...item,
      id: timelineSeq.current,
      time: new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
    };
    setTimeline((prev) => [entry, ...prev].slice(0, 40));
  };

  /**
   * 这一步是不是达成了某个未完成任务（不要求按顺序，做到哪条算哪条）。
   * 「判题只有这一份」：敲命令、su 输密码、按分页器快捷键，三条路都从这里过 ——
   * 不然分页器那套键盘迟早和命令行那套判得不一样。
   * 命令/按键本身报错就绝不能算过关：命令名对得上但路径错了，真机什么都没做成。
   * 例外是标了 expectError 的步骤（故意撞墙那一类）：它们要的就是那句 Permission denied /
   * bad day-of-week，报错反而是「做对了」的证据 —— 只对这类步骤放行报错闸门。
   */
  const findHitStep = (
    before: ShellState,
    res: { state: ShellState; lines: ShellLine[]; action: string },
    typedCommand: string,
  ) => {
    const failed = res.lines.some((line) => line.tone === "error") || res.action === "error";
    // su 要等密码通过才算完成，所以这里先不判定
    if (mode !== "quest" || res.state.pendingAuth) return undefined;
    // 判题规则：步骤带 outcome（结果断言）时**只看结果** ——
    // `less` 代替 `cat`、`start` 代替 `restart`、`ll` 代替 `ls -l` 都算做到；
    // 顺序不对、少了前置步骤时结果自然不成立，也不会被「命令敲对了」蒙过去。
    // 只有结果无法观察的步骤（vim、cd -、rm -f 一个不存在的文件）才退回命令匹配。
    // 判定时把「学生敲这条命令时所在的目录」一起带进去：先 cd 进去再干活，
    // 和站在外面带路径干活，摸到的是同一个文件，都算做到。
    return steps.find((step) => {
      if (completed.includes(step.id)) return false;
      // 参考命令报错的步骤照旧只看结果；其它步骤一旦报错就不给过关
      if (failed && !step.expectError) return false;
      return step.outcome
        ? outcomeAchieved(step, before, res.state, res.lines, outcomeHomeOf(before))
        : stepMatchesCommand(step, typedCommand, homeOf(before), before.cwd);
    });
  };

  const handleCommand = (command: string) => {
    // 分页器开着的时候命令行不可用（界面那边输入框已经只读了，这里是第二道闸）
    if (shellState.pagerSession) return;
    const trimmed = command.trim();
    // vim 开着的时候，键盘属于 vim 而不是 shell：i/a/o 进插入模式，别的命令都是 E492
    if (vimSession === "open" && ["i", "a", "o", "I", "A", "O"].includes(trimmed)) {
      setLines((prev) => [...prev, { text: trimmed, tone: "normal" }]);
      setVimSession("insert");
      return;
    }
    if (vimSession && !trimmed.startsWith(":")) {
      setLines((prev) => [...prev, { text: trimmed, tone: "normal" }, { text: `E492: Not an editor command: ${trimmed}`, tone: "error" }]);
      setShakeToken((prev) => prev + 1);
      return;
    }
    const echoed: ShellLine = { text: command, tone: "normal", prompt };
    const outcome = executeCommand(platform, command, shellState);
    const failed = outcome.lines.some((line) => line.tone === "error");

    setShellState(outcome.state);
    setFocus(outcome.focus);
    // vim 打开/保存/退出要同步编辑会话（:w 只写盘不退出，vim 还开着；
    // crontab -e 也是 vim，:wq 装完计划表要把编辑会话关掉）
    if (outcome.action === "vim") setVimSession("open");
    else if (outcome.action === "vim-save" || outcome.action === "vim-quit" || outcome.action === "crontab-install") setVimSession(null);

    // 找出这一步是否达成了某个未完成任务
    const awaitingPassword = !!outcome.state.pendingAuth;
    const hitStep = findHitStep(shellState, outcome, command);

    const extra: ShellLine[] = [echoed, ...outcome.lines];

    // 终端里不再插入「✓ 任务名 + 中文讲解」和「别急，先读一遍报错」这类话术：
    // 敲错就是一句英文报错，通关反馈走右侧时间线和右上角弹窗。
    if (failed && !hitStep) setShakeToken((prev) => prev + 1);

    setLines((prev) => [...prev, ...extra]);
    pushTimeline({ command, effect: outcome.effect || "命令执行完毕", focus: outcome.focus, hit: !!hitStep });

    if (awaitingPassword) {
      // 记住这次 su 的写法，密码通过后要按同一条命令去匹配关卡步骤
      pendingSuCommand.current = command;
    }

    if (hitStep) awardStep(hitStep);
  };

  /** vim 插入模式里按 Enter：这一行追加进缓冲区（shellState.vimBuffer），:wq 时真实写进文件 */
  const handleVimLine = (text: string) => {
    setShellState((prev) => ({ ...prev, vimBuffer: prev.vimBuffer ? `${prev.vimBuffer}\n${text}` : text }));
    setLines((prev) => [...prev, { text, tone: "normal" }]);
  };

  /** vim 插入模式里按 Esc：没回车的那半行也一起收进去（真机 Esc 前敲的字都在），回到 vim 普通模式 */
  const handleVimEscape = (pendingLine: string) => {
    if (pendingLine) {
      setShellState((prev) => ({ ...prev, vimBuffer: prev.vimBuffer ? `${prev.vimBuffer}\n${pendingLine}` : pendingLine }));
      setLines((prev) => [...prev, { text: pendingLine, tone: "normal" }]);
    }
    // 终端里只打英文（和真机一样）：这句是 vim 自己会说的话，不是教学话术
    setLines((prev) => [...prev, { text: "-- INSERT -- (Esc to leave insert mode, then :wq to save and quit, :q! to discard)", tone: "info" }]);
    setVimSession("open");
  };

  /** 分页器里按下一个键 —— 这些键不经过命令行，但落状态、判题、时间线跟敲命令一模一样 */
  const handlePagerKey = (key: string) => {
    if (!shellState.pagerSession) return;
    const res = pagerKey(shellState, key);
    // 键盘的归属跟着引擎的 action 走：/ 进搜索态，q 退出就还给 shell
    if (res.action === "pager-search") setPagerSearchInput(true);
    else if (res.action === "pager-quit" || res.action === "pager-none") setPagerSearchInput(false);
    const hitStep = findHitStep(shellState, res, key);
    setShellState(res.state);
    setFocus(res.focus);
    setLines((prev) => [...prev, ...res.lines]);
    pushTimeline({
      command: `${shellState.pagerSession.cmd} · ${PAGER_KEY_LABEL[key] || key}`,
      effect: res.effect || "分页器按键",
      focus: res.focus,
      hit: !!hitStep,
    });
    if (hitStep) awardStep(hitStep);
  };

  /** 搜索态回车：/ 后面那串词交给分页器去找（空词 = 重复上一次搜索，真机就是这么设计的） */
  const handlePagerSearch = (pattern: string) => {
    setPagerSearchInput(false);
    const res = pagerSearch(shellState, pattern);
    const hitStep = findHitStep(shellState, res, `/${pattern}`);
    setShellState(res.state);
    setFocus(res.focus);
    setLines((prev) => [...prev, ...res.lines]);
    pushTimeline({ command: `/${pattern}`, effect: res.effect || "分页器搜索", focus: res.focus, hit: !!hitStep });
    if (hitStep) awardStep(hitStep);
    terminalRef.current?.focus();
  };

  /** 搜索态按 Esc：撤销这次输入，画面不动（真机也是静悄悄回到原样） */
  const handlePagerSearchCancel = () => setPagerSearchInput(false);

  const awardStep = (hitStep: (typeof steps)[number]) => {
    const nextCompleted = [...completed, hitStep.id];
    saveStepProgress(platform, level!.id, nextCompleted);
    if (steps.length > 0 && nextCompleted.length === steps.length) {
      markLevelCompleted(platform, level!.id);
      // 通关不再弹窗盖住终端：右上角「下一关」亮起来，再给一句不打断操作的提示
      setToast({
        title: `🎉 通关！「${level?.title}」`,
        body: `敲出 ${steps.length} 条命令 · 掌握 ${badges.length} 个工具${
          revealedHints.length > 0 ? ` · 其中 ${revealedHints.length} 步看了提示` : " · 全程没看提示"
        } —— 右上角「下一关」已经亮了`,
      });
    } else {
      setToast({ title: "任务完成 ✓", body: `${hitStep.title} —— 继续下一步` });
    }
  };

  /** su 输入密码后提交：密码对就完成切换，这一步也才算达成 */
  const handlePassword = (password: string) => {
    const target = shellState.pendingAuth?.target || "root";
    const masked: ShellLine = { text: "*".repeat(Math.max(6, password.length)), tone: "normal", prompt: "Password:" };
    const outcome = submitPassword(shellState, password);
    const success = !outcome.lines.some((line) => line.tone === "error");

    setShellState(outcome.state);
    setFocus(outcome.focus);

    // 判定规则和 handleCommand 一致：带 outcome 的步骤只看结果（身份真的换成 root 了没有）
    const hitStep = success
      ? findHitStep(shellState, outcome, pendingSuCommand.current || `su ${target}`)
      : undefined;

    const extra: ShellLine[] = [masked, ...outcome.lines];
    if (!success && !hitStep) setShakeToken((prev) => prev + 1);

    setLines((prev) => [...prev, ...extra]);
    pushTimeline({
      command: `Password: ${"*".repeat(Math.max(6, password.length))}`,
      effect: outcome.effect || "认证结束",
      focus: outcome.focus,
      hit: !!hitStep,
    });

    if (hitStep) awardStep(hitStep);
  };

  const handlePasswordCancel = () => {
    setShellState({ ...shellState, pendingAuth: null });
    // 真机上 Ctrl+C 中断密码输入只会回一个 ^C，不会解释发生了什么
    setLines((prev) => [...prev, { text: "Password: ^C", tone: "normal" }]);
    terminalRef.current?.focus();
  };

  const handleHint = () => {
    if (!currentStep) return;
    const firstTime = !revealedHints.includes(currentStep.id);
    if (firstTime) {
      saveRevealedHints(platform, level!.id, [...revealedHints, currentStep.id]);
      markHintUsed(platform);
    }
    // 提示不再写进终端（那里只能有命令和真实输出），改在左侧任务卡里常驻显示
  };

  const handleReset = () => {
    // 还原环境要还原到「这一关的开场世界」：清掉学生动过的痕迹，
    // 但业务目录、挂载表、日志里的入侵记录得原样回来，否则剧情接不上
    setShellState(seedQuestState(createInitialState(platform), platform, level?.id));
    setLines([]);
    setFocus("terminal");
    pendingSuCommand.current = null;
    setVimSession(null);
    setPagerSearchInput(false);
    terminalRef.current?.focus();
  };

  return (
    <div className="lab-root lab-shell">
      {levelDone && <Confetti />}

      {/* ── 顶部控制栏 ── */}
      <div className="lab-topbar">
        <button className="lab-btn" onClick={onBack}>← 返回地图</button>
        <PlatformIcon platform={platform} size={16} className="text-[var(--lab-cyan)]" />
        <span style={{ fontSize: 13, color: "var(--lab-dim)" }}>{catalog.name}</span>
        {poolLabel && <span className="lab-chip flex items-center gap-1.5"><Target size={12} />{poolLabel}</span>}
        <span className="lab-chip flex items-center gap-1.5">
          {mode === "quest" ? <Target size={12} /> : <FlaskConical size={12} />}
          {mode === "quest" ? "闯关模式" : "自由沙盒"}
        </span>
        {mode === "quest" && level && (
          <span className="lab-chip">
            MISSION {String(level.id).padStart(2, "0")} · {level.title} · 进度 <b>{completed.length}/{steps.length}</b>
          </span>
        )}
        <div style={{ flex: 1 }} />
        <button className="lab-btn flex items-center gap-1.5" onClick={handleReset}><RotateCcw size={12} />还原环境</button>
        {/* 右上角通关出口：本关没做完时锁住，全部做完才亮起来（不再用弹窗盖住终端） */}
        {mode === "quest" && level && (
          isLastLevel ? (
            <span className="lab-chip flex items-center gap-1.5"><Flag size={12} />这是本目标的最后一关</span>
          ) : (
            <button
              className={`lab-btn-next${levelDone ? " is-ready" : ""}`}
              disabled={!levelDone}
              title={levelDone ? "进入下一关" : "本关任务全部做完才能进入下一关"}
              onClick={() => onNextLevel?.()}
            >
              {levelDone ? "下一关 →" : <span className="flex items-center gap-1.5"><Lock size={12} />下一关</span>}
            </button>
          )
        )}
      </div>

      {/* Toast 挂在顶栏正下方：不再用 fixed 压在右上角，免得盖住「下一关」点不到 */}
      <div className="lab-toast-slot">
        {toast && (
          <div className="lab-toast"><b>{toast.title}</b>{toast.body}</div>
        )}
      </div>

      {/* ── 主体 ── */}
      <div className="lab-body">
        {mode === "quest" && level ? (
          <QuestSidebar
            level={level}
            platform={platform}
            completed={completed}
            revealedHints={revealedHints}
            onRevealHint={handleHint}
            onFillCommand={(command) => terminalRef.current?.fill(command)}
          />
        ) : (
          <SandboxSidebar
            platform={platform}
            onReset={handleReset}
            onFillCommand={(command) => terminalRef.current?.fill(command)}
          />
        )}

        <div className="lab-main">
          <TerminalPane
            ref={terminalRef}
            platform={platform}
            title={`${prompt.replace(/[$#]$/, "")} · ${mode === "quest" && level ? `mission ${String(level.id).padStart(2, "0")}` : "sandbox"}`}
            prompt={`${prompt} `}
            lines={lines}
            shellState={shellState}
            shakeToken={shakeToken}
            onCommand={handleCommand}
            awaitingPassword={shellState.pendingAuth ? { target: shellState.pendingAuth.target } : null}
            onPassword={handlePassword}
            onPasswordCancel={handlePasswordCancel}
            vimMode={vimSession}
            onVimLine={handleVimLine}
            onVimEscape={handleVimEscape}
            pagerMode={pagerMode}
            pagerPrompt={pagerMode === "search" ? "/" : shellState.pagerSession?.cmd === "more" ? "--More--" : ":"}
            pagerHint={pagerMode === "search"
              ? "输入要找的内容 · Enter 开始搜索 · Esc 取消"
              : shellState.pagerSession?.cmd === "more"
                ? "分页器 more 已打开 · 空格/z 翻页 · b 回翻 · j/Enter 一行 · d 半屏 · / 搜索 · n 下一个 · = 行号 · h 帮助 · q 退出　（more 没有 k / g / G，按了没反应）"
                : "分页器 less 已打开 · 空格/f 翻页 · b 回翻 · j/k 一行 · g 首行 · G 末尾 · / 搜索 · n/N 命中 · h 帮助 · q 退出"}
            pagerKeyList={shellState.pagerSession?.cmd === "more"
              // more 不认 k / g / G，这份表不能照抄 less —— 抄了就是在教错
              ? "space / b / j / Enter / d / = / /pattern / n / q"
              : "space / b / j / k / g / G / /pattern / n / q"}
            onPagerKey={handlePagerKey}
            onPagerSearch={handlePagerSearch}
            onPagerSearchCancel={handlePagerSearchCancel}
            onHint={mode === "quest" && level ? handleHint : undefined}
            hintUsed={!!currentStep && revealedHints.includes(currentStep.id)}
            footerNote={undefined}
            opsCount={timeline.length}
          />
        </div>

      </div>

      {/* 学习助手：时间线 / 状态图 / Git 图 / 速查全在这颗可拖动的小方块里 */}
      <LabAssistant tabs={assistantTabs} defaultTab={platform === "git" ? "git" : "state"} />
    </div>
  );
}
