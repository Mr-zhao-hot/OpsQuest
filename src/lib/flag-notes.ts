/* ═══════════════════════════════════════════════════════════════
   参数笔记 —— 同一个字母在不同命令后面含义完全不同（-l 是 ls 的长格式，
   到 grep 手里变成「只报文件名」，到 wc 手里变成「行数」）。
   这正是学习助手「参数笔记」页签的内容源：按字母分块、按命令列条目，随机随查。
   只写本平台教过/真实通用的含义，不编造。
   ═══════════════════════════════════════════════════════════════ */

export type FlagEntry = {
  /** 命令（含子命令语境） */
  cmd: string;
  /** 这个命令下该字母的含义 */
  meaning: string;
  /** 一句话笔记：记牢的钩子 */
  note: string;
};

export type FlagNote = {
  flag: string;
  entries: FlagEntry[];
};

export const FLAG_NOTES: FlagNote[] = [
  {
    flag: "-l",
    entries: [
      { cmd: "ls -l", meaning: "长格式列表", note: "权限、属主、大小、时间一目了然 —— 每列是什么是 ls 的基本功" },
      { cmd: "grep -l", meaning: "只列出「包含匹配」的文件名", note: "重心从「哪些行匹配」变成「哪些文件有」—— 和 ls -l 完全两码事" },
      { cmd: "wc -l", meaning: "统计行数", note: "wc -l 是 lines；日志排查「出现多少次」就靠它" },
      { cmd: "crontab -l", meaning: "列出当前用户的计划表", note: "看定时任务第一件事：crontab -l" },
      { cmd: "ps -l", meaning: "长格式显示进程", note: "ps 的 l 才是 long；常用组合其实是 ps aux" },
    ],
  },
  {
    flag: "-a",
    entries: [
      { cmd: "ls -a", meaning: "显示隐藏文件（. 开头）", note: ".bashrc 这类点文件只有 -a 才看得见；ls -la 是最常用组合" },
      { cmd: "ps aux", meaning: "a = 显示所有用户的进程", note: "aux 三件套：a 所有用户 + u 用户列 + x 含无终端进程" },
      { cmd: "cp -a", meaning: "归档复制：连权限/时间戳一起保留", note: "备份配置文件用 cp -a，用 -r 会丢属主和权限" },
    ],
  },
  {
    flag: "-v",
    entries: [
      { cmd: "grep -v", meaning: "反选：只输出「不匹配」的行", note: "和 verbose 毫无关系！grep 的 v 是 invert —— 最容易搞混的一个" },
      { cmd: "tar -v", meaning: "verbose：列出处理中的每个文件", note: "打包看过程用 -v，脚本里可以去掉" },
      { cmd: "cp -v / mv -v / rm -v", meaning: "显示每个操作", note: "批量操作时加 -v，做完一眼核对动过哪些文件" },
      { cmd: "docker run -v", meaning: "挂载：宿主机目录/卷 → 容器目录", note: "-v mydata:/data 是命名卷，-v /opt/x:/data 是绑定挂载 —— 又一个全新含义" },
    ],
  },
  {
    flag: "-h",
    entries: [
      { cmd: "ls -h", meaning: "文件大小用人类可读单位", note: "配 -l 用：ls -lh，K/M 一眼读懂" },
      { cmd: "df -h / du -h / free -h", meaning: "容量/用量人类可读", note: "磁盘排查标准开头：df -h；不带 -h 看到的是 1K 块数" },
      { cmd: "docker logs --tail？", meaning: "——", note: "docker 家族没有 -h=size 的约定，help 才是 -h（docker --help）" },
    ],
  },
  {
    flag: "-r",
    entries: [
      { cmd: "grep -r", meaning: "递归搜索整个目录", note: "在目录里找内容必带 -r；只找文件名用 find" },
      { cmd: "cp -r / rm -r", meaning: "递归复制/删除目录", note: "目录是树，不带 -r 命令会拒绝进树 —— 对 rm 来说这层保护别轻易用 -rf 绕过" },
      { cmd: "ls -r", meaning: "逆序排列", note: "ls 的 r 是 reverse，不是 recursive（递归是 -R 大写）—— 大小写两种含义！" },
      { cmd: "sort -r", meaning: "反向排序", note: "配 -n 用：sort -nr 按数值从大到小" },
    ],
  },
  {
    flag: "-n",
    entries: [
      { cmd: "grep -n", meaning: "显示匹配行的行号", note: "报给同事「第几行出错」全靠它" },
      { cmd: "head -n / tail -n", meaning: "指定行数", note: "head -n 20 前 20 行；tail -n 100 最后 100 行" },
      { cmd: "sort -n", meaning: "按数值排序", note: "不加 -n 会按字符串排（10 排在 2 前面）—— 数字列必加" },
      { cmd: "docker logs -n", meaning: "最近 N 行（--tail 的短写）", note: "docker logs -n 100 web 等价 --tail 100" },
    ],
  },
  {
    flag: "-i",
    entries: [
      { cmd: "grep -i", meaning: "忽略大小写", note: "Error/error/ERROR 一网打尽 —— 日志搜索标配" },
      { cmd: "cp -i / mv -i / rm -i", meaning: "覆盖/删除前逐个确认", note: "i = interactive；脚本里千万别加，会卡住等输入" },
      { cmd: "docker exec -it", meaning: "i = 保持标准输入打开", note: "-it 成对出现才有交互式终端" },
    ],
  },
  {
    flag: "-f",
    entries: [
      { cmd: "tar -f", meaning: "指定包文件名（紧跟其后的参数）", note: "-f 必须紧贴文件名，所以惯例写在最后：tar -zcvf x.tar.gz" },
      { cmd: "rm -f", meaning: "强制删除，不确认、忽略不存在", note: "rm -rf 是危险组合 —— 路径没写对就是灾难" },
      { cmd: "docker rm -f / rmi -f", meaning: "强制删除运行中容器/被引用镜像", note: "-f 绕过保护直接删，生产上先想清楚再用" },
      { cmd: "grep -f", meaning: "从文件里读匹配模式", note: "一批关键词存文件里一次全搜" },
    ],
  },
  {
    flag: "-p",
    entries: [
      { cmd: "mkdir -p", meaning: "递归创建多级目录（已存在不报错）", note: "mkdir -p a/b/c 一条建到底" },
      { cmd: "docker run -p", meaning: "端口映射：宿主机:容器", note: "-p 8080:80 是「宿主机:容器」—— 方向记反就访问不到" },
      { cmd: "ss -p / ping？", meaning: "ss -p 显示占用端口的进程", note: "「谁在听这个端口」的 p 是 process" },
    ],
  },
  {
    flag: "-c",
    entries: [
      { cmd: "grep -c", meaning: "只输出匹配的行数", note: "要数字不要内容 —— 统计出现次数" },
      { cmd: "tar -c", meaning: "创建新包", note: "tar 三动词：-c 建 / -x 解 / -t 看" },
      { cmd: "docker？", meaning: "——", note: "docker 的 c 多出现在 --cpus（限制 CPU）" },
    ],
  },
  {
    flag: "-t / -x / -z",
    entries: [
      { cmd: "tar -t", meaning: "只看包里有什么，不解压", note: "解压前先 -t 验货 —— 防止解出一堆散文件" },
      { cmd: "tar -x", meaning: "解包", note: "配 -C 指定解到哪：tar -xzf x.tar.gz -C /opt" },
      { cmd: "tar -z", meaning: "过 gzip 压缩", note: "cvfz 建包、xvfz 解包；.tar.gz 对应 z" },
      { cmd: "docker exec -t", meaning: "分配伪终端", note: "docker 里的 t 是 tty —— 和 tar 的 z 一样，字母跟着命令走" },
    ],
  },
  {
    flag: "-u",
    entries: [
      { cmd: "crontab -u", meaning: "操作指定用户的计划表", note: "crontab -u root -l 看 root 的表；不带 -u 就是自己" },
      { cmd: "docker run -u", meaning: "指定容器内运行的用户", note: "-u 1000:1000 别用 root 跑容器" },
      { cmd: "sort -u", meaning: "去重", note: "sort -u = 排序 + uniq 一步到位" },
    ],
  },
  {
    flag: "-e",
    entries: [
      { cmd: "docker run -e", meaning: "注入环境变量", note: "-e ENV=production；inspect 的 Config.Env 能验证" },
      { cmd: "grep -e", meaning: "指定多个匹配模式", note: "grep -e A -e B 同时搜两串；配 -E 才是扩展正则" },
      { cmd: "crontab -e", meaning: "编辑计划表（保存时校验格式）", note: "-e = edit；写错表达式它会拒绝安装" },
    ],
  },
];

/** 学习助手里渲染用的总览句 */
export const FLAG_NOTES_INTRO = "同一个字母，换一个命令就是另一个意思 —— 参数别死记，按「命令 + 字母」成对记。";

// ─── Git 专属参数（git 页面的学习助手用这套） ──────────────────
// git 的参数以长选项为主 —— --soft / --oneline 这类「单词参数」也是参数，一样要按命令记。

export const GIT_FLAG_NOTES: FlagNote[] = [
  {
    flag: "-m",
    entries: [
      { cmd: "git commit -m", meaning: "直接在命令里写提交信息（message）", note: "信息写给三个月后的自己 —— 「修了个 bug」不如「修复登录页 token 过期」" },
    ],
  },
  {
    flag: "-a / -d / -D",
    entries: [
      { cmd: "git tag -a", meaning: "创建带注释的标签（annotated）", note: "-a v1.1 -m \"发布原因\" —— 标签自带说明" },
      { cmd: "git branch -d", meaning: "删除分支（先检查是否已合并）", note: "没合并的分支 -d 会拒绝 —— 这层保护别轻易绕过" },
      { cmd: "git branch -D", meaning: "强制删除（不管有没有合并）", note: "大写 D = 放弃保护，删前确认分支里没有没合并的活" },
    ],
  },
  {
    flag: "-i",
    entries: [
      { cmd: "git rebase -i", meaning: "交互式变基：合并、重排、改写最近提交", note: "-i = interactive；进入编辑器后逐行决定每个提交怎么处理" },
    ],
  },
  {
    flag: "--soft",
    entries: [
      { cmd: "git reset --soft", meaning: "退回提交，但改动原样留在暂存区", note: "后悔药三档：--soft 留暂存 / --mixed 留工作区 / --hard 全丢" },
    ],
  },
  {
    flag: "--staged",
    entries: [
      { cmd: "git restore --staged", meaning: "把文件退出暂存区，改动本身不丢", note: "add 多了用它撤；restore 不带 --staged 才是丢工作区改动" },
    ],
  },
  {
    flag: "--oneline / --graph",
    entries: [
      { cmd: "git log --oneline", meaning: "一行一条提交（短哈希 + 信息）", note: "历史一眼扫完；配合 --graph 能看到分叉合并线" },
      { cmd: "git log --graph", meaning: "ASCII 画出分支汇合图", note: "看「分支从哪分出去、在哪合回来」最直观" },
    ],
  },
  {
    flag: "--force-with-lease",
    entries: [
      { cmd: "git push --force-with-lease", meaning: "安全的强推：先确认远程没被人抢先提交", note: "比 --force 多一道保险 —— 远程有新提交时会拒绝" },
    ],
  },
];

// ─── Windows / PowerShell 参数（windows 页面的学习助手用这套） ──
// PowerShell 参数是「-单词」形态，含义跟在 cmdlet 后面 —— 同一个 -Name 在不同 cmdlet 下意义不同。

export const WINDOWS_FLAG_NOTES: FlagNote[] = [
  {
    flag: "-Name / -ItemType",
    entries: [
      { cmd: "New-Item -Name notes.txt -ItemType File", meaning: "要创建的对象名 + 类型（File / Directory）", note: "两者成对用：少 -ItemType 不知道建的是文件还是目录" },
    ],
  },
  {
    flag: "-Path / -Pattern",
    entries: [
      { cmd: "Select-String -Path Logs\*.log -Pattern 'Error'", meaning: "-Path 在哪些文件搜，-Pattern 搜什么", note: "PowerShell 版的 grep：路径 + 模式两件套" },
    ],
  },
  {
    flag: "-Newest / -MaxEvents",
    entries: [
      { cmd: "Get-EventLog -Newest 5", meaning: "只取最新的 N 条事件", note: "排障先看最新的 —— 日志越往下越旧" },
      { cmd: "Get-WinEvent -MaxEvents 10", meaning: "最多返回 10 条", note: "配 -FilterHashtable 用：先过滤再限量" },
    ],
  },
  {
    flag: "-LogName",
    entries: [
      { cmd: "Get-EventLog -LogName System", meaning: "指定读哪个日志簿（System / Application…）", note: "Windows 日志分簿管理，选错簿就白查" },
    ],
  },
  {
    flag: "-FilterHashtable",
    entries: [
      { cmd: "Get-WinEvent -FilterHashtable @{Level=2}", meaning: "在服务端按条件过滤（Level 2 = Error）", note: "比全量拉回来再筛高效得多 —— 大日志必用" },
    ],
  },
  {
    flag: "-State",
    entries: [
      { cmd: "Get-NetTCPConnection -State Listen", meaning: "只看监听中的连接", note: "「谁在听哪个端口」就靠它 + OwningProcess 列" },
    ],
  },
  {
    flag: "-Id",
    entries: [
      { cmd: "Get-HotFix -Id KB5034441", meaning: "按补丁号精确查", note: "查无返回 = 补丁没装" },
      { cmd: "Get-Process -Id？", meaning: "——", note: "Get-Process 的 -Id 按进程号定位单个进程" },
    ],
  },
  {
    flag: "-Descending / -First",
    entries: [
      { cmd: "Sort-Object CPU -Descending", meaning: "从高到低排", note: "找最吃资源的进程必带" },
      { cmd: "Select-Object -First 5", meaning: "只取前 5 个", note: "排序 + -First = Top5 排查套路" },
    ],
  },
  {
    flag: "-ComputerName / -TaskName",
    entries: [
      { cmd: "Enter-PSSession -ComputerName OPS-REMOTE", meaning: "指定要登录的远程主机", note: "PowerShell 远程的入口" },
      { cmd: "Start-ScheduledTask -TaskName 'CleanMGR'", meaning: "指定要手动触发的任务", note: "不用等它到点，立刻跑一次" },
    ],
  },
];