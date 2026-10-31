/* ═══════════════════════════════════════════════════════════════
   Tab Completion Engine — Command + Path + Similar suggestion
   ═══════════════════════════════════════════════════════════════ */

import type { PlatformId } from './platforms';

// ─── Command descriptions per platform ───────────────────────

export interface CommandInfo {
  name: string;
  desc: string;
}

export const commandDescriptions: Record<PlatformId, CommandInfo[]> = {
  linux: [
    { name: 'pwd', desc: 'print working directory' },
    { name: 'whoami', desc: 'print the current user' },
    { name: 'hostname', desc: 'show the host name' },
    { name: 'ls', desc: 'list directory contents' },
    { name: 'll', desc: 'list directory contents (long format, all files)' },
    { name: 'ls -a', desc: 'include the hidden dot files' },
    { name: 'ls -l', desc: 'long listing: mode, owner, exact bytes' },
    { name: 'ls -lh', desc: 'long listing with human readable sizes' },
    { name: 'ls -la', desc: 'long listing including hidden files' },
    { name: 'ls -lah', desc: 'hidden files + readable sizes (the usual check)' },
    { name: 'cd', desc: 'change directory' },
    { name: 'cat', desc: 'print file contents' },
    { name: 'head', desc: 'first lines of a file' },
    { name: 'head -c', desc: 'first bytes of a file' },
    { name: 'tail', desc: 'last lines of a file' },
    { name: 'tail -f', desc: 'follow a growing file' },
    { name: 'tail -c', desc: 'last bytes of a file' },
    { name: 'grep', desc: 'search inside files' },
    { name: 'grep -c', desc: 'count matching lines instead of printing them' },
    { name: 'grep -l', desc: 'list only the file names that match' },
    { name: 'grep -v', desc: 'invert: print the lines that do NOT match' },
    { name: 'grep -w', desc: 'match whole words only' },
    { name: 'grep -i', desc: 'ignore case' },
    { name: 'find', desc: 'find files' },
    { name: 'cp', desc: 'copy files' },
    { name: 'cp -v', desc: 'copy and say what it moved' },
    { name: 'mv', desc: 'move or rename files' },
    { name: 'mv -v', desc: 'move and say what it renamed' },
    { name: 'mkdir', desc: 'create directories' },
    { name: 'touch', desc: 'create an empty file' },
    { name: 'rm', desc: 'remove files or directories' },
    { name: 'rm -f', desc: 'remove quietly, missing files are not an error' },
    { name: 'rm -r', desc: 'remove a directory and its contents' },
    { name: 'rm -v', desc: 'remove and say what disappeared' },
    { name: 'ln', desc: 'create links' },
    { name: 'chmod', desc: 'change file mode bits' },
    { name: 'chown', desc: 'change file owner and group' },
    { name: 'echo', desc: 'print text' },
    { name: 'less', desc: 'view a file page by page (space/b, /search, q)' },
    { name: 'more', desc: 'view a file page by page (older, fewer keys)' },
    { name: 'vim', desc: 'text editor' },
    { name: 'vi', desc: 'text editor' },
    { name: 'tar', desc: 'archive files' },
    { name: 'tar -cf', desc: 'create an archive' },
    { name: 'tar -cvf', desc: 'create an archive, list members as it goes' },
    { name: 'tar -tf', desc: 'list what is inside an archive' },
    { name: 'tar -tzf', desc: 'list what is inside a gzipped archive' },
    { name: 'tar -xzf', desc: 'extract a gzipped archive' },
    { name: 'tar -zcf', desc: 'create a gzipped archive' },
    { name: 'ps', desc: 'report process status' },
    { name: 'top', desc: 'live process view' },
    { name: 'df', desc: 'report file system disk space (1K blocks)' },
    { name: 'df -h', desc: 'disk space with human readable sizes' },
    { name: 'du', desc: 'estimate file space usage (1K blocks)' },
    { name: 'du -sh', desc: 'total size of one directory, readable' },
    { name: 'du -s', desc: 'total size only, no per-file lines' },
    { name: 'free', desc: 'show memory usage' },
    { name: 'uptime', desc: 'show uptime and load' },
    { name: 'uname', desc: 'print system information' },
    { name: 'hostnamectl', desc: 'show host details' },
    { name: 'lscpu', desc: 'show CPU information' },
    { name: 'lsblk', desc: 'list block devices' },
    { name: 'blkid', desc: 'show block device UUIDs' },
    { name: 'ip', desc: 'show addresses and routes' },
    { name: 'ifconfig', desc: 'configure network interfaces' },
    { name: 'ss', desc: 'list sockets' },
    { name: 'netstat', desc: 'network statistics' },
    { name: 'fdisk', desc: 'partition table tool' },
    { name: 'dmesg', desc: 'print kernel messages' },
    { name: 'sysctl', desc: 'kernel parameters' },
    { name: 'ulimit', desc: 'resource limits' },
    { name: 'env', desc: 'show environment' },
    { name: 'printenv', desc: 'print environment variables' },
    { name: 'export', desc: 'set an environment variable' },
    { name: 'source', desc: 'run a shell script in this shell' },
    { name: 'mount', desc: 'mount a file system' },
    { name: 'umount', desc: 'unmount a file system' },
    { name: 'systemctl', desc: 'control systemd services' },
    { name: 'crontab', desc: 'scheduled tasks' },
    { name: 'sudo', desc: 'run a command as root' },
    { name: 'su', desc: 'switch user' },
    { name: 'exit', desc: 'leave this shell' },
    { name: 'history', desc: 'command history' },
    { name: 'clear', desc: 'clear the screen' },
    { name: 'help', desc: 'list supported commands' },
    { name: 'reboot', desc: 'reboot the machine' },
    { name: 'poweroff', desc: 'power off the machine' },
    { name: 'shutdown', desc: 'shut the machine down' },
    { name: 'wc', desc: 'count lines, words, bytes' },
    { name: 'wc -l', desc: 'count lines' },
    { name: 'wc -w', desc: 'count words' },
    { name: 'wc -c', desc: 'count bytes' },
    { name: 'sort', desc: 'sort lines' },
    { name: 'uniq', desc: 'drop repeated lines' },
    { name: 'ufw', desc: 'simple frontend for the firewall' },
    { name: 'ufw status', desc: 'show what ufw lets through' },
    { name: 'ufw verbose', desc: 'status with the default policies' },
    { name: 'ufw numbered', desc: 'status with rule numbers' },
    { name: 'ufw enable', desc: 'turn the firewall on' },
    { name: 'ufw disable', desc: 'turn the firewall off' },
    { name: 'ufw default deny', desc: 'block everything by default' },
    { name: 'ufw default allow', desc: 'allow everything by default' },
    { name: 'ufw allow', desc: 'open a port or service' },
    { name: 'ufw deny', desc: 'block a port or source' },
    { name: 'ufw delete', desc: 'remove a rule' },
    { name: 'ufw reload', desc: 're-read the saved rules' },
    { name: 'iptables', desc: 'the real netfilter rules' },
    { name: 'iptables -L', desc: 'list the rules in the kernel' },
    { name: 'iptables -L -n', desc: 'list rules with numeric ports' },
    { name: 'iptables -L --line-numbers', desc: 'list rules with their numbers' },
    { name: 'iptables -S', desc: 'show rules as commands' },
    { name: 'iptables -A', desc: 'append a rule' },
    { name: 'iptables -I', desc: 'insert a rule at a position' },
    { name: 'iptables -D', desc: 'delete a rule' },
    { name: 'iptables -F', desc: 'flush every rule' },
    { name: 'iptables -P', desc: 'set the default policy' },
    { name: 'iptables-save', desc: 'dump the rules as a file' },
    { name: 'firewall-cmd', desc: 'the firewalld frontend (CentOS)' },
    { name: 'firewall-cmd --state', desc: 'is firewalld running' },
    { name: 'firewall-cmd --list-all', desc: 'show the active zone' },
    { name: 'firewall-cmd --list-ports', desc: 'ports open in the active zone' },
    { name: 'firewall-cmd --add-port', desc: 'open a port' },
    { name: 'firewall-cmd --remove-port', desc: 'close a port' },
    { name: 'firewall-cmd --add-service', desc: 'open a named service' },
    { name: 'firewall-cmd --permanent', desc: 'write the change to disk' },
    { name: 'firewall-cmd --reload', desc: 'reload the saved rules' },
    { name: 'firewall-cmd --runtime-to-permanent', desc: 'save the running rules' },
  ],
  git: [
    { name: 'git init', desc: 'create an empty repository' },
    { name: 'git status', desc: 'show the working tree status' },
    { name: 'git add .', desc: 'stage every change' },
    { name: 'git add', desc: 'stage a file' },
    { name: 'git commit -m', desc: 'record changes' },
    { name: 'git log', desc: 'show commit history' },
    { name: 'git log --oneline', desc: 'one line per commit' },
    { name: 'git log --graph', desc: 'history as a graph' },
    { name: 'git diff', desc: 'show changes' },
    { name: 'git show', desc: 'show a commit' },
    { name: 'git branch', desc: 'list branches' },
    { name: 'git branch -d', desc: 'delete a branch' },
    { name: 'git switch', desc: 'switch branches' },
    { name: 'git merge', desc: 'join branches together' },
    { name: 'git rebase', desc: 'reapply commits on top' },
    { name: 'git reset', desc: 'reset current HEAD' },
    { name: 'git reset --soft', desc: 'undo the commit, keep changes' },
    { name: 'git checkout --', desc: 'discard working tree changes' },
    { name: 'git revert HEAD', desc: 'make an inverse commit' },
    { name: 'git stash', desc: 'shelve uncommitted work' },
    { name: 'git stash list', desc: 'list stashed work' },
    { name: 'git stash pop', desc: 'restore stashed work' },
    { name: 'git remote add', desc: 'add a remote' },
    { name: 'git remote -v', desc: 'list remotes' },
    { name: 'git push', desc: 'upload local commits' },
    { name: 'git pull', desc: 'fetch and merge upstream' },
    { name: 'git fetch', desc: 'download remote refs' },
    { name: 'git tag', desc: 'list tags' },
    { name: 'git tag -a', desc: 'create an annotated tag' },
    { name: 'git clone', desc: 'clone a repository' },
    { name: 'git cherry-pick', desc: 'apply a single commit' },
    { name: 'git bisect', desc: 'binary search for a bug' },
    { name: 'git blame', desc: 'who changed each line' },
    { name: 'git reflog', desc: 'reference log' },
    { name: 'git config', desc: 'get and set options' },
    { name: 'git edit', desc: 'edit a file (simulated)' },
    { name: 'git help', desc: 'show supported commands' },
  ],
  windows: [
    { name: 'Get-Location', desc: 'print the current path' },
    { name: 'Set-Location', desc: 'change directory' },
    { name: 'Get-ChildItem', desc: 'list directory contents' },
    { name: 'New-Item', desc: 'create a file or directory' },
    { name: 'Copy-Item', desc: 'copy an item' },
    { name: 'Move-Item', desc: 'move an item' },
    { name: 'Remove-Item', desc: 'delete an item' },
    { name: 'Get-Content', desc: 'read a file' },
    { name: 'Set-Content', desc: 'write a file' },
    { name: 'Get-Process', desc: 'list processes' },
    { name: 'Get-Service', desc: 'list services' },
    { name: 'Start-Service', desc: 'start a service' },
    { name: 'Stop-Service', desc: 'stop a service' },
    { name: 'Restart-Service', desc: 'restart a service' },
    { name: 'Test-Connection', desc: 'ping a host' },
    { name: 'Get-NetIPConfiguration', desc: 'show IP configuration' },
    { name: 'Get-NetTCPConnection', desc: 'show TCP connections' },
    { name: 'Get-ComputerInfo', desc: 'show system information' },
    { name: 'Get-Volume', desc: 'list volumes' },
    { name: 'Get-HotFix', desc: 'list installed updates' },
    { name: 'Get-ScheduledTask', desc: 'list scheduled tasks' },
    { name: 'Start-ScheduledTask', desc: 'run a scheduled task' },
    { name: 'Get-EventLog', desc: 'read the event log' },
    { name: 'Get-WinEvent', desc: 'read Windows events' },
    { name: 'Compress-Archive', desc: 'create a zip archive' },
    { name: 'Expand-Archive', desc: 'extract a zip archive' },
    { name: 'Get-NetFirewallRule', desc: 'list firewall rules' },
    { name: 'Get-LocalUser', desc: 'list local users' },
    { name: 'Get-LocalGroup', desc: 'list local groups' },
    { name: 'Get-Disk', desc: 'list disks' },
    { name: 'Get-Partition', desc: 'list partitions' },
    { name: 'Get-Counter', desc: 'performance counters' },
    { name: 'ping', desc: 'ping a host' },
    { name: 'tracert', desc: 'trace the route' },
    { name: 'nslookup', desc: 'query DNS' },
    { name: 'ipconfig', desc: 'IP configuration' },
    { name: 'hostname', desc: 'show the host name' },
    { name: 'systeminfo', desc: 'system information' },
    { name: 'tasklist', desc: 'list processes' },
    { name: 'taskkill', desc: 'kill a process' },
    { name: 'sfc', desc: 'system file checker' },
    { name: 'chkdsk', desc: 'check the disk' },
    { name: 'reg query', desc: 'read the registry' },
    { name: 'dir', desc: 'list directory (alias)' },
    { name: 'ls', desc: 'list directory (alias)' },
    { name: 'cd', desc: 'change directory (alias)' },
    { name: 'pwd', desc: 'current path (alias)' },
    { name: 'type', desc: 'read a file (alias)' },
    { name: 'help', desc: 'list supported commands' },
    { name: 'clear', desc: 'clear the screen' },
  ],
  docker: [
    { name: 'docker --version', desc: 'show the Docker version' },
    { name: 'docker info', desc: 'display system-wide information' },
    { name: 'docker pull', desc: 'download an image' },
    { name: 'docker images', desc: 'list images' },
    { name: 'docker build', desc: 'build an image' },
    { name: 'docker run', desc: 'run a container' },
    { name: 'docker run -d', desc: 'run detached' },
    { name: 'docker ps', desc: 'list running containers' },
    { name: 'docker ps -a', desc: 'list all containers' },
    { name: 'docker logs', desc: 'fetch container logs' },
    { name: 'docker exec', desc: 'run a command in a container' },
    { name: 'docker exec -it', desc: 'open a shell in a container' },
    { name: 'docker inspect', desc: 'low-level object information' },
    { name: 'docker stop', desc: 'stop a container' },
    { name: 'docker start', desc: 'start a container' },
    { name: 'docker restart', desc: 'restart a container' },
    { name: 'docker rm', desc: 'remove a container' },
    { name: 'docker rmi', desc: 'remove an image' },
    { name: 'docker volume create', desc: 'create a volume' },
    { name: 'docker volume ls', desc: 'list volumes' },
    { name: 'docker volume rm', desc: 'remove a volume' },
    { name: 'docker network ls', desc: 'list networks' },
    { name: 'docker network create', desc: 'create a network' },
    { name: 'docker network inspect', desc: 'inspect a network' },
    { name: 'docker network rm', desc: 'remove a network' },
    { name: 'docker system df', desc: 'show disk usage' },
    { name: 'docker system prune', desc: 'remove unused data' },
    { name: 'docker container prune', desc: 'remove stopped containers' },
    { name: 'docker compose up', desc: 'start the stack' },
    { name: 'docker compose down', desc: 'stop the stack' },
    { name: 'docker compose ps', desc: 'list stack services' },
    { name: 'docker stats', desc: 'live resource usage' },
    { name: 'docker top', desc: 'processes in a container' },
    { name: 'docker cp', desc: 'copy files to/from a container' },
    { name: 'docker save', desc: 'save an image to a tar' },
    { name: 'docker load', desc: 'load an image from a tar' },
    { name: 'docker tag', desc: 'tag an image' },
    { name: 'docker push', desc: 'upload an image' },
    { name: 'docker login', desc: 'authenticate to a registry' },
    { name: 'docker swarm init', desc: 'initialize a swarm' },
    { name: 'docker service create', desc: 'create a service' },
    { name: 'docker service ls', desc: 'list services' },
    { name: 'docker stack deploy', desc: 'deploy a stack' },
    { name: 'help', desc: 'list supported commands' },
    { name: 'clear', desc: 'clear the screen' },
  ],
  deploy: [
    { name: 'ls', desc: 'list directory contents' },
    { name: 'cd', desc: 'change directory' },
    { name: 'cat', desc: 'print file contents' },
    { name: 'tail', desc: 'last lines of a file' },
    { name: 'tail -f', desc: 'follow the nginx error log live' },
    { name: 'grep', desc: 'search inside files' },
    { name: 'find', desc: 'find files' },
    { name: 'cp', desc: 'copy files (release dirs)' },
    { name: 'mv', desc: 'move or rename' },
    { name: 'ln -sfn', desc: 'flip the current symlink to a new release' },
    { name: 'chmod +x', desc: 'make a binary executable' },
    { name: 'chown', desc: 'change the owner (www-data for web roots)' },
    { name: 'vim', desc: 'edit the unit file / nginx config' },
    { name: 'mvn clean package', desc: 'build the Spring Boot jar' },
    { name: 'mvn package -DskipTests', desc: 'build without running tests' },
    { name: 'go build', desc: 'compile the Go service' },
    { name: 'go build -o bin/ops-api ./cmd/api', desc: 'compile into bin/' },
    { name: 'go mod tidy', desc: 'sync go.mod / go.sum' },
    { name: 'npm ci', desc: 'install dependencies from the lock file' },
    { name: 'pnpm install', desc: 'install dependencies (pnpm)' },
    { name: 'npm run build', desc: 'build the frontend (dist/)' },
    { name: 'pnpm build', desc: 'build the frontend (Nuxt/Next)' },
    { name: 'node', desc: 'run a Node entry file' },
    { name: 'python3 -m venv', desc: 'create a virtual environment' },
    { name: 'pip install -r', desc: 'install Python requirements' },
    { name: 'uvicorn', desc: 'run the FastAPI app' },
    { name: 'java -jar', desc: 'run the Spring Boot jar' },
    { name: 'systemctl daemon-reload', desc: 'make systemd see a new unit file' },
    { name: 'systemctl start', desc: 'start a service' },
    { name: 'systemctl stop', desc: 'stop a service' },
    { name: 'systemctl restart', desc: 'restart a service' },
    { name: 'systemctl reload', desc: 'reload nginx without dropping connections' },
    { name: 'systemctl status', desc: 'service status and recent logs' },
    { name: 'systemctl enable --now', desc: 'enable at boot and start now' },
    { name: 'systemctl is-enabled', desc: 'check the boot setting' },
    { name: 'journalctl -u', desc: 'read one unit logs' },
    { name: 'journalctl -u ops-api -n 50', desc: 'last 50 lines of a unit' },
    { name: 'nginx -t', desc: 'test the nginx configuration' },
    { name: 'nginx -T', desc: 'dump the effective configuration' },
    { name: 'nginx -s reload', desc: 'reload nginx' },
    { name: 'ss -lntp', desc: 'who is listening on which port' },
    { name: 'curl', desc: 'make an HTTP request' },
    { name: 'curl -I', desc: 'headers only (status code)' },
    { name: 'curl -s', desc: 'silent (no progress meter)' },
    { name: 'ps aux', desc: 'list processes' },
    { name: 'kill', desc: 'stop a process by PID' },
    { name: 'kill -9', desc: 'kill without a graceful shutdown' },
    { name: 'pkill -f', desc: 'kill by command line pattern' },
    { name: 'which', desc: 'locate a command' },
    { name: 'pm2 start', desc: 'start a Node app under pm2' },
    { name: 'pm2 list', desc: 'list pm2 apps' },
    { name: 'pm2 logs', desc: 'tail pm2 logs' },
    { name: 'pm2 save', desc: 'save the pm2 process list' },
    { name: 'pm2 startup', desc: 'generate the boot script command' },
    { name: 'docker build', desc: 'build an image from the Dockerfile' },
    { name: 'docker run -d -p', desc: 'run a container with a port mapping' },
    { name: 'docker ps', desc: 'list containers' },
    { name: 'docker images', desc: 'list images' },
    { name: 'docker logs', desc: 'container logs' },
    { name: 'su', desc: 'switch user' },
    { name: 'sudo', desc: 'run one command as root' },
    { name: 'help', desc: 'list supported commands' },
    { name: 'clear', desc: 'clear the screen' },
  ],
};

// ─── Command completion ──────────────────────────────────────

export function completeCommand(prefix: string, platform: PlatformId): string[] {
  return commandsStartingWith(prefix, platform).map(c => c.name);
}

/** Tab 补全的候选（带命令说明，界面上按块铺给学生看） */
export function commandsStartingWith(prefix: string, platform: PlatformId): CommandInfo[] {
  const lower = prefix.toLowerCase();
  return commandDescriptions[platform].filter(c => c.name.toLowerCase().startsWith(lower));
}

/**
 * 真机 bash 按 Tab 是两阶段的：候选不唯一时先补到公共前缀，再按一次才把候选铺出来。
 * 返回 '' 表示这批候选已经没有公共前缀可补了 —— 这时该显示候选列表。
 */
export function longestCommonPrefix(values: string[]): string {
  if (!values.length) return '';
  let prefix = values[0];
  for (const value of values.slice(1)) {
    let i = 0;
    while (i < prefix.length && i < value.length && prefix[i].toLowerCase() === value[i].toLowerCase()) i += 1;
    prefix = prefix.slice(0, i);
    if (!prefix) break;
  }
  return prefix;
}

export function getCommandInfo(name: string, platform: PlatformId): string | null {
  const cmds = commandDescriptions[platform];
  const found = cmds.find(c => c.name === name || c.name.startsWith(name + ' '));
  return found ? found.desc : null;
}

// ─── Path completion ─────────────────────────────────────────

export function completePath(
  prefix: string,
  cwd: string,
  home: string,
  getNodeFn: (path: string) => { type: string; children?: Map<string, unknown> } | null,
  resolvePathFn: (cwd: string, target: string, home: string) => string,
): string[] {
  // Determine the directory to search and the partial filename
  let searchDir: string;
  let partial: string;

  if (prefix.includes('/')) {
    const lastSlash = prefix.lastIndexOf('/');
    const dirPart = prefix.slice(0, lastSlash) || '/';
    partial = prefix.slice(lastSlash + 1);
    searchDir = resolvePathFn(cwd, dirPart, home);
  } else {
    searchDir = cwd;
    partial = prefix;
  }

  const dirNode = getNodeFn(searchDir);
  if (!dirNode || dirNode.type !== 'dir' || !dirNode.children) return [];

  const results: string[] = [];
  for (const [name, child] of dirNode.children) {
    if (!name.startsWith(partial)) continue;
    const suffix = (child as { type: string }).type === 'dir' ? '/' : '';
    if (prefix.includes('/')) {
      const lastSlash = prefix.lastIndexOf('/');
      results.push(prefix.slice(0, lastSlash + 1) + name + suffix);
    } else {
      results.push(name + suffix);
    }
  }
  return results;
}

// ─── Similar command suggestion ──────────────────────────────

export function suggestSimilar(input: string, platform: PlatformId): string | null {
  const cmds = commandDescriptions[platform];
  const lower = input.toLowerCase().split(/\s+/)[0];

  let bestMatch: string | null = null;
  let bestDist = Infinity;

  for (const cmd of cmds) {
    const name = cmd.name.split(/\s+/)[0];
    const dist = levenshtein(lower, name.toLowerCase());
    if (dist < bestDist && dist <= 3) {
      bestDist = dist;
      bestMatch = cmd.name;
    }
  }
  return bestMatch;
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const d: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) d[i][0] = i;
  for (let j = 0; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
    }
  }
  return d[m][n];
}
