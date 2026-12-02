import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { StorageManager } from '../daemon/storage.js';
import { ProcessSupervisor } from '../daemon/supervisor.js';
import { DaemonServer } from '../daemon/server.js';
import { isProcessAlive } from '../daemon/win32.js';

const testBaseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'daemon-manager-test-'));
process.env.DAEMON_MANAGER_DIR = testBaseDir;

test.after(() => {
  try {
    fs.rmSync(testBaseDir, { recursive: true, force: true });
  } catch {}
});

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(currentDir, '..', '..');
const sampleScript = path.resolve(projectRoot, 'src', '__tests__', 'fixtures', 'sample-app.js');

test('StorageManager handles state and auth tokens', () => {
  const storage = new StorageManager();
  const token = storage.getOrCreateAuthToken();
  assert.ok(token && token.length >= 32, 'Token should be a 32+ character hex string');

  const state = storage.loadState();
  assert.ok(state && typeof state.processes === 'object', 'State should contain processes object');
});

test('ProcessSupervisor starts, streams logs, and terminates a background process', async () => {
  const storage = new StorageManager();
  const supervisor = new ProcessSupervisor(storage);

  await supervisor.init();

  const registered = await supervisor.registerProcess({
    name: 'test-heartbeat',
    script: sampleScript,
    cwd: currentDir,
    autoRestart: false,
  });

  assert.equal(registered.name, 'test-heartbeat');
  assert.equal(registered.status, 'stopped');

  const started = await supervisor.startProcess(registered.id);
  assert.equal(started.status, 'running');
  assert.ok(started.pid && started.pid > 0, 'Process should have a valid PID');

  const alive = isProcessAlive(started.pid!);
  assert.equal(alive, true, 'Process should be alive');

  await new Promise((resolve) => setTimeout(resolve, 1500));

  const logs = await supervisor.getLogs(registered.id);
  assert.ok(logs.out.includes('Sample background app started'), 'Logs should contain startup message');
  assert.ok(logs.out.includes('Heartbeat #'), 'Logs should contain heartbeat output');

  const stopped = await supervisor.stopProcess(registered.id);
  assert.equal(stopped, true);

  await new Promise((resolve) => setTimeout(resolve, 500));

  const runtimeAfterStop = supervisor.getRuntime(registered.id);
  assert.equal(runtimeAfterStop?.status, 'stopped');

  await supervisor.deleteProcess(registered.id);
  await supervisor.shutdown();
});

test('DaemonServer exposes authenticated API and endpoints', async () => {
  const storage = new StorageManager();
  const supervisor = new ProcessSupervisor(storage);
  const server = new DaemonServer(supervisor, storage);

  await supervisor.init();
  const testPort = 4455;
  await server.start(testPort, '127.0.0.1');

  const token = storage.getOrCreateAuthToken();

  // 1. Unauthenticated request should be rejected (401)
  const unauthRes = await fetch(`http://127.0.0.1:${testPort}/api/processes`);
  assert.equal(unauthRes.status, 401);

  // 2. Authenticated status check
  const authRes = await fetch(`http://127.0.0.1:${testPort}/api/status`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(authRes.status, 200);
  const statusBody = await authRes.json();
  assert.equal(statusBody.success, true);
  assert.equal(statusBody.data.status, 'ok');

  // 3. Static dashboard retrieval and auth recovery markers
  const dashRes = await fetch(`http://127.0.0.1:${testPort}/dashboard`);
  assert.equal(dashRes.status, 200);
  const dashHtml = await dashRes.text();
  assert.ok(dashHtml.includes('Windows Daemon Manager'), 'Dashboard HTML should be returned');
  assert.ok(dashHtml.includes('auth-token-form'), 'Dashboard should render auth token recovery form logic');
  assert.ok(dashHtml.includes('daemon_auth_token'), 'Dashboard should persist valid token in localStorage');

  // 4. Favicon should not return 404 noise
  const favRes = await fetch(`http://127.0.0.1:${testPort}/favicon.ico`);
  assert.equal(favRes.status, 204);

  await server.stop();
  await supervisor.shutdown();
});

test('ProcessSupervisor executes background commands (isCommand: true)', async () => {
  const storage = new StorageManager();
  const supervisor = new ProcessSupervisor(storage);

  await supervisor.init();

  const registered = await supervisor.registerProcess({
    name: 'test-command',
    script: 'echo',
    args: ['Hello from command'],
    cwd: currentDir,
    isCommand: true,
    autoRestart: false,
  });

  assert.equal(registered.isCommand, true);

  const started = await supervisor.startProcess(registered.id);
  assert.equal(started.status, 'running');

  await new Promise((resolve) => setTimeout(resolve, 1500));

  const logs = await supervisor.getLogs(registered.id);
  assert.ok(logs.out.includes('Hello from command'), 'Command output should be logged');

  const runtime = supervisor.getRuntime(registered.id);
  assert.equal(runtime?.status, 'stopped');

  await supervisor.deleteProcess(registered.id);
  await supervisor.shutdown();
});

test('ProcessSupervisor resolves npm and command runners directly', async () => {
  const storage = new StorageManager();
  const supervisor = new ProcessSupervisor(storage);
  await supervisor.init();

  const registered = await supervisor.registerProcess({
    name: 'npm-resolver-test',
    script: 'npm',
    args: ['-v'],
    cwd: currentDir,
    isCommand: true,
    autoRestart: true,
  });

  const started = await supervisor.startProcess(registered.id);
  assert.ok(started.pid !== null);

  await new Promise((resolve) => setTimeout(resolve, 2000));

  const runtime = supervisor.getRuntime(registered.id);
  assert.equal(runtime?.status, 'stopped');
  assert.equal(runtime?.restarts, 0);

  const logs = await supervisor.getLogs(registered.id);
  assert.ok(logs.out.trim().length > 0, 'npm -v should produce version output');

  await supervisor.deleteProcess(registered.id);
  await supervisor.shutdown();
});

test('ProcessSupervisor restartProcess does not enter restarting loop on repeated or concurrent restarts', async () => {
  const storage = new StorageManager();
  const supervisor = new ProcessSupervisor(storage);
  await supervisor.init();

  const registered = await supervisor.registerProcess({
    name: 'restart-loop-regression',
    script: sampleScript,
    cwd: currentDir,
    autoRestart: true,
    maxRestarts: 5,
    restartDelayMs: 200,
  });

  const started = await supervisor.startProcess(registered.id);
  assert.equal(started.status, 'running');
  assert.ok(started.pid && started.pid > 0);
  const firstPid = started.pid!;

  const [r1, r2] = await Promise.all([
    supervisor.restartProcess(registered.id),
    supervisor.restartProcess(registered.id),
  ]);

  assert.equal(r2.status, 'running');
  assert.ok(r2.pid && r2.pid > 0);
  assert.notEqual(r2.pid, firstPid, 'New PID should differ from initial PID');
  assert.equal(isProcessAlive(firstPid), false, 'Initial PID must be terminated');
  if (r1.pid && r1.pid !== r2.pid) {
    assert.equal(isProcessAlive(r1.pid), false, 'Intermediate PID must be terminated');
  }

  await new Promise((resolve) => setTimeout(resolve, 1500));

  const runtime = supervisor.getRuntime(registered.id);
  assert.equal(runtime?.status, 'running');
  assert.equal(runtime?.restarts, 0);
  assert.equal(runtime?.pid, r2.pid);
  assert.equal(isProcessAlive(r2.pid!), true);

  await supervisor.deleteProcess(registered.id);
  await supervisor.shutdown();
});

test('ProcessSupervisor reuses stopped slot for duplicate name and rejects active duplicate', async () => {
  const storage = new StorageManager();
  const supervisor = new ProcessSupervisor(storage);
  await supervisor.init();

  const first = await supervisor.registerProcess({
    name: 'unique-service-test',
    script: sampleScript,
    cwd: currentDir,
    autoRestart: false,
  });
  await supervisor.startProcess(first.id);

  await assert.rejects(
    supervisor.registerProcess({
      name: 'unique-service-test',
      script: sampleScript,
      cwd: currentDir,
      autoRestart: false,
    }),
    /already running/
  );

  await supervisor.stopProcess(first.id);

  const reused = await supervisor.registerProcess({
    name: 'unique-service-test',
    script: sampleScript,
    args: ['updated'],
    cwd: currentDir,
    autoRestart: false,
  });
  assert.equal(reused.id, first.id);

  await supervisor.deleteProcess(first.id);
  await supervisor.shutdown();
});

test('ProcessSupervisor fails fast and reports lastError on deterministic EADDRINUSE', async () => {
  const blocker = net.createServer();
  await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', () => resolve()));
  const address = blocker.address();
  assert.ok(address && typeof address === 'object');
  const blockedPort = address.port;

  const storage = new StorageManager();
  const supervisor = new ProcessSupervisor(storage);
  await supervisor.init();

  const registered = await supervisor.registerProcess({
    name: 'port-conflict-test',
    script: 'node',
    args: [
      '-e',
      `import('node:net').then(m => m.createServer().listen(${blockedPort}, '127.0.0.1'))`,
    ],
    cwd: currentDir,
    isCommand: true,
    autoRestart: true,
    maxRestarts: 10,
    restartDelayMs: 150,
  });

  try {
    await supervisor.startProcess(registered.id);
    await new Promise((resolve) => setTimeout(resolve, 1800));

    const runtime = supervisor.getRuntime(registered.id);
    assert.equal(runtime?.status, 'crashed');
    assert.ok((runtime?.restarts ?? 0) <= 2, `Should fail fast instead of 10 retries, got ${runtime?.restarts}`);
    assert.ok(runtime?.lastError?.includes('EADDRINUSE'), `Expected EADDRINUSE diagnostic, got ${runtime?.lastError}`);
  } finally {
    await new Promise<void>((resolve) => blocker.close(() => resolve()));
    await supervisor.deleteProcess(registered.id);
    await supervisor.shutdown();
  }
});
