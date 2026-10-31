/* ═══════════════════════════════════════════════════════════════
   命令速查手册 —— 学生「想不起来再看」的参考区
   设计原则：手册放在折叠区，默认不展开；
   展开只给「语法 + 例子」，不给当前任务的答案。
   ═══════════════════════════════════════════════════════════════ */

import type { PlatformId } from "./platforms";

export type GuideItem = { cmd: string; desc: string; example?: string };
export type GuideCategory = { category: string; items: GuideItem[] };

const linuxGuide: GuideCategory[] = [
  { category: "📁 文件与目录", items: [
    { cmd: "pwd", desc: "显示当前所在目录", example: "pwd" },
    { cmd: "ls [-a] [-l] [-h]", desc: "列出目录内容；-a 连隐藏文件一起列（.env 这种），-l 给详细信息（大小是精确字节），-h 把字节换成人读的 K/M/G（1932735283 → 1.8G）", example: "ls -lah" },
    { cmd: "cd 目录", desc: "切换目录：/ 根、.. 上一级、- 上次目录、~ 家目录", example: "cd /  cd ..  cd -  cd ~" },
    { cmd: "mkdir [-p] 目录", desc: "创建目录；-p 一次创建多级", example: "mkdir -p projects/src/utils" },
    { cmd: "touch 文件", desc: "创建空文件（或更新时间戳）", example: "touch notes.txt" },
    { cmd: "cp [-r] [-v] 源 目标", desc: "复制；目标为目录时加 -r，-v 让每条复制都说一声 'a' -> 'b'", example: "cp -v a.txt backup/" },
    { cmd: "mv 源 目标", desc: "移动 / 重命名（具体做了什么，加 -v 才看得见）", example: "mv old.txt new.txt" },
    { cmd: "rm [-rf] 目标", desc: "删除；-r 递归 -f 强制（⚠️ 不进回收站）。-f 的关键作用是「文件不存在也不报错」——脚本里敢反复删同一个名字就靠它", example: "rm -rf temp/" },
    { cmd: "ln -s 目标 链接名", desc: "创建软链接（快捷方式）", example: "ln -s /home/student/a.txt link" },
  ]},
  { category: "👀 查看内容", items: [
    { cmd: "cat [-n] 文件", desc: "查看全部内容；-n 带行号", example: "cat -n /etc/hosts" },
    { cmd: "head -n N / -c N 文件", desc: "看开头 N 行（默认 10）；-c 换成按字节数取（-c 100 就是头 100 个字节）", example: "head -n 3 app.log" },
    { cmd: "tail -n N / -c N 文件", desc: "看结尾 N 行；-c 按字节取", example: "tail -n 20 app.log" },
    { cmd: "tail -f 文件", desc: "实时跟踪新内容（Ctrl+C 退出）—— f 是 follow，日志排障的看家本领", example: "tail -f /var/log/syslog" },
    { cmd: "wc [-l] [-w] [-c] 文件", desc: "数文件：-l 行数、-w 词数、-c 字节数（一个 200 行的日志可能有一万多字节，行数和字节数是两个世界）", example: "wc -l app.log" },
    { cmd: "less / more 文件", desc: "分页查看大文件：空格/f 下一页 · b 上一页 · j/k 上下行 · g/G 跳到开头/末尾 · /词 搜索 · n 下一个命中 · h 看它认哪些键 · q 退出；more 少了 k / g / G（按了没反应），所以看日志一律用 less", example: "less /var/log/syslog" },
    { cmd: "vim 文件", desc: "编辑器：i 进入编辑 / Esc 退出编辑 / :wq 保存退出 / :q! 不保存退出", example: "vim config.conf" },
    { cmd: "echo 文本", desc: "打印文本，常配合重定向写文件", example: "echo hello > a.txt" },
  ]},
  { category: "🔁 重定向与管道", items: [
    { cmd: "命令 > 文件", desc: "覆盖写入（原内容清空）", example: "grep error app.log > errors.txt" },
    { cmd: "命令 >> 文件", desc: "追加到末尾（不动原内容）", example: "echo 完成 >> notes.txt" },
    { cmd: "命令A | 命令B", desc: "管道：A 的输出当作 B 的输入", example: "ps aux | grep nginx" },
  ]},
  { category: "🔍 搜索查找", items: [
    { cmd: "grep [-in] [-c] [-l] [-v] [-w] 关键词 文件", desc: "文本搜索；-i 忽略大小写，-n 显示行号，-c 只报命中几行，-l 只报哪些文件里有，-v 反选（不匹配的行），-w 整词匹配", example: "grep -c ERROR app.log" },
    { cmd: "find 路径 -name 名称", desc: "按名称找文件，支持 * 通配", example: "find / -name \"*.log\"" },
    { cmd: "find 路径 -type d", desc: "按类型找：d 目录，f 文件", example: "find /home -type d" },
    { cmd: "find 路径 -size +100M", desc: "按大小找（+ 大于 / - 小于）", example: "find /var -size +100M" },
  ]},
  { category: "🔐 权限与用户", items: [
    { cmd: "chmod +x 文件", desc: "给文件加执行权限（脚本必备）", example: "chmod +x deploy.sh" },
    { cmd: "chmod 644/755 文件", desc: "数字法：r=4 w=2 x=1，三组分别是 所有者/组/其他人", example: "chmod 755 run.sh" },
    { cmd: "chown 用户:组 文件", desc: "修改所有者（需要 root）", example: "sudo chown root:root a.txt" },
    { cmd: "sudo 命令", desc: "以管理员身份执行一次命令", example: "sudo systemctl restart nginx" },
    { cmd: "su - 用户", desc: "切换到指定用户（su - root 切管理员）", example: "su - root" },
    { cmd: "ls -l", desc: "查看权限与所有者：-rw-r--r-- 1 student student ...", example: "ls -l /etc/hosts" },
  ]},
  { category: "⚙️ 服务管理 systemctl", items: [
    { cmd: "systemctl status 服务", desc: "查看服务状态（是否 active/running）", example: "systemctl status nginx" },
    { cmd: "systemctl start/stop 服务", desc: "启动 / 停止服务", example: "sudo systemctl start nginx" },
    { cmd: "systemctl restart 服务", desc: "重启服务（改了配置后要用它）", example: "sudo systemctl restart nginx" },
    { cmd: "systemctl enable 服务", desc: "设置开机自启", example: "sudo systemctl enable nginx" },
    { cmd: "systemctl is-enabled 服务", desc: "查询是否已设置自启", example: "systemctl is-enabled crond" },
  ]},
  { category: "⏰ 定时任务 crontab", items: [
    { cmd: "crontab -l", desc: "查看当前用户的定时任务（没有计划表时打 no crontab for <用户>）", example: "crontab -l" },
    { cmd: "crontab -e", desc: "编辑定时任务（打开的就是 vim；i 写、Esc 后 :wq 才真正安装，:q! 丢弃）", example: "crontab -e" },
    { cmd: "crontab -r", desc: "删掉整份计划表 —— 不提示、不确认、也不问你一句，误删就是这么来的", example: "crontab -r" },
    { cmd: "crontab -u 用户 -l/-e/-r", desc: "看/改别人的计划表，只有 root 能用（普通用户敲会得到 must be privileged to use -u）", example: "sudo crontab -u root -l" },
    { cmd: "crontab 文件名", desc: "把一份文件整份装成计划表 —— 是整份覆盖、不是追加！文件里几行就装几行", example: "crontab /tmp/mytasks.cron" },
    { cmd: "cron 表达式", desc: "五个字段：分 时 日 月 周，后面跟命令。例：0 2 * * *（每天 2:00）、*/5 * * * *（每 5 分钟）、0 9 * * 1-5（工作日 9 点）", example: "0 2 * * * /usr/local/bin/backup.sh" },
    { cmd: "字段写法：* 、*/n 、a-b 、a,b", desc: "* 任意；*/5 每 5 个单位；1-5 表示 1 到 5（范围）；1,3,5 表示只在这些值上。星期里 0 和 7 都是周日，写 8 非法", example: "30 2 1-15 * * cmd（每月 1-15 号 2:30）" },
    { cmd: "@daily / @reboot 等简写", desc: "@daily 等于 0 0 * * *；@reboot 开机时跑一次；只写在用户计划表里，别和五个字段混着写", example: "@daily /usr/local/bin/cleanup.sh" },
    { cmd: "/etc/crontab 与 /etc/cron.d/*", desc: "系统级计划表：五个时间字段后面多一列「以哪个用户身份跑」，用户 crontab 没有这一列 —— 这是两种格式最大的区别", example: "sudo cat /etc/crontab" },
    { cmd: "计划表里为什么必须写绝对路径", desc: "cron 执行时的 PATH 极短（通常只有 /usr/bin:/bin），而且不在你家目录下。命令、脚本、输出重定向的路径全都要写全", example: "*/5 * * * * /usr/local/bin/check-disk.sh >> /var/log/check.log 2>&1" },
  ]},
  { category: "📄 配置文件格式", items: [
    { cmd: "/etc/passwd（7 列）", desc: "用户名:密码占位(x):UID:GID:描述:家目录:登录shell。x 表示密码不在这儿（搬去 /etc/shadow 了）；结尾 nologin/false 的账号不许登录；UID 0 只有 root", example: "cut -d: -f1,3,6,7 /etc/passwd" },
    { cmd: "/etc/shadow（9 列）", desc: "用户名:密码哈希:最后改密日:最短:最长:警告:宽限:失效:保留。$6$ = SHA-512，* 或 ! 表示这个账号不能用密码登录；天数都是从 1970-01-01 算起", example: "sudo cat /etc/shadow" },
    { cmd: "/etc/group（4 列）", desc: "组名:组密码占位(x):GID:成员列表（逗号分隔）。第 4 列才是附加成员；主组看 /etc/passwd 的第 4 列", example: "grep sudo /etc/group" },
    { cmd: "/etc/sudoers（四段式）", desc: "用户 主机=(可切换用户:可切换组) 命令，如 student ALL=(ALL:ALL) ALL。权限 440 连 root 都得先 chmod，所以改它一律 sudo vim，且改前先备份（改坏会锁死所有人的 sudo）", example: "sudo grep student /etc/sudoers" },
    { cmd: "/etc/fstab（6 列）", desc: "设备 挂载点 文件系统 选项 dump(0/1) fsck顺序(0/1/2)。defaults = rw,suid,dev,exec,auto,nouser,async；第 6 列 0 表示开机不检查。写错一列，开机可能直接进不去系统", example: "cat /etc/fstab" },
    { cmd: "/etc/hosts（3 列）", desc: "IP 主机名 别名…。做本机解析，优先级高于 DNS —— 改域名指向最省事的办法；# 开头的行是注释", example: "grep -v '^#' /etc/hosts" },
    { cmd: "/etc/resolv.conf", desc: "一行一条指令：nameserver 8.8.8.8（DNS 服务器，最多几个）、search example.com（补全域名）、domain。它在上游 DHCP 环境里可能被覆盖", example: "cat /etc/resolv.conf" },
    { cmd: "/etc/hostname", desc: "一行主机名（hostnamectl 写的就是它）。改完要重启或 hostnamectl set-hostname 才生效", example: "cat /etc/hostname" },
    { cmd: "/etc/environment", desc: "登录时最早读的一份：一行一个 KEY=VALUE，不写 export、不做变量展开（引号里的 $PATH 就是字面量）", example: "cat /etc/environment" },
    { cmd: "/etc/profile", desc: "登录 shell 执行一次：全局 PATH、umask 都在这儿，用 export 语法。改完要重新登录或 source", example: "cat /etc/profile" },
    { cmd: "~/.bashrc", desc: "每开一个交互 shell 都跑：alias、PS1 提示符、HISTSIZE、export EDITOR。改了它当场 source ~/.bashrc 就生效", example: "source ~/.bashrc" },
    { cmd: "systemd unit 三段", desc: "[Unit] 是什么/依赖谁（Description、After）；[Service] 怎么跑（Type、User、WorkingDirectory、EnvironmentFile、ExecStart、Restart）；[Install] 怎么开机自启（WantedBy —— enable 建的那个符号链接就是从这来的）", example: "systemctl cat check-disk" },
    { cmd: ".env / /etc/default/*（KEY=VALUE）", desc: "都是「一行一个 KEY=VALUE」：等号两边不许有空格，值不加引号，被程序逐行读进来（unit 的 EnvironmentFile=、pm2 的 env 文件）。部署上去「变量怎么没生效」多半就栽在这个格式上。本机这个形状的代表就是 /etc/environment；部署平台的 /etc/default/ops-chat 同格式", example: "cat /etc/environment" },
    { cmd: "~/projects/app/config.ini", desc: "ini 格式：用 [section] 分段，段里写 key = value。和 yml 的区别是它不靠缩进，靠方括号（这台机器上真有这个文件）", example: "cat ~/projects/app/config.ini" },
    { cmd: "/etc/ssh/sshd_config", desc: "一行一个「指令 值」：Port 22、PermitRootLogin prohibit-password、PasswordAuthentication yes。大小写敏感、# 是注释；改完必须重启 sshd 才生效，而且要先确认自己还能再登进去", example: "grep -v '^#' /etc/ssh/sshd_config" },
    { cmd: "/etc/os-release", desc: "发行版的身份卡，格式是 KEY=\"value\"：ID=ubuntu、VERSION_ID=\"22.04\"、VERSION_CODENAME=jammy。脚本判断系统版本读它，别去解析给人看的 /etc/issue", example: "cat /etc/os-release" },
    { cmd: "/etc/nginx/nginx.conf 的层级", desc: "最外层是 user / worker_processes 这样的全局指令；events{} 管连接数；http{} 里 include /etc/nginx/mime.types，再往下 server{ listen / server_name / root }。部署平台上那份多两行 include conf.d/*.conf —— 一行 include 决定还有哪些文件被加载进来", example: "cat /etc/nginx/nginx.conf" },
  ]},
  { category: "📦 打包压缩 tar", items: [
    { cmd: "tar -zcvf 包.tar.gz 目录", desc: "压缩：z=gzip 压缩 c=打包 v=打包时把文件名念出来 f=包的名字必须紧跟在 f 后面，一个字母都不能少", example: "tar -zcvf docs.tar.gz documents" },
    { cmd: "tar -zxvf 包.tar.gz -C 目录", desc: "解压到指定目录（x=解包，-C 指去哪落地；不加 -C 就地解）", example: "tar -zxvf docs.tar.gz -C /tmp" },
    { cmd: "tar -tf / -tzf 包", desc: "不解压，只看包内清单（t=列表，加 z 才能读 .tar.gz）", example: "tar -tzf docs.tar.gz" },
  ]},
  { category: "💽 磁盘与内存", items: [
    { cmd: "df [-h]", desc: "查看磁盘空间；不加 -h 给的是 1K 块（20971520），加了才换成人读的 20G —— 两个数是同一块盘", example: "df -h" },
    { cmd: "fdisk -l", desc: "查看磁盘分区详情（需要 root）", example: "sudo fdisk -l" },
    { cmd: "lsblk / blkid", desc: "查看块设备与设备 UUID", example: "lsblk" },
    { cmd: "free -h", desc: "查看内存使用", example: "free -h" },
    { cmd: "du [-s] [-h] [--max-depth=N] 目录", desc: "统计目录占用：默认逐个列出子目录（1K 块），-s 只给总计，-h 换人读单位，--max-depth=N 只看前 N 层", example: "du -sh /var/log" },
  ]},
  { category: "🧵 进程与系统", items: [
    { cmd: "ps aux", desc: "查看所有进程（含 PID / %CPU / 命令）", example: "ps aux" },
    { cmd: "top", desc: "实时刷新进程、负载、CPU、内存（q 退出）", example: "top" },
    { cmd: "uptime", desc: "查看运行时长与平均负载", example: "uptime" },
    { cmd: "uname -a / hostnamectl", desc: "查看内核与主机信息", example: "uname -a" },
    { cmd: "lscpu / lsblk", desc: "查看 CPU / 块设备信息", example: "lscpu" },
  ]},
  { category: "🌐 网络", items: [
    { cmd: "ip addr", desc: "查看网卡与 IP 地址", example: "ip addr" },
    { cmd: "ss -tulnp", desc: "查看监听端口（t=TCP u=UDP l=listen n=数字 p=进程）", example: "sudo ss -tulnp" },
    { cmd: "ping 主机", desc: "测试连通性", example: "ping -c 4 8.8.8.8" },
    { cmd: "dmesg", desc: "查看内核日志（硬件、驱动问题）", example: "dmesg | tail" },
  ]},
  { category: "🛡 防火墙", items: [
    { cmd: "ufw status [verbose|numbered]", desc: "Ubuntu 日常门面的状态：verbose 看默认策略，numbered 看规则编号（都要 root）", example: "sudo ufw status verbose" },
    { cmd: "ufw default deny incoming", desc: "默认拒绝入站（加固第一步：先定策略，再放行，最后 enable）", example: "sudo ufw default deny incoming" },
    { cmd: "ufw allow / deny 端口", desc: "放行 / 拒绝端口（也可写服务名：ssh、http）", example: "sudo ufw allow 22/tcp" },
    { cmd: "ufw allow from 网段", desc: "只允许某个来源（白名单），可再限定端口", example: "sudo ufw allow from 192.168.1.0/24 to any port 22" },
    { cmd: "ufw delete 规则", desc: "按原样再写一遍来删规则", example: "sudo ufw delete deny 3306/tcp" },
    { cmd: "ufw enable / disable / reload", desc: "开机 / 关掉 / 重载（reload 会用配置重建内核表）", example: "sudo ufw enable" },
    { cmd: "iptables -L [-n] [--line-numbers]", desc: "看内核里真正生效的规则：-n 显示数字端口，--line-numbers 带行号（删规则要用）", example: "sudo iptables -L -n --line-numbers" },
    { cmd: "iptables -S", desc: "按「规则语法」打印整张表（和 ufw 的视角不一样，这才是底层真相）", example: "sudo iptables -S" },
    { cmd: "iptables -A/-I 链 规则 -j 动作", desc: "加一条规则：-j ACCEPT 放行 / -j DROP 丢弃；手工加的规则重启就没了", example: "sudo iptables -A INPUT -s 203.0.113.7 -j DROP" },
    { cmd: "iptables -D 链 行号", desc: "按行号删规则（应急时最常用）", example: "sudo iptables -D INPUT 1" },
    { cmd: "iptables -F / -P 链 策略", desc: "-F 清空规则；-P 改链的默认策略（INPUT DROP 就是默认拒绝）", example: "sudo iptables -P INPUT DROP" },
    { cmd: "iptables-save > 文件", desc: "把当前生效的规则存成文件 —— iptables 的持久化就靠这一步", example: "sudo iptables-save > /etc/iptables/rules.v4" },
    { cmd: "firewall-cmd --state / --list-all", desc: "CentOS 那套：看运行状态 / 看 public 区的服务与端口", example: "sudo firewall-cmd --list-all" },
    { cmd: "firewall-cmd --add-port=端口/协议", desc: "临时放行一个端口（只进运行时区）", example: "sudo firewall-cmd --add-port=8080/tcp" },
    { cmd: "firewall-cmd --permanent --reload", desc: "加 --permanent 才写进永久配置，再 reload 让运行时区跟它一致 —— 不加 reload 规则等于没生效", example: "sudo firewall-cmd --add-port=8080/tcp --permanent && sudo firewall-cmd --reload" },
    { cmd: "firewall-cmd --remove-port", desc: "移除端口（规则本来不存在会报 Warning: NOT_ENABLED）", example: "sudo firewall-cmd --remove-port=8080/tcp" },
  ]},
  { category: "🔌 会话与环境", items: [
    { cmd: "env / printenv", desc: "查看环境变量（PATH、HOME、USER）", example: "env" },
    { cmd: "export NAME=value", desc: "设置环境变量（只在当前会话有效）", example: "export DB_HOST=10.0.0.1" },
    { cmd: "source 文件", desc: "重新加载配置文件，让修改立即生效", example: "source ~/.bashrc" },
    { cmd: "history", desc: "查看历史命令（↑↓ 也能翻）", example: "history" },
    { cmd: "mount / umount", desc: "挂载 / 卸载设备（需要 root）", example: "sudo mount /dev/sdb1 /mnt/usb" },
    { cmd: "whoami / hostname", desc: "我是谁 / 这台机器叫什么", example: "whoami" },
    { cmd: "clear", desc: "清屏", example: "clear" },
  ]},
];

const gitGuide: GuideCategory[] = [
  { category: "🔀 仓库基础", items: [
    { cmd: "git init", desc: "把当前目录变成 Git 仓库（生成 .git）", example: "git init" },
    { cmd: "git status", desc: "看工作区/暂存区现在是什么状态", example: "git status" },
    { cmd: "git config user.name", desc: "配置提交者身份（只需要一次）", example: "git config user.name \"Student\"" },
    { cmd: "git clone 地址", desc: "把远程仓库完整复制到本地", example: "git clone https://x/y.git" },
  ]},
  { category: "📥 提交三步走", items: [
    { cmd: "git add 文件", desc: "把改动放进暂存区（. 表示全部）", example: "git add ." },
    { cmd: "git commit -m \"说明\"", desc: "把暂存区内容做成一次提交", example: "git commit -m \"fix: 修复登录\" " },
    { cmd: "git diff", desc: "看还没暂存的改动内容", example: "git diff" },
    { cmd: "git log --oneline", desc: "查看提交历史", example: "git log --oneline" },
    { cmd: "git stash", desc: "把当前改动临时收起来，稍后再取回", example: "git stash" },
  ]},
  { category: "🌿 分支", items: [
    { cmd: "git branch", desc: "列出分支 / 新建分支", example: "git branch feature" },
    { cmd: "git switch 分支", desc: "切换分支（旧写法 git checkout）", example: "git switch main" },
    { cmd: "git merge 分支", desc: "把指定分支合并进当前分支", example: "git merge feature" },
    { cmd: "git rebase 分支", desc: "把当前分支的提交挪到目标分支之后（历史更直）", example: "git rebase main" },
    { cmd: "git cherry-pick 提交", desc: "只把某一个提交搬到当前分支", example: "git cherry-pick a1b2c3d" },
  ]},
  { category: "☁️ 远程协作", items: [
    { cmd: "git remote add origin 地址", desc: "给本地仓库绑定远程地址", example: "git remote add origin https://x/y.git" },
    { cmd: "git push -u origin main", desc: "把本地提交推送到远程", example: "git push -u origin main" },
    { cmd: "git pull", desc: "拉取远程更新并合并到本地", example: "git pull" },
    { cmd: "git fetch", desc: "只取回远程信息，不改本地文件", example: "git fetch" },
  ]},
  { category: "⏪ 撤销与排查", items: [
    { cmd: "git log --graph --oneline", desc: "图形化看分支与合并历史", example: "git log --graph --oneline" },
    { cmd: "git revert 提交", desc: "生成一个反向提交来抵消某次改动（安全）", example: "git revert a1b2c3d" },
    { cmd: "git reset --hard 提交", desc: "回退到指定提交（⚠️ 丢弃本地改动）", example: "git reset --hard HEAD~1" },
    { cmd: "git reflog", desc: "查看所有 HEAD 移动记录，救回误删的提交", example: "git reflog" },
    { cmd: "git blame 文件", desc: "逐行查看是谁、哪次提交改的", example: "git blame app.js" },
    { cmd: "git tag v1.0", desc: "给当前提交打标签（发布版本）", example: "git tag v1.0" },
  ]},
];

const windowsGuide: GuideCategory[] = [
  { category: "📁 文件与目录", items: [
    { cmd: "Get-Location", desc: "显示当前路径（等价 pwd）", example: "Get-Location" },
    { cmd: "Get-ChildItem", desc: "列出目录内容（等价 dir / ls）", example: "Get-ChildItem -Force" },
    { cmd: "Set-Location 路径", desc: "切换目录（等价 cd）", example: "Set-Location C:\\Windows" },
    { cmd: "New-Item 名称 -ItemType File", desc: "新建文件或目录（目录用 -ItemType Directory）", example: "New-Item log.txt -ItemType File" },
    { cmd: "Copy-Item 源 目标", desc: "复制（目录加 -Recurse）", example: "Copy-Item a.txt C:\\Temp\\" },
    { cmd: "Move-Item 源 目标", desc: "移动 / 重命名", example: "Move-Item a.txt b.txt" },
    { cmd: "Remove-Item 目标", desc: "删除（目录加 -Recurse）", example: "Remove-Item temp -Recurse" },
    { cmd: "Test-Path 路径", desc: "判断路径是否存在（True/False）", example: "Test-Path C:\\Temp" },
  ]},
  { category: "📄 内容与搜索", items: [
    { cmd: "Get-Content 文件", desc: "读取文件内容（等价 cat/type）", example: "Get-Content app.log" },
    { cmd: "Get-Content -Tail 20", desc: "只看末尾 20 行", example: "Get-Content app.log -Tail 20" },
    { cmd: "Set-Content 文件 内容", desc: "写入文件（覆盖）", example: "Set-Content notes.txt \"hello\"" },
    { cmd: "Add-Content 文件 内容", desc: "追加写入文件", example: "Add-Content notes.txt \"more\"" },
    { cmd: "Select-String 关键词", desc: "在文件里搜索文本（等价 grep）", example: "Select-String -Path *.log -Pattern error" },
  ]},
  { category: "⚙️ 服务与进程", items: [
    { cmd: "Get-Service", desc: "列出所有服务及状态", example: "Get-Service | Where-Object Status -eq Running" },
    { cmd: "Start-Service 名称", desc: "启动服务（需要管理员权限）", example: "Start-Service W32Time" },
    { cmd: "Stop-Service 名称", desc: "停止服务", example: "Stop-Service W32Time" },
    { cmd: "Restart-Service 名称", desc: "重启服务", example: "Restart-Service W32Time" },
    { cmd: "Get-Process", desc: "查看进程（CPU / 内存占用）", example: "Get-Process | Sort-Object CPU -Desc" },
    { cmd: "Stop-Process -Name 名称", desc: "结束进程（等价 taskkill）", example: "Stop-Process -Name notepad" },
    { cmd: "Get-ScheduledTask", desc: "查看计划任务（等价 Linux crontab）", example: "Get-ScheduledTask" },
  ]},
  { category: "🌐 网络", items: [
    { cmd: "Test-Connection 主机", desc: "测试连通性（等价 ping）", example: "Test-Connection 8.8.8.8 -Count 4" },
    { cmd: "Get-NetIPConfiguration", desc: "查看 IP 配置（等价 ipconfig）", example: "Get-NetIPConfiguration" },
    { cmd: "Get-NetTCPConnection", desc: "查看 TCP 连接与监听端口（等价 netstat）", example: "Get-NetTCPConnection -State Listen" },
    { cmd: "Resolve-DnsName 域名", desc: "DNS 解析（等价 nslookup）", example: "Resolve-DnsName example.com" },
  ]},
  { category: "💽 系统与磁盘", items: [
    { cmd: "Get-Volume", desc: "查看磁盘分区与剩余空间", example: "Get-Volume" },
    { cmd: "Get-Disk", desc: "查看物理磁盘", example: "Get-Disk" },
    { cmd: "Get-ComputerInfo", desc: "查看系统信息（版本、内存、启动时间）", example: "Get-ComputerInfo" },
    { cmd: "Get-HotFix", desc: "查看已安装的系统补丁", example: "Get-HotFix" },
    { cmd: "Get-EventLog / Get-WinEvent", desc: "查看事件日志（排障必看）", example: "Get-EventLog -LogName System -Newest 20" },
    { cmd: "Get-Counter", desc: "查看性能计数器（CPU / 磁盘队列）", example: "Get-Counter \"\\Processor(_Total)\\% Processor Time\"" },
  ]},
];

const dockerGuide: GuideCategory[] = [
  { category: "🖼 镜像", items: [
    { cmd: "docker pull 镜像:标签", desc: "从仓库下载镜像", example: "docker pull nginx:latest" },
    { cmd: "docker images", desc: "列出本地镜像", example: "docker images" },
    { cmd: "docker build -t 名称 .", desc: "用 Dockerfile 构建镜像", example: "docker build -t myapp:v1 ." },
    { cmd: "docker tag 源 新名:标签", desc: "给镜像打标签", example: "docker tag myapp:v1 registry/myapp:v1" },
    { cmd: "docker rmi 镜像", desc: "删除镜像", example: "docker rmi nginx:latest" },
    { cmd: "docker save / load", desc: "把镜像导出成文件 / 从文件导入", example: "docker save -o a.tar myapp:v1" },
  ]},
  { category: "📦 容器", items: [
    { cmd: "docker run -d -p 宿主:容器 镜像", desc: "后台启动容器并做端口映射", example: "docker run -d -p 8080:80 nginx" },
    { cmd: "docker ps [-a]", desc: "列出运行中容器；-a 含已停止", example: "docker ps -a" },
    { cmd: "docker logs 容器", desc: "查看容器日志（-f 实时跟踪）", example: "docker logs -f web" },
    { cmd: "docker exec -it 容器 bash", desc: "进容器里执行命令", example: "docker exec -it web bash" },
    { cmd: "docker inspect 容器", desc: "查看容器详细配置（IP、挂载、环境变量）", example: "docker inspect web" },
    { cmd: "docker stop / start / restart", desc: "停止 / 启动 / 重启容器", example: "docker restart web" },
    { cmd: "docker rm 容器", desc: "删除容器（先停止）", example: "docker rm web" },
    { cmd: "docker stats / top", desc: "查看容器资源占用 / 容器内进程", example: "docker stats" },
    { cmd: "docker cp 容器:路径 本地", desc: "在容器和主机之间复制文件", example: "docker cp web:/etc/nginx/nginx.conf ." },
  ]},
  { category: "💾 卷与网络", items: [
    { cmd: "docker volume create 名称", desc: "创建数据卷（数据持久化）", example: "docker volume create data" },
    { cmd: "docker volume ls / inspect", desc: "查看卷列表 / 卷详情", example: "docker volume inspect data" },
    { cmd: "docker network ls", desc: "列出网络", example: "docker network ls" },
    { cmd: "docker network create 名称", desc: "创建自定义网络（容器间可互相解析名字）", example: "docker network create appnet" },
    { cmd: "docker network connect 网络 容器", desc: "把容器接入某个网络", example: "docker network connect appnet web" },
  ]},
  { category: "🧹 清理与编排", items: [
    { cmd: "docker system df", desc: "查看镜像/容器/卷占用空间", example: "docker system df" },
    { cmd: "docker system prune -a", desc: "清理无用镜像与容器（⚠️ 谨慎）", example: "docker system prune -a" },
    { cmd: "docker compose up -d", desc: "按 compose 文件启动整套服务", example: "docker compose up -d" },
    { cmd: "docker compose ps / down", desc: "查看编排状态 / 停止并移除", example: "docker compose down" },
    { cmd: "docker service / swarm", desc: "集群模式：创建服务、扩容副本", example: "docker service create --replicas 3 nginx" },
  ]},
];

/* ── 部署实战：这台机器上「把应用发出去」要用的命令 ── */
const deployGuide: GuideCategory[] = [
  { category: "🏗️ 构建产物", items: [
    { cmd: "mvn clean package [-DskipTests]", desc: "打 Spring Boot 的 jar，产物落在 target/ 下；-DskipTests 跳过测试", example: "mvn clean package -DskipTests" },
    { cmd: "go build -o bin/ops-api ./cmd/api", desc: "编译 Go 服务（静态二进制，成功时一个字都不打）", example: "go build -o bin/ops-api ./cmd/api" },
    { cmd: "npm ci / pnpm install", desc: "按 lock 文件装依赖（流水线里用 ci 而不是 install）", example: "pnpm install" },
    { cmd: "npm run build / pnpm build", desc: "前端打包：Vite 出 dist/、Nuxt 出 .output/、Next 出 .next/", example: "pnpm build" },
    { cmd: "python3 -m venv .venv", desc: "建虚拟环境（别把依赖装进系统 Python）", example: "python3 -m venv .venv" },
    { cmd: "pip install -r requirements.txt", desc: "装 Python 依赖", example: ".venv/bin/pip install -r requirements.txt" },
  ]},
  { category: "⚙️ systemd 守护", items: [
    { cmd: "systemctl daemon-reload", desc: "写完 unit 文件必须来一发，否则 systemctl 压根不认识这个单元（报 Unit not found）", example: "sudo systemctl daemon-reload" },
    { cmd: "systemctl start / stop / restart 单元", desc: "起停服务；成功时静默，失败才打「Job for xx failed」", example: "sudo systemctl start ops-api" },
    { cmd: "systemctl enable --now 单元", desc: "设开机自启并立刻启动（--now 就是「顺手起一下」）", example: "sudo systemctl enable --now ops-api" },
    { cmd: "systemctl status 单元", desc: "看单元状态：Loaded / Active / Main PID / 最近几条日志", example: "systemctl status ops-api" },
    { cmd: "systemctl reload nginx", desc: "按新配置热加载（不断连接）；配置有错会被拒，线上继续用旧配置", example: "sudo systemctl reload nginx" },
    { cmd: "journalctl -u 单元 -n 50", desc: "看某个服务的日志（它读的就是应用自己的日志文件）", example: "journalctl -u ops-api -n 50" },
  ]},
  { category: "🌐 nginx", items: [
    { cmd: "nginx -t", desc: "只校验配置语法（改完配置先跑它，别直接 reload）", example: "sudo nginx -t" },
    { cmd: "nginx -T", desc: "校验并把所有生效的配置原文打出来（想知道 nginx 到底读了什么就用它）", example: "sudo nginx -T" },
    { cmd: "nginx -s reload", desc: "给 master 发 HUP，等同于 systemctl reload nginx", example: "sudo nginx -s reload" },
    { cmd: "proxy_pass http://127.0.0.1:8081;", desc: "反代：location 前缀 + proxy_pass 上游（端口写错就是 502）", example: "location /api/ { proxy_pass http://127.0.0.1:8081; }" },
    { cmd: "try_files $uri $uri/ /index.html", desc: "SPA 深链接的关键：文件找不到就交给 index.html（少了它刷新页面就 404）", example: "try_files $uri $uri/ /index.html;" },
    { cmd: "alias /var/www/admin/", desc: "子目录部署：alias 把 location 前缀整段换掉，结尾斜杠必须和 location 对上", example: "location /admin/ { alias /var/www/admin/; }" },
  ]},
  { category: "🔎 现场排查", items: [
    { cmd: "ss -lntp", desc: "谁在听哪个端口（应用到底起没起来，看它最快）", example: "ss -lntp" },
    { cmd: "curl -I http://localhost/", desc: "只发头，看状态码：200 / 404 / 502 一眼分明", example: "curl -I http://localhost/" },
    { cmd: "curl -s localhost:8080/actuator/health", desc: "直连应用端口、绕开 nginx，判断是应用的问题还是反代的问题", example: "curl -s localhost:8080/actuator/health" },
    { cmd: "tail -n 30 /var/log/nginx/error.log", desc: "nginx 错误日志：502 的原因（connect() failed）就写在这儿", example: "tail -n 30 /var/log/nginx/error.log" },
    { cmd: "ps aux | grep -E 'java|ops-api'", desc: "看进程还在不在、PID 是多少", example: "ps aux | grep java" },
    { cmd: "kill -9 PID", desc: "停掉跑飞的老进程（-9 不给它留遗言，日志里不会有正常关闭的记录）", example: "kill -9 2417" },
    { cmd: "which java / node / go", desc: "确认命令装在哪、在不在 PATH 里", example: "which java" },
  ]},
  { category: "🚀 pm2 与容器", items: [
    { cmd: "pm2 start ecosystem.config.js", desc: "按生态文件把 Node 应用带起来（--env production 选环境）", example: "pm2 start ecosystem.config.js --env production" },
    { cmd: "pm2 list / logs / save", desc: "看列表 / 看日志 / 存进程列表（重启后 pm2 resurrect 拉回来）", example: "pm2 save" },
    { cmd: "pm2 startup", desc: "生成开机自启命令（照它给的那行 sudo 再敲一遍）", example: "pm2 startup" },
    { cmd: "docker build -t 名称:标签 .", desc: "按 Dockerfile 构建镜像", example: "docker build -t ops-web:v1 ." },
    { cmd: "docker run -d -p 3000:3000 镜像", desc: "后台跑容器并映射端口", example: "sudo docker run -d -p 3000:3000 ops-web:v1" },
  ]},
];

export const commandGuide: Record<PlatformId, GuideCategory[]> = {
  linux: linuxGuide,
  git: gitGuide,
  windows: windowsGuide,
  docker: dockerGuide,
  deploy: deployGuide,
};

/** 命令名 → 手册条目（用于「本关工具」与关卡速查） */
export function findGuideItem(platform: PlatformId, name: string): GuideItem | null {
  const target = name.toLowerCase().split(" ")[0];
  for (const group of commandGuide[platform]) {
    for (const item of group.items) {
      const head = item.cmd.toLowerCase().split(" ")[0];
      if (head === target) return item;
    }
  }
  return null;
}

/** 关键词搜索：命令、说明、例子都能命中 */
export function searchGuide(platform: PlatformId, keyword: string): GuideCategory[] {
  const key = keyword.trim().toLowerCase();
  const groups = commandGuide[platform];
  if (!key) return groups;
  return groups
    .map((group) => ({
      category: group.category,
      items: group.items.filter((item) =>
        item.cmd.toLowerCase().includes(key) ||
        item.desc.toLowerCase().includes(key) ||
        (item.example ?? "").toLowerCase().includes(key),
      ),
    }))
    .filter((group) => group.items.length > 0);
}
