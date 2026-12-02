import { spawn, ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import {
  ProcessConfig,
  ProcessRuntime,
  ProcessStatus,
  ProcessMetrics,
} from '../types.js';
import { getLogsDirectory } from '../config.js';
import {
  terminateProcessTree,
  isProcessAlive,
  getProcessMetrics,
  resolveNodeBinary,
  captureEnvironment,
} from './win32.js';
import { StorageManager } from './storage.js';

interface ManagedProcess {
  config: ProcessConfig;
  child: ChildProcess | null;
  pid: number | null;
  status: ProcessStatus;
  startTime: number | null;
  restarts: number;
  lastExitCode: number | null;
  lastExitTime: string | null;
  lastError: string | null;
  attemptErrChunks: string[];
  restartTimer: NodeJS.Timeout | null;
  controlToken: number;
  logStreamOut: fs.WriteStream | null;
  logStreamErr: fs.WriteStream | null;
  recentLogsOut: string[];
  recentLogsErr: string[];
  metrics: ProcessMetrics;
}

const MAX_LOG_SIZE = 5 * 1024 * 1024; // 5 MB

export class ProcessSupervisor extends EventEmitter {
  private processes = new Map<string, ManagedProcess>();
  private storage: StorageManager;
  private metricsInterval: NodeJS.Timeout | null = null;
  private stoppedChildren = new WeakSet<ChildProcess>();
  private operationQueues = new Map<string, Promise<unknown>>();

  constructor(storage: StorageManager) {
    super();
    this.storage = storage;
  }

  /**
   * Initializes the supervisor and restores configured processes.
   */
  async init(): Promise<void> {
    const state = this.storage.loadState();
    const configs = Object.values(state.processes || {});

    for (const config of configs) {
      this.processes.set(config.id, {
        config,
        child: null,
        pid: null,
        status: 'stopped',
        startTime: null,
        restarts: 0,
        lastExitCode: null,
        lastExitTime: null,
        lastError: null,
        attemptErrChunks: [],
        restartTimer: null,
        controlToken: 0,
        logStreamOut: null,
        logStreamErr: null,
        recentLogsOut: [],
        recentLogsErr: [],
        metrics: { cpuPercent: 0, memoryRssBytes: 0 },
      });

      // If auto-restart is enabled, start it on boot
      if (config.autoRestart !== false) {
        this.startProcess(config.id).catch((err) => {
          console.error(`[supervisor] Failed to auto-start ${config.name}:`, err);
        });
      }
    }

    // Start periodic background metrics polling (every 5 seconds)
    this.metricsInterval = setInterval(() => this.updateMetrics(), 5000);
    this.metricsInterval.unref();
  }

  /**
   * Registers a new process configuration or updates a stopped/crashed configuration with the same name.
   */
  async registerProcess(
    params: Omit<ProcessConfig, 'id' | 'createdAt'> & { id?: string }
  ): Promise<ProcessRuntime> {
    if (!params.id && params.name) {
      for (const existing of this.processes.values()) {
        if (existing.config.name === params.name) {
          const isActive =
            existing.status === 'running' ||
            existing.status === 'starting' ||
            existing.status === 'restarting' ||
            existing.status === 'stopping';
          if (isActive) {
            throw new Error(
              `Process '${params.name}' is already ${existing.status} (ID: ${existing.config.id}). Use 'daemon restart ${params.name}' or specify another --name.`
            );
          }

          // Reuse existing stopped/crashed process slot cleanly to avoid duplicate entries
          existing.config = {
            ...existing.config,
            script: params.script,
            cwd: params.cwd || existing.config.cwd,
            args: params.args || [],
            isCommand: Boolean(params.isCommand),
            env: params.env || captureEnvironment(),
            autoRestart: params.autoRestart !== false,
            maxRestarts: params.maxRestarts ?? existing.config.maxRestarts ?? 10,
            restartDelayMs: params.restartDelayMs ?? existing.config.restartDelayMs ?? 1000,
            nodePath: params.nodePath || resolveNodeBinary(),
          };
          existing.restarts = 0;
          existing.lastError = null;
          existing.lastExitCode = null;
          existing.attemptErrChunks = [];
          this.persistState();
          return this.getRuntime(existing.config.id)!;
        }
      }
    }

    const id = params.id || `app-${Date.now().toString(36)}`;
    const fullConfig: ProcessConfig = {
      id,
      name: params.name || id,
      script: params.script,
      cwd: params.cwd || process.cwd(),
      args: params.args || [],
      isCommand: Boolean(params.isCommand),
      env: params.env || captureEnvironment(),
      autoRestart: params.autoRestart !== false,
      maxRestarts: params.maxRestarts ?? 10,
      restartDelayMs: params.restartDelayMs ?? 1000,
      nodePath: params.nodePath || resolveNodeBinary(),
      createdAt: new Date().toISOString(),
    };

    const managed: ManagedProcess = {
      config: fullConfig,
      child: null,
      pid: null,
      status: 'stopped',
      startTime: null,
      restarts: 0,
      lastExitCode: null,
      lastExitTime: null,
      lastError: null,
      attemptErrChunks: [],
      restartTimer: null,
      controlToken: 0,
      logStreamOut: null,
      logStreamErr: null,
      recentLogsOut: [],
      recentLogsErr: [],
      metrics: { cpuPercent: 0, memoryRssBytes: 0 },
    };

    this.processes.set(id, managed);
    this.persistState();

    return this.getRuntime(id)!;
  }

  /**
   * Serializes lifecycle operations (start, stop, restart, delete) per process ID
   * to prevent concurrent spawns or orphan processes.
   */
  private enqueue<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.operationQueues.get(id) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(fn);
    const tail = next.then(
      () => {
        if (this.operationQueues.get(id) === tail) {
          this.operationQueues.delete(id);
        }
      },
      () => {
        if (this.operationQueues.get(id) === tail) {
          this.operationQueues.delete(id);
        }
      }
    );
    this.operationQueues.set(id, tail);
    return next;
  }

  /**
   * Waits for an old child process and its OS PID to finish exiting before releasing locks/ports.
   */
  private waitForTermination(
    child: ChildProcess | null,
    pid: number | null,
    timeoutMs = 3000
  ): Promise<void> {
    return new Promise((resolve) => {
      const childAlive = child !== null && child.exitCode === null && child.signalCode === null;
      const pidAlive = pid !== null && isProcessAlive(pid);

      if (!childAlive && !pidAlive) {
        resolve();
        return;
      }

      let settled = false;
      let pollTimer: NodeJS.Timeout | null = null;
      let timeoutTimer: NodeJS.Timeout | null = null;

      const finish = () => {
        if (settled) return;
        settled = true;
        if (pollTimer) clearInterval(pollTimer);
        if (timeoutTimer) clearTimeout(timeoutTimer);
        if (child) {
          child.removeListener('exit', onExit);
          child.removeListener('close', onExit);
        }
        resolve();
      };

      const onExit = () => {
        if (pid !== null && isProcessAlive(pid)) {
          return;
        }
        finish();
      };

      if (child) {
        child.once('exit', onExit);
        child.once('close', onExit);
      }

      if (pid !== null) {
        pollTimer = setInterval(() => {
          if (!isProcessAlive(pid)) {
            finish();
          }
        }, 25);
      }

      timeoutTimer = setTimeout(finish, timeoutMs);
    });
  }

  /**
   * Starts a process in the background with zero UI interruption.
   */
  async startProcess(id: string): Promise<ProcessRuntime> {
    return this.enqueue(id, () => this.startProcessInternal(id));
  }

  private async startProcessInternal(id: string): Promise<ProcessRuntime> {
    const managed = this.processes.get(id);
    if (!managed) {
      throw new Error(`Process with ID '${id}' not found`);
    }

    // If already running, return current runtime
    if (managed.status === 'running' && managed.pid) {
      const alive = isProcessAlive(managed.pid);
      if (alive) {
        return this.getRuntime(id)!;
      }
    }

    managed.controlToken += 1;

    // Clear any pending restart timer
    if (managed.restartTimer) {
      clearTimeout(managed.restartTimer);
      managed.restartTimer = null;
    }

    managed.status = 'starting';
    managed.lastError = null;
    managed.attemptErrChunks = [];
    this.emit('status-change', { id, status: managed.status });

    const config = managed.config;
    const logsDir = getLogsDirectory();
    const outLogPath = path.join(logsDir, `${id}.out.log`);
    const errLogPath = path.join(logsDir, `${id}.err.log`);

    this.rotateLogIfNeeded(outLogPath);
    this.rotateLogIfNeeded(errLogPath);

    const outStream = fs.createWriteStream(outLogPath, { flags: 'a' });
    const errStream = fs.createWriteStream(errLogPath, { flags: 'a' });

    managed.logStreamOut = outStream;
    managed.logStreamErr = errStream;

    let child: ChildProcess;

    if (config.isCommand) {
      const resolved = this.resolveCommand(config);
      child = spawn(resolved.binary, resolved.args, {
        cwd: config.cwd,
        env: {
          ...process.env,
          ...config.env,
          DAEMON_PROCESS_ID: id,
          DAEMON_MANAGED: '1',
        },
        detached: resolved.detached,
        windowsHide: true,
        windowsVerbatimArguments: resolved.windowsVerbatimArguments,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } else {
      const nodeExec = resolveNodeBinary(config.nodePath);
      const scriptPath = path.isAbsolute(config.script)
        ? config.script
        : path.resolve(config.cwd, config.script);

      const spawnArgs = [scriptPath, ...(config.args || [])];

      child = spawn(nodeExec, spawnArgs, {
        cwd: config.cwd,
        env: {
          ...process.env,
          ...config.env,
          DAEMON_PROCESS_ID: id,
          DAEMON_MANAGED: '1',
        },
        detached: true,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    }

    if (child.stdout) {
      child.stdout.pipe(outStream);
      child.stdout.on('data', (data) => {
        const text = data.toString('utf8');
        managed.recentLogsOut.push(text);
        if (managed.recentLogsOut.length > 200) managed.recentLogsOut.shift();
        this.emit('log', { id, type: 'stdout', text });
      });
    }

    if (child.stderr) {
      child.stderr.pipe(errStream);
      child.stderr.on('data', (data) => {
        const text = data.toString('utf8');
        managed.recentLogsErr.push(text);
        if (managed.recentLogsErr.length > 200) managed.recentLogsErr.shift();
        managed.attemptErrChunks.push(text);
        if (managed.attemptErrChunks.length > 40) managed.attemptErrChunks.shift();
        this.emit('log', { id, type: 'stderr', text });
      });
    }

    managed.child = child;
    managed.pid = child.pid || null;
    managed.startTime = Date.now();
    managed.status = 'running';

    this.emit('status-change', { id, status: managed.status, pid: managed.pid });

    // Handle exit
    child.on('exit', (code, signal) => {
      this.handleProcessExit(id, child, code, signal);
    });

    child.on('error', (err) => {
      console.error(`[supervisor] Process '${config.name}' error:`, err);
      const timestamp = new Date().toISOString();
      try {
        errStream.write(`[${timestamp}] [DAEMON_ERROR] ${err.message}\n`);
      } catch {}
      if (managed.child === child && !child.pid && !this.stoppedChildren.has(child)) {
        this.handleProcessExit(id, child, 1, null);
      }
    });

    // Unref child so supervisor doesn't block
    child.unref();

    return this.getRuntime(id)!;
  }

  /**
   * Stops a running process and terminates its entire process tree.
   */
  async stopProcess(id: string): Promise<boolean> {
    return this.enqueue(id, () => this.stopProcessInternal(id));
  }

  private async stopProcessInternal(id: string): Promise<boolean> {
    const managed = this.processes.get(id);
    if (!managed) {
      throw new Error(`Process with ID '${id}' not found`);
    }

    managed.controlToken += 1;

    if (managed.restartTimer) {
      clearTimeout(managed.restartTimer);
      managed.restartTimer = null;
    }

    const oldChild = managed.child;
    const oldPid = managed.pid;
    if (oldChild) {
      this.stoppedChildren.add(oldChild);
    }

    managed.status = 'stopping';
    this.emit('status-change', { id, status: managed.status });

    if (oldChild || oldPid) {
      const exitWait = this.waitForTermination(oldChild, oldPid, 3000);
      if (oldPid) {
        await terminateProcessTree(oldPid);
      }
      await exitWait;
    }

    this.cleanupStreams(managed);
    managed.child = null;
    managed.pid = null;
    managed.status = 'stopped';
    managed.startTime = null;
    managed.lastError = null;

    this.emit('status-change', { id, status: managed.status });
    return true;
  }

  /**
   * Restarts a process.
   */
  async restartProcess(id: string): Promise<ProcessRuntime> {
    return this.enqueue(id, async () => {
      await this.stopProcessInternal(id);
      const managed = this.processes.get(id);
      if (managed) {
        managed.restarts = 0; // Reset restart count on explicit restart
      }
      return this.startProcessInternal(id);
    });
  }

  /**
   * Deletes a process definition and stops it if running.
   */
  async deleteProcess(id: string): Promise<boolean> {
    if (!this.processes.has(id)) {
      return false;
    }
    return this.enqueue(id, async () => {
      if (!this.processes.has(id)) {
        return false;
      }
      await this.stopProcessInternal(id);
      this.processes.delete(id);
      this.persistState();
      return true;
    });
  }

  /**
   * Lists all managed processes with runtime status.
   */
  async listProcesses(): Promise<ProcessRuntime[]> {
    const list: ProcessRuntime[] = [];
    for (const id of this.processes.keys()) {
      const runtime = this.getRuntime(id);
      if (runtime) {
        list.push(runtime);
      }
    }
    return list;
  }

  /**
   * Retrieves runtime information for a specific process.
   */
  getRuntime(id: string): ProcessRuntime | null {
    const managed = this.processes.get(id);
    if (!managed) return null;

    const logsDir = getLogsDirectory();
    const uptimeSeconds =
      managed.status === 'running' && managed.startTime
        ? Math.floor((Date.now() - managed.startTime) / 1000)
        : 0;

    return {
      id: managed.config.id,
      name: managed.config.name,
      script: managed.config.script,
      cwd: managed.config.cwd,
      args: managed.config.args || [],
      isCommand: managed.config.isCommand,
      status: managed.status,
      pid: managed.pid,
      uptimeSeconds,
      restarts: managed.restarts,
      lastExitCode: managed.lastExitCode,
      lastExitTime: managed.lastExitTime,
      lastError: managed.lastError,
      metrics: managed.metrics,
      logPathOut: path.join(logsDir, `${id}.out.log`),
      logPathErr: path.join(logsDir, `${id}.err.log`),
    };
  }

  /**
   * Retrieves the tail of stdout and stderr logs for a process.
   */
  async getLogs(id: string, maxLines = 100): Promise<{ out: string; err: string }> {
    const logsDir = getLogsDirectory();
    const outPath = path.join(logsDir, `${id}.out.log`);
    const errPath = path.join(logsDir, `${id}.err.log`);

    const managed = this.processes.get(id);

    const readTail = (filePath: string, inMemory: string[]): string => {
      try {
        let content = '';
        if (fs.existsSync(filePath)) {
          content = fs.readFileSync(filePath, 'utf8');
        }
        if (!content.trim() && inMemory.length > 0) {
          content = inMemory.join('');
        }
        if (!content) return '';
        const lines = content.split('\n');
        return lines.slice(-maxLines).join('\n');
      } catch {
        return inMemory.join('');
      }
    };

    return {
      out: readTail(outPath, managed?.recentLogsOut || []),
      err: readTail(errPath, managed?.recentLogsErr || []),
    };
  }

  /**
   * Resolves a command configuration to an optimal executable and arguments.
   * On Windows, inspects package.json scripts and maps npm, npx, pnpm, and yarn
   * directly to their Node entrypoint scripts to eliminate batch-file console windows completely.
   */
  private resolveCommand(config: ProcessConfig): {
    binary: string;
    args: string[];
    detached: boolean;
    windowsVerbatimArguments?: boolean;
  } {
    if (process.platform === 'win32') {
      const nodeExec = resolveNodeBinary(config.nodePath);
      const nodeDir = path.dirname(nodeExec);
      const scriptBase = path.basename(config.script).toLowerCase().replace(/\.(cmd|bat|exe)$/, '');
      const rawArgs = config.args || [];
      const hasShellToken = rawArgs.some((a) => ['&&', '||', '|', '&', '>', '>>', '<'].includes(a));

      // Direct node command (unless chaining via standalone shell tokens)
      if (scriptBase === 'node' && !hasShellToken) {
        return { binary: nodeExec, args: rawArgs, detached: true };
      }

      // For package manager scripts (npm start, npm run dev, pnpm start, yarn start):
      // Inspect package.json in cwd to resolve the underlying command directly to Node.js
      if (['npm', 'pnpm', 'yarn'].includes(scriptBase) && !hasShellToken) {
        const directNode = this.resolveNpmScriptToNode(config.cwd, rawArgs, nodeExec);
        if (directNode) {
          return { ...directNode, detached: true };
        }
      }

      // Check for npm
      if (scriptBase === 'npm') {
        const npmCli = path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js');
        if (fs.existsSync(npmCli)) {
          return { binary: nodeExec, args: [npmCli, ...rawArgs], detached: true };
        }
      }

      // Check for npx
      if (scriptBase === 'npx') {
        const npxCli = path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npx-cli.js');
        if (fs.existsSync(npxCli)) {
          return { binary: nodeExec, args: [npxCli, ...rawArgs], detached: true };
        }
      }

      // Check for pnpm
      if (scriptBase === 'pnpm') {
        const pnpmMjs = path.join(nodeDir, 'node_modules', 'pnpm', 'bin', 'pnpm.mjs');
        if (fs.existsSync(pnpmMjs)) {
          return { binary: nodeExec, args: [pnpmMjs, ...rawArgs], detached: true };
        }
        const pnpmCjs = path.join(nodeDir, 'node_modules', 'pnpm', 'bin', 'pnpm.cjs');
        if (fs.existsSync(pnpmCjs)) {
          return { binary: nodeExec, args: [pnpmCjs, ...rawArgs], detached: true };
        }
      }

      // Check for yarn
      if (scriptBase === 'yarn') {
        const yarnJs = path.join(nodeDir, 'node_modules', 'yarn', 'bin', 'yarn.js');
        if (fs.existsSync(yarnJs)) {
          return { binary: nodeExec, args: [yarnJs, ...rawArgs], detached: true };
        }
      }

      // Generic Windows shell command: keep attached to hidden pipe and pass verbatim command string
      // so child stdout/stderr are preserved without flashing a console window.
      const fullCmd = [config.script, ...rawArgs].join(' ');
      return {
        binary: 'cmd.exe',
        args: ['/d', '/s', '/c', `"${fullCmd}"`],
        detached: false,
        windowsVerbatimArguments: true,
      };
    }

    // Non-Windows: run via standard shell
    const fullCmd = [config.script, ...(config.args || [])].join(' ');
    return { binary: '/bin/sh', args: ['-c', fullCmd], detached: true };
  }

  /**
   * Attempts to resolve an npm/pnpm/yarn script command directly to a Node.js binary invocation.
   */
  private resolveNpmScriptToNode(
    cwd: string,
    args: string[],
    nodeExec: string
  ): { binary: string; args: string[] } | null {
    if (!args || args.length === 0) return null;

    let targetScript = args[0];
    let extraArgs = args.slice(1);

    if (targetScript === 'run' && args[1]) {
      targetScript = args[1];
      extraArgs = args.slice(2);
    }

    const pkgPath = path.join(cwd, 'package.json');
    if (!fs.existsSync(pkgPath)) return null;

    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      const scriptCmd = pkg.scripts?.[targetScript];
      if (!scriptCmd || typeof scriptCmd !== 'string') return null;

      const parts = scriptCmd.trim().split(/\s+/);
      const cmdName = parts[0];
      const cmdArgs = [...parts.slice(1), ...extraArgs];

      // 1. Direct node script (e.g. "node server.js" or "node dist/index.js")
      if (cmdName === 'node') {
        const fileTarget = path.resolve(cwd, cmdArgs[0]);
        if (fs.existsSync(fileTarget)) {
          return { binary: nodeExec, args: [fileTarget, ...cmdArgs.slice(1)] };
        }
      }

      // 2. Next.js CLI (e.g. "next start --port 4545" or "next dev")
      if (cmdName === 'next') {
        const nextBin = path.join(cwd, 'node_modules', 'next', 'dist', 'bin', 'next');
        if (fs.existsSync(nextBin)) {
          return { binary: nodeExec, args: [nextBin, ...cmdArgs] };
        }
      }

      // 3. Local package binary in node_modules/<cmdName>/package.json "bin"
      const localPkgJson = path.join(cwd, 'node_modules', cmdName, 'package.json');
      if (fs.existsSync(localPkgJson)) {
        const lpkg = JSON.parse(fs.readFileSync(localPkgJson, 'utf8'));
        let relBin: string | undefined;
        if (typeof lpkg.bin === 'string') {
          relBin = lpkg.bin;
        } else if (lpkg.bin && typeof lpkg.bin === 'object') {
          relBin = lpkg.bin[cmdName] || (Object.values(lpkg.bin)[0] as string);
        }
        if (relBin) {
          const resolvedBin = path.resolve(cwd, 'node_modules', cmdName, relBin);
          if (fs.existsSync(resolvedBin)) {
            return { binary: nodeExec, args: [resolvedBin, ...cmdArgs] };
          }
        }
      }
    } catch {
      // Ignore parse errors and fallback to standard resolution
    }

    return null;
  }

  /**
   * Extracts a concise diagnostic error message and flags deterministic port conflicts.
   */
  private extractExitDiagnostics(
    errChunks: string[],
    code: number | null,
    signal: NodeJS.Signals | null
  ): { message: string; isPortConflict: boolean } {
    const combined = errChunks.join('');
    if (/EADDRINUSE|address already in use/i.test(combined)) {
      const portMatch = combined.match(/(?:EADDRINUSE[^:\n]*:|address already in use\s*:+|:)(\d{2,5})\b/i);
      const port = portMatch ? portMatch[1] : null;
      return {
        isPortConflict: true,
        message: port
          ? `Port ${port} is already in use by another process (EADDRINUSE). Stop the conflicting process first.`
          : 'Network port is already in use by another process (EADDRINUSE).',
      };
    }

    const lines = combined
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    const errLine = lines.find((l) => /(Error:|Cannot find module|ENOENT|EACCES|Exception)/i.test(l));
    if (errLine) {
      return {
        isPortConflict: false,
        message: errLine.slice(0, 180),
      };
    }

    if (signal) {
      return { isPortConflict: false, message: `Terminated by signal ${signal}` };
    }
    return {
      isPortConflict: false,
      message: `Exited unexpectedly with code ${code ?? 'unknown'}`,
    };
  }

  /**
   * Internal exit handler managing crash detection and auto-restarts.
   */
  private handleProcessExit(
    id: string,
    child: ChildProcess,
    code: number | null,
    signal: NodeJS.Signals | null
  ): void {
    const managed = this.processes.get(id);
    if (!managed || managed.child !== child || this.stoppedChildren.has(child)) {
      return;
    }

    this.cleanupStreams(managed);
    managed.child = null;
    managed.pid = null;
    managed.lastExitCode = code;
    managed.lastExitTime = new Date().toISOString();

    const uptimeMs = managed.startTime ? Date.now() - managed.startTime : 0;
    managed.startTime = null;

    // Reset restart counter if process was running stably for >= 15 seconds
    if (uptimeMs >= 15000) {
      managed.restarts = 0;
    }

    // If stopped intentionally, do not auto-restart
    if (managed.status === 'stopping' || managed.status === 'stopped') {
      managed.status = 'stopped';
      managed.lastError = null;
      this.emit('status-change', { id, status: managed.status, code });
      return;
    }

    // Clean exit with code 0 (e.g. short-lived command or normal completion)
    if (code === 0 && signal === null) {
      managed.status = 'stopped';
      managed.lastError = null;
      this.emit('status-change', { id, status: managed.status, code });
      return;
    }

    const diagnostics = this.extractExitDiagnostics(managed.attemptErrChunks, code, signal);
    managed.lastError = diagnostics.message;

    // Unexpected exit or crash
    const config = managed.config;
    if (config.autoRestart !== false) {
      managed.restarts += 1;
      const configuredMax = config.maxRestarts ?? 10;
      const effectiveMax = diagnostics.isPortConflict
        ? Math.min(configuredMax, 1)
        : configuredMax;

      if (managed.restarts <= effectiveMax) {
        managed.status = 'restarting';
        const baseDelay = config.restartDelayMs ?? 1000;
        // Exponential backoff capped at 30 seconds
        const delay = Math.min(30000, baseDelay * Math.pow(1.5, managed.restarts - 1));
        const timerToken = managed.controlToken;

        this.emit('status-change', {
          id,
          status: managed.status,
          code,
          restarts: managed.restarts,
          retryDelayMs: delay,
        });

        managed.restartTimer = setTimeout(() => {
          managed.restartTimer = null;
          if (managed.controlToken !== timerToken) {
            return;
          }
          this.enqueue(id, async () => {
            const current = this.processes.get(id);
            if (!current || current.controlToken !== timerToken) {
              return;
            }
            await this.startProcessInternal(id);
          }).catch((err) => {
            console.error(`[supervisor] Auto-restart failed for ${config.name}:`, err);
          });
        }, delay);
        managed.restartTimer.unref();
        return;
      }
    }

    managed.status = 'crashed';
    this.emit('status-change', { id, status: managed.status, code, error: managed.lastError });
  }

  /**
   * Rotates log files when exceeding MAX_LOG_SIZE.
   */
  private rotateLogIfNeeded(filePath: string): void {
    try {
      if (fs.existsSync(filePath)) {
        const stats = fs.statSync(filePath);
        if (stats.size >= MAX_LOG_SIZE) {
          const rotated = `${filePath}.1`;
          if (fs.existsSync(rotated)) {
            fs.unlinkSync(rotated);
          }
          fs.renameSync(filePath, rotated);
        }
      }
    } catch (err) {
      console.error(`[supervisor] Log rotation error for ${filePath}:`, err);
    }
  }

  /**
   * Updates resource metrics for all currently running processes.
   */
  private async updateMetrics(): Promise<void> {
    for (const [id, managed] of this.processes.entries()) {
      if (managed.status === 'running' && managed.pid) {
        const metrics = await getProcessMetrics(managed.pid);
        managed.metrics = metrics;
      } else {
        managed.metrics = { cpuPercent: 0, memoryRssBytes: 0 };
      }
    }
  }

  private cleanupStreams(managed: ManagedProcess): void {
    if (managed.logStreamOut) {
      try {
        managed.logStreamOut.end();
      } catch {}
      managed.logStreamOut = null;
    }
    if (managed.logStreamErr) {
      try {
        managed.logStreamErr.end();
      } catch {}
      managed.logStreamErr = null;
    }
  }

  private persistState(): void {
    const processes: Record<string, ProcessConfig> = {};
    for (const [id, managed] of this.processes.entries()) {
      processes[id] = managed.config;
    }
    this.storage.saveState({
      version: '1.0.0',
      startedAt: new Date().toISOString(),
      processes,
    });
  }

  /**
   * Graceful shutdown of the supervisor and all child processes.
   */
  async shutdown(): Promise<void> {
    if (this.metricsInterval) {
      clearInterval(this.metricsInterval);
      this.metricsInterval = null;
    }
    for (const id of this.processes.keys()) {
      try {
        await this.stopProcess(id);
      } catch {}
    }
  }
}
