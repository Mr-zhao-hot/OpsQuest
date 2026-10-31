"use client";

import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";

interface Question {
  id: string;
  title: string;
  description: string;
  difficulty: number;
  tags: string[];
  command: string;
  expectedOutput: string;
  hint: string;
  author: string;
  likes: number;
}

// 示例题目
const sampleQuestions: Question[] = [
  {
    id: "1",
    title: "创建目录",
    description: "使用 mkdir 创建一个名为 'test' 的目录",
    difficulty: 1,
    tags: ["mkdir", "基础"],
    command: "mkdir test",
    expectedOutput: "目录 'test' 已创建",
    hint: "mkdir 目录名",
    author: "小企鹅",
    likes: 15,
  },
  {
    id: "2",
    title: "查看文件内容",
    description: "使用 cat 查看 hello.txt 的内容",
    difficulty: 1,
    tags: ["cat", "文件"],
    command: "cat hello.txt",
    expectedOutput: "Hello, Linux!",
    hint: "cat 文件名",
    author: "小企鹅",
    likes: 12,
  },
  {
    id: "3",
    title: "搜索文件",
    description: "使用 find 查找所有 .txt 文件",
    difficulty: 2,
    tags: ["find", "搜索"],
    command: "find / -name '*.txt'",
    expectedOutput: "/home/user/hello.txt",
    hint: "find 路径 -name '模式'",
    author: "Linux 学习者",
    likes: 8,
  },
  {
    id: "4",
    title: "权限修改",
    description: "给脚本文件添加执行权限",
    difficulty: 3,
    tags: ["chmod", "权限"],
    command: "chmod +x script.sh",
    expectedOutput: "权限已修改",
    hint: "chmod +x 文件名",
    author: "运维新手",
    likes: 20,
  },
];

export default function CreatePage() {
  const [questions, setQuestions] = useState<Question[]>(sampleQuestions);
  const [newQuestion, setNewQuestion] = useState({
    title: "",
    description: "",
    command: "",
    expectedOutput: "",
    hint: "",
    tags: "",
    difficulty: 1,
  });

  const handleSubmit = () => {
    const question: Question = {
      id: Date.now().toString(),
      title: newQuestion.title,
      description: newQuestion.description,
      difficulty: newQuestion.difficulty,
      tags: newQuestion.tags.split(",").map((t) => t.trim()).filter(Boolean),
      command: newQuestion.command,
      expectedOutput: newQuestion.expectedOutput,
      hint: newQuestion.hint,
      author: "匿名用户",
      likes: 0,
    };

    setQuestions([question, ...questions]);
    setNewQuestion({
      title: "",
      description: "",
      command: "",
      expectedOutput: "",
      hint: "",
      tags: "",
      difficulty: 1,
    });
  };

  const difficultyStars = (level: number) => {
    return Array.from({ length: 5 }, (_, i) => (
      <span key={i} className={i < level ? "text-yellow-400" : "text-gray-300"}>
        ★
      </span>
    ));
  };

  return (
    <div className="min-h-screen py-8 px-4">
      <div className="max-w-6xl mx-auto">
        {/* 头部 */}
        <div className="text-center mb-12">
          <div className="text-5xl mb-4 animate-bounce-soft">✏️</div>
          <h1 className="text-4xl font-bold mb-4">
            <span className="text-primary">出题中心</span>
          </h1>
          <p className="text-muted-foreground text-lg max-w-2xl mx-auto">
            创建你自己的 Linux 题目，分享给其他学习者！
            <br />
            出题也是学习的好方法哦～
          </p>
        </div>

        <Tabs defaultValue="browse" className="w-full">
          <TabsList className="grid w-full grid-cols-2 mb-8">
            <TabsTrigger value="browse" className="text-base">
              📚 浏览题目
            </TabsTrigger>
            <TabsTrigger value="create" className="text-base">
              ✨ 创建题目
            </TabsTrigger>
          </TabsList>

          {/* 浏览题目 */}
          <TabsContent value="browse">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {questions.map((question) => (
                <Card key={question.id} className="card-cute">
                  <CardHeader>
                    <div className="flex items-start justify-between">
                      <div>
                        <CardTitle className="text-lg">{question.title}</CardTitle>
                        <div className="flex items-center gap-2 mt-2">
                          <div className="flex gap-1">
                            {difficultyStars(question.difficulty)}
                          </div>
                          <span className="text-sm text-muted-foreground">
                            难度 {question.difficulty}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 text-muted-foreground">
                        <span>❤️</span>
                        <span className="text-sm">{question.likes}</span>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <CardDescription className="mb-4">
                      {question.description}
                    </CardDescription>

                    <div className="space-y-3">
                      <div className="bg-muted rounded-lg p-3">
                        <p className="text-xs text-muted-foreground mb-1">期望命令：</p>
                        <code className="text-sm font-mono">{question.command}</code>
                      </div>

                      <div className="bg-muted rounded-lg p-3">
                        <p className="text-xs text-muted-foreground mb-1">💡 提示：</p>
                        <p className="text-sm">{question.hint}</p>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {question.tags.map((tag) => (
                          <Badge key={tag} variant="secondary" className="text-xs">
                            {tag}
                          </Badge>
                        ))}
                      </div>

                      <div className="flex items-center justify-between text-sm text-muted-foreground">
                        <span>出题者：{question.author}</span>
                        <Button variant="ghost" size="sm">
                          👍 点赞
                        </Button>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          </TabsContent>

          {/* 创建题目 */}
          <TabsContent value="create">
            <Card className="card-cute max-w-2xl mx-auto">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <span className="text-2xl">✨</span>
                  创建新题目
                </CardTitle>
                <CardDescription>
                  设计一道 Linux 练习题，帮助其他学习者巩固知识
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-6">
                  <div>
                    <label className="block text-sm font-medium mb-2">
                      题目标题
                    </label>
                    <Input
                      placeholder="例如：创建目录"
                      value={newQuestion.title}
                      onChange={(e) =>
                        setNewQuestion({ ...newQuestion, title: e.target.value })
                      }
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium mb-2">
                      题目描述
                    </label>
                    <Textarea
                      placeholder="详细描述题目要求..."
                      value={newQuestion.description}
                      onChange={(e) =>
                        setNewQuestion({
                          ...newQuestion,
                          description: e.target.value,
                        })
                      }
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-medium mb-2">
                        期望命令
                      </label>
                      <Input
                        placeholder="mkdir test"
                        value={newQuestion.command}
                        onChange={(e) =>
                          setNewQuestion({
                            ...newQuestion,
                            command: e.target.value,
                          })
                        }
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium mb-2">
                        期望输出
                      </label>
                      <Input
                        placeholder="目录 'test' 已创建"
                        value={newQuestion.expectedOutput}
                        onChange={(e) =>
                          setNewQuestion({
                            ...newQuestion,
                            expectedOutput: e.target.value,
                          })
                        }
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-sm font-medium mb-2">
                      提示信息
                    </label>
                    <Input
                      placeholder="给学习者的提示..."
                      value={newQuestion.hint}
                      onChange={(e) =>
                        setNewQuestion({ ...newQuestion, hint: e.target.value })
                      }
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-medium mb-2">
                        标签（用逗号分隔）
                      </label>
                      <Input
                        placeholder="mkdir, 基础"
                        value={newQuestion.tags}
                        onChange={(e) =>
                          setNewQuestion({ ...newQuestion, tags: e.target.value })
                        }
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium mb-2">
                        难度等级
                      </label>
                      <div className="flex gap-2">
                        {[1, 2, 3, 4, 5].map((level) => (
                          <Button
                            key={level}
                            variant={
                              newQuestion.difficulty === level
                                ? "default"
                                : "outline"
                            }
                            size="sm"
                            onClick={() =>
                              setNewQuestion({
                                ...newQuestion,
                                difficulty: level,
                              })
                            }
                          >
                            {level}★
                          </Button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <Button
                    onClick={handleSubmit}
                    className="w-full"
                    disabled={
                      !newQuestion.title ||
                      !newQuestion.command ||
                      !newQuestion.description
                    }
                  >
                    🚀 发布题目
                  </Button>
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
