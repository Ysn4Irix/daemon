export function getDashboardHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Windows Daemon Manager</title>
  <style>
    :root {
      --bg: #0f1117;
      --surface: #181b26;
      --surface-subtle: #131620;
      --border: #2c3347;
      --control-border: #64748b;
      --text: #f1f5f9;
      --text-muted: #a1b0c4;
      --primary: #2563eb;
      --primary-hover: #1d4ed8;
      --focus-ring: #60a5fa;
      --danger-text: #f87171;
      --danger-hover-bg: rgba(248, 113, 113, 0.14);
      --status-running-fg: #34d399;
      --status-running-bg: #142f2d;
      --status-stopped-fg: #cbd5e1;
      --status-stopped-bg: #283044;
      --status-crashed-fg: #fca5a5;
      --status-crashed-bg: #331d24;
      --status-warn-fg: #fbbf24;
      --status-warn-bg: #312818;
      --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      --font-sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }

    [data-theme="light"] {
      --bg: #f8fafc;
      --surface: #ffffff;
      --surface-subtle: #f1f5f9;
      --border: #cbd5e1;
      --control-border: #64748b;
      --text: #0f172a;
      --text-muted: #475569;
      --primary: #1d4ed8;
      --primary-hover: #1e40af;
      --focus-ring: #1d4ed8;
      --danger-text: #b91c1c;
      --danger-hover-bg: rgba(185, 28, 28, 0.08);
      --status-running-fg: #065f46;
      --status-running-bg: #d1fae5;
      --status-stopped-fg: #334155;
      --status-stopped-bg: #e2e8f0;
      --status-crashed-fg: #991b1b;
      --status-crashed-bg: #fee2e2;
      --status-warn-fg: #92400e;
      --status-warn-bg: #fef3c7;
    }

    * { box-sizing: border-box; margin: 0; padding: 0; }

    body {
      font-family: var(--font-sans);
      background-color: var(--bg);
      color: var(--text);
      line-height: 1.5;
      padding: 1rem;
      min-height: 100vh;
    }

    header {
      max-width: 1400px;
      margin: 0 auto 1.25rem auto;
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      padding-bottom: 1.125rem;
      border-bottom: 1px solid var(--border);
      flex-wrap: wrap;
      gap: 0.875rem;
    }

    .title-group h1 {
      font-size: clamp(1.125rem, 2vw, 1.375rem);
      font-weight: 600;
      letter-spacing: -0.02em;
    }

    .title-group p {
      color: var(--text-muted);
      font-size: 0.875rem;
      margin-top: 0.25rem;
    }

    .header-controls {
      display: flex;
      align-items: center;
      gap: 0.625rem;
      flex-wrap: wrap;
    }

    button {
      font-family: inherit;
      font-size: 0.875rem;
      font-weight: 500;
      padding: 0.5rem 0.875rem;
      border-radius: 6px;
      border: 1px solid var(--control-border);
      background: var(--surface);
      color: var(--text);
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 0.375rem;
      min-height: 44px;
      transition: background-color 0.15s ease, border-color 0.15s ease;
    }

    button:hover:not(:disabled) {
      background-color: var(--surface-subtle);
      border-color: var(--text-muted);
    }

    button:active:not(:disabled) {
      transform: translateY(1px);
    }

    button:disabled {
      cursor: not-allowed;
      opacity: 0.6;
    }

    button:focus-visible,
    input:focus-visible,
    .logs-output:focus-visible {
      outline: 2px solid var(--focus-ring);
      outline-offset: 2px;
    }

    button.primary {
      background-color: var(--primary);
      border-color: var(--primary);
      color: #ffffff;
    }

    button.primary:hover:not(:disabled) {
      background-color: var(--primary-hover);
      border-color: var(--primary-hover);
    }

    button.danger {
      color: var(--danger-text);
      border-color: var(--danger-text);
    }

    button.danger:hover:not(:disabled) {
      background-color: var(--danger-hover-bg);
    }

    .container {
      display: grid;
      grid-template-columns: 1fr;
      gap: 1.25rem;
      max-width: 1400px;
      margin: 0 auto;
    }

    .card {
      min-width: 0;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 1rem;
      display: flex;
      flex-direction: column;
      gap: 1rem;
    }

    .card-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 0.75rem;
      flex-wrap: wrap;
    }

    .card-header h2 {
      font-size: 1rem;
      font-weight: 600;
    }

    .meta-text {
      font-size: 0.875rem;
      color: var(--text-muted);
    }

    .table-wrapper {
      width: 100%;
      overflow-x: auto;
      max-width: 100%;
    }

    table {
      width: 100%;
      border-collapse: collapse;
      text-align: left;
      font-size: 0.875rem;
    }

    th, td {
      padding: 0.75rem 0.5rem;
      border-bottom: 1px solid var(--border);
      vertical-align: middle;
    }

    th {
      color: var(--text-muted);
      font-weight: 600;
      font-size: 0.75rem;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      white-space: nowrap;
    }

    .proc-cmd {
      font-size: 0.75rem;
      color: var(--text-muted);
      font-family: var(--font-mono);
      margin-top: 0.25rem;
      word-break: break-word;
    }

    .proc-error {
      font-size: 0.8125rem;
      color: var(--danger-text);
      margin-top: 0.375rem;
      word-break: break-word;
    }

    /* Dynamic process status badge */
    .status-badge {
      display: inline-block;
      padding: 0.25rem 0.5rem;
      border-radius: 4px;
      font-size: 0.75rem;
      font-weight: 600;
      text-transform: uppercase;
      white-space: nowrap;
    }

    .status-running {
      background-color: var(--status-running-bg);
      color: var(--status-running-fg);
    }

    .status-stopped {
      background-color: var(--status-stopped-bg);
      color: var(--status-stopped-fg);
    }

    .status-crashed {
      background-color: var(--status-crashed-bg);
      color: var(--status-crashed-fg);
    }

    .status-starting, .status-restarting, .status-stopping {
      background-color: var(--status-warn-bg);
      color: var(--status-warn-fg);
    }

    .mono {
      font-family: var(--font-mono);
      font-size: 0.8125rem;
      white-space: nowrap;
    }

    .actions-group {
      display: flex;
      gap: 0.5rem;
      flex-wrap: wrap;
      align-items: center;
    }

    .action-btn-sm {
      padding: 0.375rem 0.625rem;
      min-height: 44px;
      font-size: 0.8125rem;
    }

    /* State & auth recovery panels */
    .state-panel {
      padding: 1.5rem 1rem;
      text-align: center;
      color: var(--text-muted);
      font-size: 0.875rem;
    }

    .state-panel-left {
      text-align: left;
      padding: 1.25rem 0.5rem;
    }

    .state-title {
      color: var(--text);
      font-weight: 600;
      font-size: 0.9375rem;
      margin-bottom: 0.375rem;
    }

    .state-title.error {
      color: var(--danger-text);
    }

    .auth-form {
      margin-top: 1rem;
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      max-width: 480px;
    }

    .auth-form label {
      font-size: 0.875rem;
      font-weight: 500;
      color: var(--text);
    }

    .auth-input-row {
      display: flex;
      gap: 0.5rem;
      flex-wrap: wrap;
    }

    .auth-input-row input {
      flex: 1 1 220px;
      min-height: 44px;
      padding: 0.5rem 0.75rem;
      border-radius: 6px;
      border: 1px solid var(--control-border);
      background: var(--bg);
      color: var(--text);
      font-family: var(--font-mono);
      font-size: 0.875rem;
    }

    .form-feedback {
      font-size: 0.8125rem;
      color: var(--danger-text);
      min-height: 1.25rem;
    }

    /* Logs viewer */
    .logs-panel {
      display: flex;
      flex-direction: column;
      min-height: 360px;
      max-height: 620px;
    }

    .logs-output {
      flex: 1;
      background: #0b0e14;
      color: #7dd3fc;
      font-family: var(--font-mono);
      font-size: 0.8125rem;
      padding: 0.75rem;
      border-radius: 6px;
      border: 1px solid var(--border);
      overflow-y: auto;
      white-space: pre-wrap;
      word-break: break-word;
    }

    [data-theme="light"] .logs-output {
      background: #0f172a;
      color: #bae6fd;
    }

    @media (min-width: 720px) {
      body {
        padding: 1.5rem;
      }

      header {
        align-items: center;
      }

      .card {
        padding: 1.25rem;
      }

      .action-btn-sm {
        min-height: 36px;
        font-size: 0.75rem;
      }

      .logs-panel {
        height: 540px;
      }
    }

    @media (min-width: 1120px) {
      .container {
        grid-template-columns: 1.35fr 1fr;
      }

      .logs-panel {
        height: 600px;
      }
    }

    @media (prefers-reduced-motion: reduce) {
      button {
        transition: none;
      }

      button:active:not(:disabled) {
        transform: none;
      }
    }
  </style>
</head>
<body>
  <header>
    <div class="title-group">
      <h1>Windows Daemon Manager</h1>
      <p id="daemon-status-text" aria-live="polite">Connecting to local service...</p>
    </div>
    <div class="header-controls">
      <button id="btn-theme" type="button" aria-label="Toggle light or dark theme">Light mode</button>
      <button id="btn-refresh" class="primary" type="button">Refresh</button>
    </div>
  </header>

  <main class="container">
    <section class="card" aria-labelledby="processes-heading">
      <div class="card-header">
        <h2 id="processes-heading">Managed Processes</h2>
        <span id="process-count" class="meta-text">Loading...</span>
      </div>
      <div class="table-wrapper">
        <table id="process-table">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Status</th>
              <th scope="col">PID</th>
              <th scope="col">Memory</th>
              <th scope="col">Uptime</th>
              <th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody id="process-list-body">
            <tr>
              <td colspan="6" class="state-panel">Loading managed processes...</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section class="card logs-panel" aria-labelledby="logs-heading">
      <div class="card-header">
        <h2 id="logs-heading">Live Logs</h2>
        <span id="selected-process-label" class="meta-text">Select a process</span>
      </div>
      <div id="log-display" class="logs-output" tabindex="0" role="region" aria-label="Process log output">No process selected. Choose Logs on any process to view output.</div>
    </section>
  </main>

  <script>
    const STORAGE_TOKEN_KEY = 'daemon_auth_token';
    const STORAGE_THEME_KEY = 'daemon_theme';

    const urlParams = new URLSearchParams(window.location.search);
    const queryToken = (urlParams.get('token') || '').trim();

    let savedToken = '';
    try {
      savedToken = (localStorage.getItem(STORAGE_TOKEN_KEY) || '').trim();
    } catch {}

    let authToken = queryToken || savedToken;
    if (queryToken) {
      try {
        localStorage.setItem(STORAGE_TOKEN_KEY, queryToken);
      } catch {}
    }

    let selectedProcessId = null;
    let pendingDeleteId = null;
    let eventSource = null;
    let hasLoadedOnce = false;
    let lastRowSignature = '';

    function formatBytes(bytes) {
      if (!bytes || bytes === 0) return '0 MB';
      const mb = (bytes / (1024 * 1024)).toFixed(1);
      return mb + ' MB';
    }

    function formatUptime(seconds) {
      if (!seconds || seconds <= 0) return '-';
      const m = Math.floor(seconds / 60);
      const s = seconds % 60;
      if (m < 60) return m + 'm ' + s + 's';
      const h = Math.floor(m / 60);
      return h + 'h ' + (m % 60) + 'm';
    }

    function escapeHtml(str) {
      return String(str || '').replace(/[&<>'"]/g, function (tag) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[tag] || tag;
      });
    }

    async function apiRequest(endpoint, method, body) {
      const headers = {};
      if (authToken) {
        headers['Authorization'] = 'Bearer ' + authToken;
      }
      if (body) {
        headers['Content-Type'] = 'application/json';
      }

      try {
        const res = await fetch(endpoint, {
          method: method || 'GET',
          headers: headers,
          body: body ? JSON.stringify(body) : null
        });
        let payload = null;
        try {
          payload = await res.json();
        } catch {
          payload = { success: false, error: 'Invalid response from local daemon server' };
        }
        return {
          status: res.status,
          success: Boolean(payload && payload.success),
          data: payload ? payload.data : undefined,
          error: payload && payload.error ? payload.error : ('Request failed with HTTP ' + res.status)
        };
      } catch (err) {
        return {
          status: 0,
          success: false,
          error: err && err.message ? err.message : 'Unable to reach local daemon service'
        };
      }
    }

    function closeSse() {
      if (eventSource) {
        eventSource.close();
        eventSource = null;
      }
    }

    function renderAuthError(errorMessage) {
      closeSse();
      authToken = '';
      lastRowSignature = '';
      document.getElementById('daemon-status-text').textContent = 'Authentication required';
      document.getElementById('process-count').textContent = 'Locked';

      // Preserve typed input if the auth recovery form is already shown
      if (document.getElementById('auth-token-form')) {
        return;
      }

      const rawMsg = String(errorMessage || 'Missing or invalid daemon auth token').trim();
      const formattedMsg = /[.!?]$/.test(rawMsg) ? rawMsg : rawMsg + '.';

      const tbody = document.getElementById('process-list-body');
      tbody.innerHTML = \`
        <tr>
          <td colspan="6" class="state-panel state-panel-left">
            <div role="alert">
              <p class="state-title error">Authentication required to load processes</p>
              <p>\${escapeHtml(formattedMsg)} Open this dashboard using <code>daemon ui</code> in your terminal, or paste the token from <code>%LOCALAPPDATA%\\\\daemon-manager\\\\auth.token</code>.</p>
            </div>
            <form id="auth-token-form" class="auth-form" novalidate>
              <label for="token-input">Daemon auth token</label>
              <div class="auth-input-row">
                <input id="token-input" name="token" type="password" autocomplete="off" placeholder="Paste bearer token" required />
                <button type="submit" class="primary">Connect</button>
              </div>
              <div id="token-form-feedback" class="form-feedback" role="status"></div>
            </form>
          </td>
        </tr>
      \`;

      const form = document.getElementById('auth-token-form');
      if (form) {
        form.addEventListener('submit', async function (event) {
          event.preventDefault();
          const input = document.getElementById('token-input');
          const feedback = document.getElementById('token-form-feedback');
          const nextToken = input ? input.value.trim() : '';
          if (!nextToken) {
            if (feedback) feedback.textContent = 'Enter a token before connecting.';
            if (input) input.focus();
            return;
          }

          authToken = nextToken;
          try {
            localStorage.setItem(STORAGE_TOKEN_KEY, nextToken);
          } catch {}

          const check = await apiRequest('/api/processes', 'GET');
          if (check.status === 401) {
            authToken = '';
            try {
              localStorage.removeItem(STORAGE_TOKEN_KEY);
            } catch {}
            if (feedback) feedback.textContent = 'Token rejected by local daemon server.';
            if (input) input.focus();
            return;
          }

          await loadProcesses();
          connectSse();
        });
      }
    }

    function renderConnectionError(errorMessage) {
      lastRowSignature = '';
      document.getElementById('daemon-status-text').textContent = 'Local daemon unreachable';
      document.getElementById('process-count').textContent = 'Offline';

      const tbody = document.getElementById('process-list-body');
      tbody.innerHTML = \`
        <tr>
          <td colspan="6" class="state-panel state-panel-left">
            <div role="alert">
              <p class="state-title error">Unable to reach local daemon supervisor</p>
              <p>\${escapeHtml(errorMessage || 'Start the service with a CLI command such as daemon list.')}</p>
            </div>
            <div style="margin-top: 0.75rem;">
              <button type="button" id="btn-retry-connection" class="primary">Retry connection</button>
            </div>
          </td>
        </tr>
      \`;

      const retryBtn = document.getElementById('btn-retry-connection');
      if (retryBtn) {
        retryBtn.addEventListener('click', function () {
          loadProcesses();
          connectSse();
        });
      }
    }

    async function loadProcesses() {
      const res = await apiRequest('/api/processes', 'GET');

      if (!res.success) {
        if (res.status === 401) {
          if (!queryToken || authToken === savedToken) {
            try {
              localStorage.removeItem(STORAGE_TOKEN_KEY);
            } catch {}
          }
          renderAuthError(res.error);
          return;
        }
        renderConnectionError(res.error);
        return;
      }

      hasLoadedOnce = true;
      if (!eventSource || eventSource.readyState === EventSource.OPEN) {
        document.getElementById('daemon-status-text').textContent = 'Connected to Local Service';
      }
      const processes = Array.isArray(res.data) ? res.data : [];
      const tbody = document.getElementById('process-list-body');
      document.getElementById('process-count').textContent =
        processes.length === 1 ? '1 process' : processes.length + ' processes';

      if (processes.length === 0) {
        lastRowSignature = '';
        tbody.innerHTML = '<tr><td colspan="6" class="state-panel">No background processes configured. Register one via CLI: <code>daemon start npm start --name web</code></td></tr>';
        return;
      }

      const nextSignature = JSON.stringify(processes.map(function (p) {
        return [p.id, p.name, p.script, p.args || [], p.status, p.lastError || '', pendingDeleteId === p.id];
      }));

      if (nextSignature === lastRowSignature) {
        const rows = tbody.querySelectorAll('tr[data-row-index]');
        processes.forEach(function (p, index) {
          const row = rows[index];
          if (!row) return;
          const pidEl = row.querySelector('.proc-pid');
          const memEl = row.querySelector('.proc-mem');
          const uptimeEl = row.querySelector('.proc-uptime');
          if (pidEl) pidEl.textContent = p.pid ? String(p.pid) : '-';
          if (memEl) memEl.textContent = formatBytes(p.metrics ? p.metrics.memoryRssBytes : 0);
          if (uptimeEl) uptimeEl.textContent = formatUptime(p.uptimeSeconds);
        });
        return;
      }

      lastRowSignature = nextSignature;
      tbody.innerHTML = processes.map(function (p, index) {
        const statusClass = 'status-' + escapeHtml(p.status || 'stopped');
        const cmdText = [p.script].concat(p.args || []).join(' ');
        const isConfirmingDelete = pendingDeleteId === p.id;
        const primaryAction = p.status === 'running'
          ? '<button type="button" class="action-btn-sm" data-action="stop" data-id="' + escapeHtml(p.id) + '">Stop</button>'
          : '<button type="button" class="action-btn-sm primary" data-action="start" data-id="' + escapeHtml(p.id) + '">Start</button>';

        const deleteActions = isConfirmingDelete
          ? '<button type="button" class="action-btn-sm danger" data-action="confirm-delete" data-id="' + escapeHtml(p.id) + '">Confirm delete</button>' +
            '<button type="button" class="action-btn-sm" data-action="cancel-delete" data-id="' + escapeHtml(p.id) + '">Cancel</button>'
          : '<button type="button" class="action-btn-sm danger" data-action="ask-delete" data-id="' + escapeHtml(p.id) + '">Delete</button>';

        const errorDetail = p.lastError
          ? '<div class="proc-error">' + escapeHtml(p.lastError) + '</div>'
          : '';

        return \`
          <tr data-row-index="\${index}">
            <td>
              <strong>\${escapeHtml(p.name)}</strong>
              <div class="proc-cmd">\${escapeHtml(cmdText)}</div>
              \${errorDetail}
            </td>
            <td><span class="status-badge \${statusClass}">\${escapeHtml(p.status)}</span></td>
            <td class="mono proc-pid">\${p.pid ? escapeHtml(p.pid) : '-'}</td>
            <td class="mono proc-mem">\${formatBytes(p.metrics ? p.metrics.memoryRssBytes : 0)}</td>
            <td class="proc-uptime">\${formatUptime(p.uptimeSeconds)}</td>
            <td>
              <div class="actions-group">
                \${primaryAction}
                <button type="button" class="action-btn-sm" data-action="restart" data-id="\${escapeHtml(p.id)}">Restart</button>
                <button type="button" class="action-btn-sm" data-action="logs" data-id="\${escapeHtml(p.id)}" data-name="\${escapeHtml(p.name)}">Logs</button>
                \${deleteActions}
              </div>
            </td>
          </tr>
        \`;
      }).join('');
    }

    async function viewLogs(id, name) {
      selectedProcessId = id;
      document.getElementById('selected-process-label').textContent = (name || id) + ' (' + id + ')';
      const display = document.getElementById('log-display');
      display.textContent = 'Loading logs for ' + (name || id) + '...';

      const res = await apiRequest('/api/processes/' + encodeURIComponent(id) + '/logs', 'GET');
      if (!res.success) {
        display.textContent = 'Failed to load logs: ' + (res.error || 'Unknown error');
        return;
      }

      const out = (res.data && res.data.out) || '';
      const err = (res.data && res.data.err) || '';
      const combined = (out + (err ? '\\n--- STDERR ---\\n' + err : '')).trim();
      display.textContent = combined || 'No stdout or stderr recorded yet for ' + (name || id) + '.';
    }

    document.getElementById('process-list-body').addEventListener('click', async function (event) {
      const btn = event.target.closest('button[data-action]');
      if (!btn) return;

      const action = btn.getAttribute('data-action');
      const id = btn.getAttribute('data-id');
      const name = btn.getAttribute('data-name');
      if (!action || !id) return;

      if (action === 'logs') {
        await viewLogs(id, name);
        return;
      }

      if (action === 'ask-delete') {
        pendingDeleteId = id;
        await loadProcesses();
        return;
      }

      if (action === 'cancel-delete') {
        pendingDeleteId = null;
        await loadProcesses();
        return;
      }

      btn.disabled = true;
      if (action === 'start') {
        await apiRequest('/api/processes/' + encodeURIComponent(id) + '/start', 'POST');
      } else if (action === 'stop') {
        await apiRequest('/api/processes/' + encodeURIComponent(id) + '/stop', 'POST');
      } else if (action === 'restart') {
        await apiRequest('/api/processes/' + encodeURIComponent(id) + '/restart', 'POST');
      } else if (action === 'confirm-delete') {
        pendingDeleteId = null;
        await apiRequest('/api/processes/' + encodeURIComponent(id), 'DELETE');
        if (selectedProcessId === id) {
          selectedProcessId = null;
          document.getElementById('selected-process-label').textContent = 'Select a process';
          document.getElementById('log-display').textContent = 'No process selected. Choose Logs on any process to view output.';
        }
      }

      await loadProcesses();
    });

    function connectSse() {
      closeSse();
      if (!authToken) {
        return;
      }

      eventSource = new EventSource('/api/events?token=' + encodeURIComponent(authToken));

      eventSource.addEventListener('status', function () {
        loadProcesses();
      });

      eventSource.addEventListener('log', function (e) {
        try {
          const data = JSON.parse(e.data);
          if (data.id === selectedProcessId && data.text) {
            const display = document.getElementById('log-display');
            if (display.textContent.indexOf('No stdout or stderr recorded yet') === 0 ||
                display.textContent.indexOf('Loading logs') === 0) {
              display.textContent = '';
            }
            display.textContent += data.text;
            display.scrollTop = display.scrollHeight;
          }
        } catch {}
      });

      eventSource.onerror = function () {
        if (!authToken) {
          closeSse();
          return;
        }
        document.getElementById('daemon-status-text').textContent =
          hasLoadedOnce ? 'Reconnecting to local service...' : 'Waiting for local service...';
      };

      eventSource.onopen = function () {
        document.getElementById('daemon-status-text').textContent = 'Connected to Local Service';
      };
    }

    function updateThemeButtonLabel(theme) {
      const btn = document.getElementById('btn-theme');
      if (btn) {
        btn.textContent = theme === 'light' ? 'Dark mode' : 'Light mode';
      }
    }

    const themeBtn = document.getElementById('btn-theme');
    themeBtn.addEventListener('click', function () {
      const current = document.documentElement.getAttribute('data-theme') || 'dark';
      const target = current === 'light' ? 'dark' : 'light';
      document.documentElement.setAttribute('data-theme', target);
      updateThemeButtonLabel(target);
      try {
        localStorage.setItem(STORAGE_THEME_KEY, target);
      } catch {}
    });

    let initialTheme = 'dark';
    try {
      if (localStorage.getItem(STORAGE_THEME_KEY) === 'light') {
        initialTheme = 'light';
      }
    } catch {}
    document.documentElement.setAttribute('data-theme', initialTheme);
    updateThemeButtonLabel(initialTheme);

    document.getElementById('btn-refresh').addEventListener('click', function () {
      loadProcesses();
    });

    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && pendingDeleteId !== null) {
        pendingDeleteId = null;
        loadProcesses();
      }
    });

    loadProcesses();
    connectSse();
    setInterval(loadProcesses, 5000);
  </script>
</body>
</html>`;
}
