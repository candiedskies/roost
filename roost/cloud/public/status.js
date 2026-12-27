/* Roost Cloud public status page. Read-only, no household data. */
(() => {
  const dot = document.getElementById('status-dot');
  const title = document.getElementById('status-title');
  const copy = document.getElementById('status-copy');
  const healthEl = document.getElementById('status-health');
  const readyEl = document.getElementById('status-ready');
  const timeEl = document.getElementById('status-time');

  async function probe(path, field) {
    try {
      const response = await fetch(path, { cache: 'no-store', credentials: 'omit', headers: { Accept: 'application/json' } });
      const payload = await response.json().catch(() => null);
      return response.ok && Boolean(payload?.[field]);
    } catch { return false; }
  }

  async function refresh() {
    if (dot) dot.className = 'status-dot status-dot--checking';
    if (title) title.textContent = 'Checking the service…';
    const [healthy, ready] = await Promise.all([probe('/healthz', 'ok'), probe('/readyz', 'ready')]);
    if (healthEl) healthEl.textContent = healthy ? 'Responding' : 'Not responding';
    if (readyEl) readyEl.textContent = ready ? 'Available' : 'Unavailable';
    const allOk = healthy && ready;
    if (dot) dot.className = `status-dot ${allOk ? 'status-dot--ok' : 'status-dot--down'}`;
    if (title) title.textContent = allOk ? 'All systems operational' : 'The service needs attention';
    if (copy) copy.textContent = allOk
      ? 'The web gateway and its control storage are responding normally.'
      : 'One of the health checks did not pass. Try again in a moment or contact the operator.';
    if (timeEl) timeEl.textContent = `Last checked ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}. Refreshes automatically every minute.`;
  }

  refresh();
  setInterval(refresh, 60_000);
})();
