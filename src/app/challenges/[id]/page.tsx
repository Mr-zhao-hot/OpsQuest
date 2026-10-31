"use client";

import { useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import Terminal from "@/components/terminal/Terminal";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

// 课程数据
const courses: Record<
  number,
  {
    id: number;
    title: string;
    icon: string;
    description: string;
    tutorial: string;
    tasks: {
      id: string;
      description: string;
      command: string;
      hint: string;
      check: (output: string, command: string) => boolean;
    }[];
  }
> = {
  1: {
    id: 1,
    title: "初识终端",
    icon: "🐧",
    description: "认识 Linux 终端，学会最基础的命令",
    tutorial: `
## 欢迎来到 Linux 的世界！ 🎉

在这个关卡中，你将学会：

### 1. pwd - 你在哪里？
\`pwd\` 命令可以显示你当前所在的目录位置。
就像问小企鹅："我们现在在哪儿呀？"

### 2. whoami - 你是谁？
\`whoami\` 命令会告诉你当前登录的用户名。

### 3. echo - 说句话
\`echo\` 命令可以输出一段文字，比如：
\`echo Hello Linux\`
    `,
    tasks: [
      {
        id: "pwd",
        description: "使用 pwd 命令查看当前目录",
        command: "pwd",
        hint: "直接输入 pwd 然后按回车",
        check: (_, cmd) => cmd.trim() === "pwd",
      },
      {
        id: "whoami",
        description: "使用 whoami 查看当前用户",
        command: "whoami",
        hint: "输入 whoami 按回车",
        check: (_, cmd) => cmd.trim() === "whoami",
      },
      {
        id: "echo",
        description: "用 echo 输出任意文字",
        command: "echo",
        hint: "试试输入 echo Hello Linux",
        check: (_, cmd) => cmd.trim().startsWith("echo ") && cmd.trim().length > 5,
      },
    ],
  },
  2: {
    id: 2,
    title: "文件探索",
    icon: "📁",
    description: "探索文件系统，了解目录结构",
    tutorial: `
## 探索文件系统 🗺️

### 1. ls - 看看有什么
\`ls\` 命令列出当前目录下的文件和文件夹。
加上 \`-l\` 参数可以看到详细信息：
\`ls -l\`

### 2. cd - 去别的地方看看
\`cd\` 命令可以切换目录：
\`cd documents\` - 进入 documents 目录
\`cd ..\` - 返回上一级
\`cd ~\` - 回到家目录

### 3. cat - 读文件
\`cat hello.txt\` 可以查看文件内容。
    `,
    tasks: [
      {
        id: "ls",
        description: "用 ls 查看当前目录内容",
        command: "ls",
        hint: "输入 ls 按回车",
        check: (_, cmd) => cmd.trim() === "ls" || cmd.trim().startsWith("ls "),
      },
      {
        id: "cd",
        description: "进入 documents 目录",
        command: "cd documents",
        hint: "输入 cd documents",
        check: (output, cmd) => cmd.trim() === "cd documents",
      },
      {
        id: "cat",
        description: "查看 hello.txt 的内容",
        command: "cat hello.txt",
        hint: "先进入 documents，然后 cat hello.txt",
        check: (_, cmd) => cmd.trim() === "cat hello.txt",
      },
    ],
  },
  3: {
    id: 3,
    title: "创建与删除",
    icon: "✏️",
    description: "学会创建和删除文件与目录",
    tutorial: `
## 创建与删除 ✏️

### 1. mkdir - 创建目录
\`mkdir mydir\` 创建一个新目录

### 2. touch - 创建空文件
\`touch myfile.txt\` 创建一个空文件

### 3. rm - 删除文件
\`rm myfile.txt\` 删除文件
\`rm -r mydir\` 删除目录（加 -r）
    `,
    tasks: [
      {
        id: "mkdir",
        description: "创建一个名为 mydir 的目录",
        command: "mkdir mydir",
        hint: "输入 mkdir mydir",
        check: (_, cmd) => cmd.trim() === "mkdir mydir",
      },
      {
        id: "touch",
        description: "创建一个名为 test.txt 的文件",
        command: "touch test.txt",
        hint: "输入 touch test.txt",
        check: (_, cmd) => cmd.trim() === "touch test.txt",
      },
      {
        id: "ls-check",
        description: "用 ls 确认创建成功",
        command: "ls",
        hint: "输入 ls 查看",
        check: (_, cmd) => cmd.trim() === "ls",
      },
    ],
  },
  // 可以继续添加更多关卡...
};

export default function ChallengePage() {
  const params = useParams();
  const courseId = Number(params.id);
  const course = courses[courseId];

  const [showSuccess, setShowSuccess] = useState(false);
  const [completedTasks, setCompletedTasks] = useState<Set<string>>(new Set());

  if (!course) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Card className="card-cute max-w-md">
          <CardHeader>
            <CardTitle className="text-center">
              <span className="text-4xl">🤔</span>
              <br />
              关卡不存在
            </CardTitle>
          </CardHeader>
          <CardContent className="text-center">
            <p className="text-muted-foreground mb-4">
              这个关卡还在开发中，敬请期待！
            </p>
            <Link href="/challenges">
              <Button>返回关卡列表</Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  const handleTaskComplete = (taskId: string) => {
    setCompletedTasks((prev) => new Set([...prev, taskId]));
  };

  const handleAllTasksComplete = () => {
    setShowSuccess(true);
  };

  return (
    <div className="min-h-screen py-8 px-4">
      <div className="max-w-7xl mx-auto">
        {/* 头部信息 */}
        <div className="mb-6">
          <div className="flex items-center gap-4 mb-4">
            <Link href="/challenges">
              <Button variant="ghost" size="sm">
                ← 返回关卡
              </Button>
            </Link>
            <Badge variant="secondary">第 {course.id} 关</Badge>
          </div>

          <div className="flex items-center gap-4">
            <span className="text-5xl">{course.icon}</span>
            <div>
              <h1 className="text-3xl font-bold">{course.title}</h1>
              <p className="text-muted-foreground mt-1">{course.description}</p>
            </div>
          </div>
        </div>

        {/* 教程和终端 */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* 教程卡片 */}
          <Card className="card-cute lg:col-span-1">
            <CardHeader>
              <CardTitle className="text-lg">📖 教程</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="prose prose-sm max-w-none">
                {course.tutorial.split("\n").map((line, i) => {
                  if (line.startsWith("## ")) {
                    return (
                      <h2 key={i} className="text-lg font-bold mt-4 mb-2">
                        {line.replace("## ", "")}
                      </h2>
                    );
                  }
                  if (line.startsWith("### ")) {
                    return (
                      <h3 key={i} className="text-base font-semibold mt-3 mb-1">
                        {line.replace("### ", "")}
                      </h3>
                    );
                  }
                  if (line.startsWith("`") && line.endsWith("`")) {
                    return (
                      <code
                        key={i}
                        className="block bg-muted px-3 py-2 rounded-lg text-sm my-2 font-mono"
                      >
                        {line.replace(/`/g, "")}
                      </code>
                    );
                  }
                  if (line.trim() === "") return <br key={i} />;
                  return (
                    <p key={i} className="text-sm text-muted-foreground my-1">
                      {line}
                    </p>
                  );
                })}
              </div>
            </CardContent>
          </Card>

          {/* 终端区域 */}
          <div className="lg:col-span-2">
            <Terminal
              initialTasks={course.tasks.map((task) => ({
                ...task,
                completed: completedTasks.has(task.id),
              }))}
              onTaskComplete={handleTaskComplete}
              onAllTasksComplete={handleAllTasksComplete}
              showTasks={true}
            />
          </div>
        </div>
      </div>

      {/* 成功弹窗 */}
      <Dialog open={showSuccess} onOpenChange={setShowSuccess}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-center">
              <div className="text-6xl mb-4">🎉</div>
              恭喜通关！
            </DialogTitle>
            <DialogDescription className="text-center text-lg">
              你成功完成了「{course.title}」的所有任务！
              <br />
              小企鹅为你感到骄傲！
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex flex-col sm:flex-row gap-2">
            <Link href="/challenges" className="flex-1">
              <Button variant="outline" className="w-full">
                返回关卡列表
              </Button>
            </Link>
            {courseId < Object.keys(courses).length && (
              <Link href={`/challenges/${courseId + 1}`} className="flex-1">
                <Button className="w-full">下一关 →</Button>
              </Link>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
