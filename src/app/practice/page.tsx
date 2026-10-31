"use client";

import Terminal from "@/components/terminal/Terminal";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

// 常用命令参考
const commandReference = [
  {
    category: "📁 文件与目录",
    commands: [
      { cmd: "pwd", desc: "显示当前目录路径" },
      { cmd: "ls [-la]", desc: "列出文件和目录" },
      { cmd: "cd 目录", desc: "切换到指定目录" },
      { cmd: "mkdir 目录名", desc: "创建新目录" },
      { cmd: "touch 文件名", desc: "创建空文件" },
      { cmd: "rm 文件名", desc: "删除文件" },
      { cmd: "cp 源 目标", desc: "复制文件" },
      { cmd: "mv 源 目标", desc: "移动/重命名文件" },
    ],
  },
  {
    category: "📖 查看内容",
    commands: [
      { cmd: "cat 文件名", desc: "查看文件全部内容" },
      { cmd: "head -n 10 文件", desc: "查看文件前 10 行" },
      { cmd: "tail -n 10 文件", desc: "查看文件后 10 行" },
      { cmd: "grep 关键词 文件", desc: "搜索包含关键词的行" },
    ],
  },
  {
    category: "🔐 权限管理",
    commands: [
      { cmd: "chmod 755 文件", desc: "修改文件权限" },
      { cmd: "chown user 文件", desc: "修改文件所有者" },
    ],
  },
  {
    category: "⚙️ 系统信息",
    commands: [
      { cmd: "whoami", desc: "显示当前用户名" },
      { cmd: "hostname", desc: "显示主机名" },
      { cmd: "uname -a", desc: "显示系统信息" },
      { cmd: "df -h", desc: "查看磁盘使用情况" },
      { cmd: "free -h", desc: "查看内存使用情况" },
      { cmd: "ps aux", desc: "查看所有进程" },
    ],
  },
  {
    category: "📝 其他",
    commands: [
      { cmd: "echo 文本", desc: "输出文本" },
      { cmd: "history", desc: "查看命令历史" },
      { cmd: "clear", desc: "清屏" },
      { cmd: "help", desc: "显示帮助信息" },
    ],
  },
];

export default function PracticePage() {
  return (
    <div className="min-h-screen py-8 px-4">
      <div className="max-w-7xl mx-auto">
        {/* 头部 */}
        <div className="text-center mb-8">
          <div className="text-5xl mb-4 animate-bounce-soft">💻</div>
          <h1 className="text-4xl font-bold mb-4">
            <span className="text-primary">自由练习</span>
          </h1>
          <p className="text-muted-foreground text-lg max-w-2xl mx-auto">
            在这里你可以自由练习 Linux 命令，不用担心犯错！
            <br />
            虚拟终端会保护你的真实系统安全。
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
          {/* 命令参考 */}
          <div className="lg:col-span-1 space-y-4">
            <Card className="card-cute">
              <CardHeader>
                <CardTitle className="text-lg flex items-center gap-2">
                  📚 命令速查
                </CardTitle>
                <CardDescription>
                  常用 Linux 命令参考
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {commandReference.map((category) => (
                  <div key={category.category}>
                    <h4 className="font-semibold text-sm mb-2">
                      {category.category}
                    </h4>
                    <div className="space-y-2">
                      {category.commands.map((command) => (
                        <div
                          key={command.cmd}
                          className="bg-muted rounded-lg p-2 hover:bg-muted/80 transition-colors cursor-pointer"
                          title={command.desc}
                        >
                          <code className="text-xs font-mono text-primary">
                            {command.cmd}
                          </code>
                          <p className="text-xs text-muted-foreground mt-1">
                            {command.desc}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>

            {/* 小贴士 */}
            <Card className="card-cute bg-card-yellow">
              <CardHeader>
                <CardTitle className="text-lg flex items-center gap-2">
                  💡 小贴士
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="text-sm space-y-2 text-muted-foreground">
                  <li>• 输入 <code className="text-primary">help</code> 查看所有命令</li>
                  <li>• 按 <code className="text-primary">↑</code> 翻阅历史命令</li>
                  <li>• 输入 <code className="text-primary">clear</code> 清屏</li>
                  <li>• 随便练习，不会影响真实系统！</li>
                </ul>
              </CardContent>
            </Card>
          </div>

          {/* 终端区域 */}
          <div className="lg:col-span-3">
            <Terminal showTasks={false} />
          </div>
        </div>
      </div>
    </div>
  );
}
