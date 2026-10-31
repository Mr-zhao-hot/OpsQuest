"use client";

import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { commandsStartingWith, completePath, longestCommonPrefix, suggestSimilar } from "@/lib/tab-completion";
import { getNode, resolvePath } from "@/lib/linux-fs";
import type { PlatformId, ShellLine, ShellState } from "@/lib/platforms";

const TONE_CLASS: Record<string, string> = {
  normal: "lab-t-normal",
  success: "lab-t-success",
  error: "lab-t-error",
  // 内容本身像错误的行（grep 到的 error 日志、合并冲突）：一样红字，但不属于「命令敲错了」
  alert: "lab-t-error",
  warn: "lab-t-warn",
  info: "lab-t-info",
};

/** Tab 补全的候选，显示在输入行上方（就相当于 bash 把候选铺在提示符上面） */
type Candidate = { name: string; desc?: string };

export type TerminalPaneHandle = {
  focus: () => void;
  /** 把命令填进输入框（不执行），让学生自己按回车 */
  fill: (command: string) => void;
};

interface Props {
  platform: PlatformId;
  title: string;
  prompt: string;
  lines: ShellLine[];
  shellState: ShellState;
  /** 每失败一次 +1，用于触发抖动 */
  shakeToken: number;
  onCommand: (command: string) => void;
  /** 非空时终端进入「等密码」模式：输入被掩码，回车提交 */
  awaitingPassword?: { target: string } | null;
  onPassword?: (password: string) => void;
  onPasswordCancel?: () => void;
  /** vim 打开中："open" = 普通模式（只能敲 :命令 或 i 进入插入），"insert" = 插入模式（Enter 入缓冲、Esc 结束） */
  vimMode?: "open" | "insert" | null;
  /** 插入模式里按 Enter：这一行进 vim 缓冲区 */
  onVimLine?: (text: string) => void;
  /** 插入模式里按 Esc：还没回车的那半行也一并收进去，结束插入 */
  onVimEscape?: (pendingLine: string) => void;
  /**
   * 分页器打开中："view" = 键盘归 less/more（只有快捷键，输入框只读），
   * "search" = 按了 / 之后，正在输入搜索词（Enter 提交 / Esc 取消）
   */
  pagerMode?: "view" | "search" | null;
  /** 分页器的提示符：less 是 ":"，more 是 "--More--" */
  pagerPrompt?: string;
  /** 脚注里那份快捷键表（less 和 more 认的键不一样，由上层决定写哪一份） */
  pagerHint?: string;
  /** 输入框占位里那份「短版」快捷键表，同样按 less / more 分开（more 少了 k/g/G，不能写错） */
  pagerKeyList?: string;
  /** view 态每按一个键就送进引擎（空格、b、G、q…；Ctrl 组合键带 ctrl+ 前缀） */
  onPagerKey?: (key: string) => void;
  /** search 态回车：/ 后面那串词 */
  onPagerSearch?: (pattern: string) => void;
  /** search 态 Esc */
  onPagerSearchCancel?: () => void;
  onHint?: () => void;
  hintLabel?: string;
  /** 已经用过提示，按钮变成另一种颜色 */
  hintUsed?: boolean;
  footerNote?: string;
  opsCount: number;
}

const TerminalPane = forwardRef<TerminalPaneHandle, Props>(function TerminalPane(
  {
    platform, title, prompt, lines, shellState, shakeToken, onCommand,
    awaitingPassword, onPassword, onPasswordCancel, vimMode, onVimLine, onVimEscape,
    pagerMode, pagerPrompt = ":", pagerHint, pagerKeyList, onPagerKey, onPagerSearch, onPagerSearchCancel,
    onHint, hintLabel = "💡 提示我", hintUsed, footerNote, opsCount,
  },
  ref,
) {
  const [input, setInput] = useState("");
  const [history, setHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [candidates, setCandidates] = useState<Candidate[] | null>(null);
  const [shaking, setShaking] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const passwordMode = !!awaitingPassword;

  // 敲错命令名时给个建议：真机 Ubuntu 的 command-not-found 会把类似的名字列出来。
  // 这句提示不进终端输出流（那里只该有命令和它真实的输出），只显示在底栏。
  const typoSuggestion = useMemo(() => {
    const last = lines[lines.length - 1];
    const hit = last && /^bash: (\S+): command not found$/.exec(last.text);
    return hit ? suggestSimilar(hit[1], platform) : null;
  }, [lines, platform]);

  useImperativeHandle(ref, () => ({
    focus: () => inputRef.current?.focus(),
    fill: (command: string) => {
      setInput(command);
      setCandidates(null);
      inputRef.current?.focus();
    },
  }), []);

  useEffect(() => { inputRef.current?.focus(); }, []);
  useEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
  }, [lines]);

  useEffect(() => {
    if (!shakeToken) return;
    setShaking(true);
    const timer = setTimeout(() => setShaking(false), 380);
    return () => clearTimeout(timer);
  }, [shakeToken]);

  const submit = useCallback(() => {
    const command = input.trim();
    if (passwordMode) return; // 密码模式走 submitPassword
    if (pagerMode) return; // 分页器开着时命令行不可用：键盘归 less/more
    if (!command) return;
    setInput("");
    setCandidates(null);
    setHistory((prev) => [...prev, command]);
    setHistoryIndex(-1);
    onCommand(command);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [input, onCommand, passwordMode, pagerMode]);

  const submitPassword = useCallback(() => {
    const value = input;
    setInput("");
    setCandidates(null);
    onPassword?.(value);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [input, onPassword]);

  /** 搜索态回车：/ 后面那串词交给引擎去搜 */
  const submitPagerSearch = useCallback(() => {
    const value = input;
    setInput("");
    onPagerSearch?.(value);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [input, onPagerSearch]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    // 分页器 view 态：这里没有「命令行」了 —— 每个按键都是 less/more 的命令，原样送进引擎。
    // Ctrl+C 这类组合键要带上 ctrl+ 前缀，否则引擎分不清「按 c」和「按 Ctrl+C」。
    if (pagerMode === "view") {
      event.preventDefault();
      const combo = event.ctrlKey && event.key.length === 1 ? `ctrl+${event.key.toLowerCase()}` : event.key;
      onPagerKey?.(combo);
      return;
    }
    // 分页器 search 态：搜索词要能编辑，只有 Enter / Esc 是特殊键（真机就是这样）
    if (pagerMode === "search") {
      if (event.key === "Enter") { event.preventDefault(); submitPagerSearch(); return; }
      if (event.key === "Escape") {
        event.preventDefault();
        setInput("");
        onPagerSearchCancel?.();
        return;
      }
      return;
    }
    if (passwordMode) {
      if (event.key === "Enter") { event.preventDefault(); submitPassword(); return; }
      if (event.key === "Escape" || (event.key === "c" && event.ctrlKey)) {
        event.preventDefault();
        setInput("");
        onPasswordCancel?.();
      }
      return;
    }
    // vim 插入模式：Enter = 把这一行收进缓冲区并换行，Esc = 结束插入；没有历史和补全
    if (vimMode === "insert") {
      if (event.key === "Enter") {
        event.preventDefault();
        const value = input;
        setInput("");
        onVimLine?.(value);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        const value = input;
        setInput("");
        onVimEscape?.(value);
        return;
      }
      return; // 其余按键交给 input 自己编辑（ArrowUp 之类也不再翻历史）
    }
    if (event.key === "Enter") { event.preventDefault(); submit(); return; }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!history.length) return;
      const next = historyIndex < 0 ? history.length - 1 : Math.max(0, historyIndex - 1);
      setHistoryIndex(next);
      setInput(history[next]);
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (historyIndex < 0) return;
      const next = historyIndex + 1;
      if (next >= history.length) { setHistoryIndex(-1); setInput(""); }
      else { setHistoryIndex(next); setInput(history[next]); }
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      const parts = input.split(/\s+/);

      // 命令名：候选唯一就直接补上，多个就先补到公共前缀，再按一次才铺候选（真机 bash 的两阶段）。
      // git / docker 的命令本身带空格（git commit -m），所以整串前缀先去表里找一遍，
      // 找不到再按路径补全 —— 真机 git-bash 也是先补 git 子命令。
      const typed = input.trimEnd();
      if (typed) {
        const infos = commandsStartingWith(typed, platform);
        if (infos.length === 1) { setInput(`${infos[0].name} `); setCandidates(null); return; }
        if (infos.length > 1) {
          const common = longestCommonPrefix(infos.map((info) => info.name));
          if (common.length > typed.length) { setInput(common); setCandidates(null); return; }
          setCandidates(infos.map((info) => ({ name: info.name, desc: info.desc })));
          return;
        }
      }
      if (parts.length <= 1) { setCandidates(null); return; }

      // 参数：路径补全，同样是两阶段
      const prefix = parts[parts.length - 1];
      const home = shellState.users?.[shellState.currentUser || "student"]?.home || "/home/student";
      const hits = completePath(
        prefix,
        shellState.cwd,
        home,
        (path: string) => (shellState.linuxFs ? getNode(shellState.linuxFs, path) : null),
        (cwd: string, target: string, h: string) => resolvePath(cwd, target, h),
      );
      if (!hits.length) { setCandidates(null); return; }
      if (hits.length === 1) { parts[parts.length - 1] = hits[0]; setInput(parts.join(" ")); setCandidates(null); return; }
      const common = longestCommonPrefix(hits);
      if (common.length > prefix.length) {
        parts[parts.length - 1] = common;
        setInput(parts.join(" "));
        setCandidates(null);
        return;
      }
      setCandidates(hits.map((name) => ({ name })));
    }
  };

  return (
    <section className={`lab-terminal ${shaking ? "lab-shake" : ""}`}>
      <div className="lab-term-bar">
        <span className="lab-dot" style={{ background: "#ff5f57" }} />
        <span className="lab-dot" style={{ background: "#febc2e" }} />
        <span className="lab-dot" style={{ background: "#28c840" }} />
          <span className="lab-term-title">{title} — {platform === "windows" ? "powershell" : platform === "git" ? "git-bash" : platform === "deploy" ? "bash · ops-lab-web01" : "bash"}</span>
        {onHint && (
          <button
            className="lab-btn-hint"
            style={hintUsed ? { color: "var(--lab-dim)", background: "transparent", borderColor: "var(--lab-border)" } : undefined}
            onClick={onHint}
          >
            {hintLabel}
          </button>
        )}
      </div>

      <div className="lab-term-body" ref={bodyRef} onClick={() => inputRef.current?.focus()}>
        {lines.map((line, index) => (
          <div key={`${index}-${line.text.slice(0, 24)}`} className={`lab-line ${TONE_CLASS[line.tone || "normal"]}`}>
            {line.prompt
              ? <>
                  <span className="lab-prompt">{line.prompt}</span>
                  <span className="lab-cmd"> {line.text}</span>
                </>
              : (line.text || "\u00a0")}
          </div>
        ))}

        {candidates && (
          <div className="lab-completion">
            <div className="lab-completion-title">possible completions:</div>
            {candidates.map((item) => (
              <div key={item.name}>
                <span className="nm">{item.name}</span>
                {item.desc ? <span className="ds">{item.desc}</span> : null}
              </div>
            ))}
          </div>
        )}

        <div className="lab-input-row">
          <span className="lab-prompt" style={passwordMode ? { color: "var(--lab-yellow, #febc2e)" } : undefined}>
            {passwordMode ? "Password:" : pagerMode ? pagerPrompt : prompt}
          </span>
          {vimMode === "insert" && <span className="lab-vim-insert-badge">-- INSERT --</span>}
          <input
            ref={inputRef}
            className="lab-input"
            type={passwordMode ? "password" : "text"}
            value={input}
            onChange={(event) => { setInput(event.target.value); setCandidates(null); }}
            onKeyDown={handleKeyDown}
            readOnly={pagerMode === "view"}
            spellCheck={false}
            autoComplete="off"
            placeholder={passwordMode
              ? `Password for ${awaitingPassword?.target} (offline demo password: linuxquest) · Esc to cancel`
              : vimMode === "insert"
                ? "typing text into the file… Enter = new line · Esc = stop inserting"
                : vimMode === "open"
                  ? "vim: i to insert · :wq save & quit · :q! discard"
                  : pagerMode === "view"
                    ? `pager keys only — no Enter needed (${pagerKeyList || "space / b / j / k / g / G / /pattern / n / q"})`
                    : pagerMode === "search"
                      ? "search pattern, Enter to jump (Esc to cancel)"
                      : "Type a command and press Enter…"}
          />
        </div>
      </div>

      <div className="lab-term-foot">
        <span>
          {passwordMode
            ? "🔒 input hidden · Esc to cancel"
            : pagerMode === "view"
              ? pagerHint || "分页器已打开 · 空格 翻页 · b 回翻 · / 搜索 · n 下一个 · q 退出"
              : pagerMode === "search"
                ? "输入要找的内容 · Enter 开始搜索 · Esc 取消"
                : vimMode === "insert"
                  ? "vim 插入模式 · Enter 换行 · Esc 结束输入（之后 :wq 保存）"
                  : vimMode === "open"
                    ? "vim 已打开 · i 输入内容 · :wq 保存退出 · :q! 放弃"
                    : typoSuggestion
                      ? <>command not found — did you mean <b style={{ color: "var(--lab-cyan)" }}>{typoSuggestion}</b>? (Tab to complete)</>
                      : "↑↓ history · Tab completion · Enter to run"}
        </span>
        <span style={{ display: "flex", gap: 10, alignItems: "center" }}>
          {(platform === "linux" || platform === "deploy") && (
            <span style={{ color: "var(--lab-dim, #6b7c93)", fontSize: 11.5 }}>
              🔒 Offline demo password: linuxquest (not a real system password)
            </span>
          )}
          <span>{footerNote ? `${footerNote} · ` : ""}{opsCount} ops</span>
        </span>
      </div>
    </section>
  );
});

export default TerminalPane;
