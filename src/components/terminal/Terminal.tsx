"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

// 类型定义
interface TerminalLine {
  id: string;
  content: string;
  type: "command" | "output" | "success" | "error" | "info" | "warn";
}

interface VirtualFile {
  name: string;
  type: "file" | "directory";
  content?: string;
  children?: VirtualFile[];
  permissions: string;
  owner: string;
  size: number;
  modified: Date;
}

interface TerminalState {
  currentPath: string;
  user: string;
  hostname: string;
  history: string[];
  historyIndex: number;
  fileSystem: VirtualFile;
  lines: TerminalLine[];
}

interface Task {
  id: string;
  description: string;
  command: string;
  hint: string;
  completed: boolean;
  check: (output: string, command: string) => boolean;
}

interface TerminalProps {
  initialTasks?: Task[];
  onTaskComplete?: (taskId: string) => void;
  onAllTasksComplete?: () => void;
  readOnly?: boolean;
  showTasks?: boolean;
}

// 创建虚拟文件系统
const createFileSystem = (): VirtualFile => ({
  name: "/",
  type: "directory",
  permissions: "drwxr-xr-x",
  owner: "root",
  size: 4096,
  modified: new Date(),
  children: [
    {
      name: "home",
      type: "directory",
      permissions: "drwxr-xr-x",
      owner: "root",
      size: 4096,
      modified: new Date(),
      children: [
        {
          name: "user",
          type: "directory",
          permissions: "drwxr-xr-x",
          owner: "user",
          size: 4096,
          modified: new Date(),
          children: [
            {
              name: "documents",
              type: "directory",
              permissions: "drwxr-xr-x",
              owner: "user",
              size: 4096,
              modified: new Date(),
              children: [
                {
                  name: "hello.txt",
                  type: "file",
                  content: "Hello, Linux! 🐧\n欢迎来到小企鹅的课堂！",
                  permissions: "-rw-r--r--",
                  owner: "user",
                  size: 50,
                  modified: new Date(),
                },
                {
                  name: "notes.txt",
                  type: "file",
                  content: "学习笔记：\n1. pwd - 显示当前目录\n2. ls - 列出文件\n3. cd - 切换目录",
                  permissions: "-rw-r--r--",
                  owner: "user",
                  size: 85,
                  modified: new Date(),
                },
              ],
            },
            {
              name: "downloads",
              type: "directory",
              permissions: "drwxr-xr-x",
              owner: "user",
              size: 4096,
              modified: new Date(),
              children: [
                {
                  name: "example.sh",
                  type: "file",
                  content: "#!/bin/bash\necho 'Hello from script!'",
                  permissions: "-rwxr-xr-x",
                  owner: "user",
                  size: 35,
                  modified: new Date(),
                },
              ],
            },
            {
              name: ".bashrc",
              type: "file",
              content: "# ~/.bashrc\nexport PS1='\\u@\\h:\\w\\$ '\nalias ll='ls -la'",
              permissions: "-rw-r--r--",
              owner: "user",
              size: 60,
              modified: new Date(),
            },
          ],
        },
      ],
    },
    {
      name: "etc",
      type: "directory",
      permissions: "drwxr-xr-x",
      owner: "root",
      size: 4096,
      modified: new Date(),
      children: [
        {
          name: "hostname",
          type: "file",
          content: "linux-teaching",
          permissions: "-rw-r--r--",
          owner: "root",
          size: 15,
          modified: new Date(),
        },
      ],
    },
    {
      name: "var",
      type: "directory",
      permissions: "drwxr-xr-x",
      owner: "root",
      size: 4096,
      modified: new Date(),
      children: [
        {
          name: "log",
          type: "directory",
          permissions: "drwxr-xr-x",
          owner: "root",
          size: 4096,
          modified: new Date(),
          children: [
            {
              name: "syslog",
              type: "file",
              content: "Sep 10 10:00:00 linux kernel: [    0.000000] Linux version 5.15.0\nSep 10 10:00:01 linux systemd: Started Session 1 of User user",
              permissions: "-rw-r-----",
              owner: "root",
              size: 120,
              modified: new Date(),
            },
          ],
        },
      ],
    },
  ],
});

// 辅助函数
const generateId = () => Math.random().toString(36).substr(2, 9);

const getPrompt = (state: TerminalState) =>
  `${state.user}@${state.hostname}:${state.currentPath}$ `;

const resolvePath = (currentPath: string, targetPath: string): string => {
  if (targetPath.startsWith("/")) return targetPath;
  const parts = currentPath.split("/").filter(Boolean);
  const targetParts = targetPath.split("/").filter(Boolean);

  for (const part of targetParts) {
    if (part === "..") {
      parts.pop();
    } else if (part !== ".") {
      parts.push(part);
    }
  }

  return "/" + parts.join("/");
};

const getNodeAtPath = (
  fs: VirtualFile,
  path: string
): VirtualFile | null => {
  if (path === "/") return fs;

  const parts = path.split("/").filter(Boolean);
  let current = fs;

  for (const part of parts) {
    if (!current.children) return null;
    const child = current.children.find((c) => c.name === part);
    if (!child) return null;
    current = child;
  }

  return current;
};

const executeCommand = (
  command: string,
  state: TerminalState
): { output: TerminalLine[]; newState: Partial<TerminalState> } => {
  const parts = command.trim().split(/\s+/);
  const cmd = parts[0];
  const args = parts.slice(1);

  const output: TerminalLine[] = [];
  const newState: Partial<TerminalState> = {};

  switch (cmd) {
    case "pwd":
      output.push({
        id: generateId(),
        content: state.currentPath,
        type: "output",
      });
      break;

    case "whoami":
      output.push({
        id: generateId(),
        content: state.user,
        type: "output",
      });
      break;

    case "hostname":
      output.push({
        id: generateId(),
        content: state.hostname,
        type: "output",
      });
      break;

    case "ls": {
      const targetPath = args[0]
        ? resolvePath(state.currentPath, args[0])
        : state.currentPath;
      const node = getNodeAtPath(state.fileSystem, targetPath);

      if (!node) {
        output.push({
          id: generateId(),
          content: `ls: cannot access '${args[0] || targetPath}': No such file or directory`,
          type: "error",
        });
      } else if (node.type === "directory" && node.children) {
        const showHidden = args.includes("-a") || args.includes("-la");
        const showLong = args.includes("-l") || args.includes("-la");

        let items = node.children;
        if (!showHidden) {
          items = items.filter((c) => !c.name.startsWith("."));
        }

        if (showLong) {
          output.push({
            id: generateId(),
            content: `total ${items.length * 4}`,
            type: "output",
          });
          items.forEach((item) => {
            const date = item.modified.toLocaleDateString("zh-CN", {
              month: "short",
              day: "2-digit",
              hour: "2-digit",
              minute: "2-digit",
            });
            output.push({
              id: generateId(),
              content: `${item.permissions}  ${item.owner.padEnd(8)} ${String(item.size).padStart(6)}  ${date}  ${item.name}${item.type === "directory" ? "/" : ""}`,
              type: item.type === "directory" ? "info" : "output",
            });
          });
        } else {
          const names = items.map(
            (item) =>
              `${item.name}${item.type === "directory" ? "/" : ""}`
          );
          output.push({
            id: generateId(),
            content: names.join("  "),
            type: "output",
          });
        }
      } else {
        output.push({
          id: generateId(),
          content: node.name,
          type: "output",
        });
      }
      break;
    }

    case "cd": {
      const target = args[0] || "/home/user";
      const newPath =
        target === "~"
          ? "/home/user"
          : resolvePath(state.currentPath, target);
      const node = getNodeAtPath(state.fileSystem, newPath);

      if (!node) {
        output.push({
          id: generateId(),
          content: `cd: ${target}: No such file or directory`,
          type: "error",
        });
      } else if (node.type !== "directory") {
        output.push({
          id: generateId(),
          content: `cd: ${target}: Not a directory`,
          type: "error",
        });
      } else {
        newState.currentPath = newPath;
      }
      break;
    }

    case "cat": {
      if (!args[0]) {
        output.push({
          id: generateId(),
          content: "cat: missing operand",
          type: "error",
        });
      } else {
        const filePath = resolvePath(state.currentPath, args[0]);
        const node = getNodeAtPath(state.fileSystem, filePath);

        if (!node) {
          output.push({
            id: generateId(),
            content: `cat: ${args[0]}: No such file or directory`,
            type: "error",
          });
        } else if (node.type === "directory") {
          output.push({
            id: generateId(),
            content: `cat: ${args[0]}: Is a directory`,
            type: "error",
          });
        } else {
          output.push({
            id: generateId(),
            content: node.content || "",
            type: "output",
          });
        }
      }
      break;
    }

    case "mkdir": {
      if (!args[0]) {
        output.push({
          id: generateId(),
          content: "mkdir: missing operand",
          type: "error",
        });
      } else {
        const dirName = args[0];
        const currentDir = getNodeAtPath(state.fileSystem, state.currentPath);

        if (currentDir && currentDir.children) {
          if (currentDir.children.find((c) => c.name === dirName)) {
            output.push({
              id: generateId(),
              content: `mkdir: cannot create directory '${dirName}': File exists`,
              type: "error",
            });
          } else {
            currentDir.children.push({
              name: dirName,
              type: "directory",
              permissions: "drwxr-xr-x",
              owner: state.user,
              size: 4096,
              modified: new Date(),
              children: [],
            });
            output.push({
              id: generateId(),
              content: `目录 '${dirName}' 已创建`,
              type: "success",
            });
          }
        }
      }
      break;
    }

    case "touch": {
      if (!args[0]) {
        output.push({
          id: generateId(),
          content: "touch: missing operand",
          type: "error",
        });
      } else {
        const fileName = args[0];
        const currentDir = getNodeAtPath(state.fileSystem, state.currentPath);

        if (currentDir && currentDir.children) {
          if (!currentDir.children.find((c) => c.name === fileName)) {
            currentDir.children.push({
              name: fileName,
              type: "file",
              content: "",
              permissions: "-rw-r--r--",
              owner: state.user,
              size: 0,
              modified: new Date(),
            });
          }
          output.push({
            id: generateId(),
            content: `文件 '${fileName}' 已创建`,
            type: "success",
          });
        }
      }
      break;
    }

    case "echo": {
      const text = args.join(" ");
      if (text.startsWith("> ")) {
        const fileName = text.substring(2);
        const currentDir = getNodeAtPath(state.fileSystem, state.currentPath);

        if (currentDir && currentDir.children) {
          const existing = currentDir.children.find(
            (c) => c.name === fileName
          );
          if (existing) {
            existing.content = "";
            existing.size = 0;
          } else {
            currentDir.children.push({
              name: fileName,
              type: "file",
              content: "",
              permissions: "-rw-r--r--",
              owner: state.user,
              size: 0,
              modified: new Date(),
            });
          }
          output.push({
            id: generateId(),
            content: `内容已写入 ${fileName}`,
            type: "success",
          });
        }
      } else {
        output.push({
          id: generateId(),
          content: text.replace(/^["']|["']$/g, ""),
          type: "output",
        });
      }
      break;
    }

    case "rm": {
      if (!args[0]) {
        output.push({
          id: generateId(),
          content: "rm: missing operand",
          type: "error",
        });
      } else {
        const fileName = args[0];
        const currentDir = getNodeAtPath(state.fileSystem, state.currentPath);

        if (currentDir && currentDir.children) {
          const index = currentDir.children.findIndex(
            (c) => c.name === fileName
          );
          if (index === -1) {
            output.push({
              id: generateId(),
              content: `rm: cannot remove '${fileName}': No such file or directory`,
              type: "error",
            });
          } else {
            const target = currentDir.children[index];
            if (target.type === "directory" && !args.includes("-r")) {
              output.push({
                id: generateId(),
                content: `rm: cannot remove '${fileName}': Is a directory`,
                type: "error",
              });
            } else {
              currentDir.children.splice(index, 1);
              output.push({
                id: generateId(),
                content: `'${fileName}' 已删除`,
                type: "success",
              });
            }
          }
        }
      }
      break;
    }

    case "clear":
      newState.lines = [];
      break;

    case "help":
      output.push(
        {
          id: generateId(),
          content: "🐧 小企鹅的 Linux 课堂 - 可用命令：",
          type: "info",
        },
        {
          id: generateId(),
          content: "",
          type: "output",
        },
        {
          id: generateId(),
          content: "  pwd          - 显示当前目录",
          type: "output",
        },
        {
          id: generateId(),
          content: "  ls [-la]     - 列出文件",
          type: "output",
        },
        {
          id: generateId(),
          content: "  cd <目录>    - 切换目录",
          type: "output",
        },
        {
          id: generateId(),
          content: "  cat <文件>   - 查看文件内容",
          type: "output",
        },
        {
          id: generateId(),
          content: "  mkdir <目录> - 创建目录",
          type: "output",
        },
        {
          id: generateId(),
          content: "  touch <文件> - 创建空文件",
          type: "output",
        },
        {
          id: generateId(),
          content: "  rm <文件>    - 删除文件",
          type: "output",
        },
        {
          id: generateId(),
          content: "  echo <文本>  - 输出文本",
          type: "output",
        },
        {
          id: generateId(),
          content: "  clear        - 清屏",
          type: "output",
        },
        {
          id: generateId(),
          content: "  help         - 显示帮助",
          type: "output",
        }
      );
      break;

    default:
      output.push({
        id: generateId(),
        content: `bash: ${cmd}: command not found`,
        type: "error",
      });
  }

  return { output, newState };
};

export default function Terminal({
  initialTasks = [],
  onTaskComplete,
  onAllTasksComplete,
  showTasks = true,
}: TerminalProps) {
  const [state, setState] = useState<TerminalState>({
    currentPath: "/home/user",
    user: "user",
    hostname: "linux-teaching",
    history: [],
    historyIndex: -1,
    fileSystem: createFileSystem(),
    lines: [
      {
        id: generateId(),
        content: "🐧 欢迎来到小企鹅的 Linux 课堂！",
        type: "info",
      },
      {
        id: generateId(),
        content: '输入 "help" 查看可用命令，输入 "clear" 清屏',
        type: "info",
      },
      {
        id: generateId(),
        content: "",
        type: "output",
      },
    ],
  });

  const [inputValue, setInputValue] = useState("");
  const [tasks, setTasks] = useState<Task[]>(initialTasks);
  const terminalRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // 自动滚动到底部
  useEffect(() => {
    if (terminalRef.current) {
      terminalRef.current.scrollTop = terminalRef.current.scrollHeight;
    }
  }, [state.lines]);

  // 聚焦输入
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const handleCommand = useCallback(
    (command: string) => {
      if (!command.trim()) return;

      // 添加命令到历史
      const newHistory = [...state.history, command];

      // 添加命令行到输出
      const commandLine: TerminalLine = {
        id: generateId(),
        content: `${getPrompt(state)}${command}`,
        type: "command",
      };

      // 执行命令
      const { output, newState } = executeCommand(command, state);

      // 检查任务完成情况
      const updatedTasks = tasks.map((task) => {
        if (task.completed) return task;

        const commandOutput = output.map((o) => o.content).join("\n");
        if (task.check(commandOutput, command)) {
          onTaskComplete?.(task.id);
          return { ...task, completed: true };
        }
        return task;
      });

      // 检查是否所有任务都完成了
      const allCompleted = updatedTasks.every((t) => t.completed);
      if (allCompleted && tasks.some((t) => t.completed)) {
        onAllTasksComplete?.();
      }

      setTasks(updatedTasks);
      setState((prev) => ({
        ...prev,
        ...newState,
        lines: [...prev.lines, commandLine, ...output],
        history: newHistory,
        historyIndex: -1,
      }));
      setInputValue("");
    },
    [state, tasks, onTaskComplete, onAllTasksComplete]
  );

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      handleCommand(inputValue);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (state.history.length > 0) {
        const newIndex =
          state.historyIndex === -1
            ? state.history.length - 1
            : Math.max(0, state.historyIndex - 1);
        setState((prev) => ({ ...prev, historyIndex: newIndex }));
        setInputValue(state.history[newIndex]);
      }
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      if (state.historyIndex >= 0) {
        const newIndex = state.historyIndex + 1;
        if (newIndex >= state.history.length) {
          setState((prev) => ({ ...prev, historyIndex: -1 }));
          setInputValue("");
        } else {
          setState((prev) => ({ ...prev, historyIndex: newIndex }));
          setInputValue(state.history[newIndex]);
        }
      }
    }
  };

  const getLineClassName = (type: TerminalLine["type"]) => {
    switch (type) {
      case "command":
        return "text-terminal-prompt";
      case "success":
        return "text-terminal-success";
      case "error":
        return "text-terminal-error";
      case "warn":
        return "text-terminal-warn";
      case "info":
        return "text-primary";
      default:
        return "text-terminal-text";
    }
  };

  return (
    <div className="flex flex-col lg:flex-row gap-4 h-full">
      {/* 任务面板 */}
      {showTasks && tasks.length > 0 && (
        <div className="lg:w-80 shrink-0">
          <div className="bg-card rounded-xl border border-border p-4 sticky top-4">
            <h3 className="font-semibold text-lg mb-4 flex items-center gap-2">
              🎯 任务清单
              <Badge variant="secondary">
                {tasks.filter((t) => t.completed).length}/{tasks.length}
              </Badge>
            </h3>
            <div className="space-y-3">
              {tasks.map((task) => (
                <div
                  key={task.id}
                  className={`task-card p-3 ${
                    task.completed
                      ? "completed"
                      : tasks.indexOf(task) ===
                        tasks.findIndex((t) => !t.completed)
                        ? "current"
                        : "locked"
                  }`}
                >
                  <div className="flex items-start gap-2">
                    <span className="text-lg mt-0.5">
                      {task.completed ? "✅" : "⭕"}
                    </span>
                    <div className="flex-1">
                      <p className="text-sm font-medium">{task.description}</p>
                      {!task.completed && (
                        <p className="text-xs text-muted-foreground mt-1">
                          💡 提示：{task.hint}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 终端区域 */}
      <div className="flex-1 flex flex-col min-h-[500px]">
        {/* 终端标题栏 */}
        <div className="bg-card rounded-t-xl border border-b-0 border-border px-4 py-2 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="flex gap-1.5">
              <div className="w-3 h-3 rounded-full bg-red-400" />
              <div className="w-3 h-3 rounded-full bg-yellow-400" />
              <div className="w-3 h-3 rounded-full bg-green-400" />
            </div>
            <span className="text-sm text-muted-foreground ml-2">
              Terminal - {state.user}@{state.hostname}
            </span>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() =>
              setState((prev) => ({
                ...prev,
                lines: [
                  {
                    id: generateId(),
                    content: "🐧 欢迎来到小企鹅的 Linux 课堂！",
                    type: "info",
                  },
                  {
                    id: generateId(),
                    content: '输入 "help" 查看可用命令',
                    type: "info",
                  },
                ],
              }))
            }
          >
            清屏
          </Button>
        </div>

        {/* 终端主体 */}
        <div
          ref={terminalRef}
          className="terminal-body flex-1 rounded-b-xl border border-t-0 border-border p-4 overflow-y-auto cursor-text"
          onClick={() => inputRef.current?.focus()}
        >
          {/* 输出行 */}
          {state.lines.map((line) => (
            <div
              key={line.id}
              className={`terminal-line ${getLineClassName(line.type)}`}
            >
              {line.content}
            </div>
          ))}

          {/* 输入行 */}
          <div className="terminal-line flex items-center">
            <span className="terminal-prompt whitespace-pre">
              {getPrompt(state)}
            </span>
            <input
              ref={inputRef}
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              onKeyDown={handleKeyDown}
              className="flex-1 bg-transparent outline-none text-terminal-text font-mono ml-1"
              autoFocus
              spellCheck={false}
              autoComplete="off"
            />
          </div>
        </div>

        {/* 底部提示 */}
        <div className="text-xs text-muted-foreground mt-2 text-center">
          按 ↑↓ 翻阅历史命令 · 输入 help 查看所有命令
        </div>
      </div>
    </div>
  );
}
