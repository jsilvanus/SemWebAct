export const webUiHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>SemWebAct Console</title>
  <style>
    :root { font-family: system-ui, -apple-system, sans-serif; color: #e2e8f0; background: #0f172a; }
    body { margin: 0; padding: 24px; max-width: 1120px; margin-inline: auto; }
    h1 { margin: 0 0 4px; font-size: 1.5rem; }
    .subtitle { color: #94a3b8; margin-bottom: 24px; font-size: 0.9rem; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); gap: 16px; }
    .card { background: #1e293b; border: 1px solid #334155; border-radius: 10px; padding: 16px; }
    .card h2 { margin: 0 0 12px; font-size: 1.05rem; color: #38bdf8; }
    input, textarea, select, button { font: inherit; padding: 6px 10px; border-radius: 6px; border: 1px solid #475569; background: #0f172a; color: #e2e8f0; }
    textarea { width: 100%; box-sizing: border-box; font-family: ui-monospace, monospace; font-size: 0.84rem; }
    button { background: #0284c7; border-color: #0284c7; cursor: pointer; font-weight: 500; }
    button:hover { background: #0369a1; }
    button.danger { background: #dc2626; border-color: #dc2626; }
    button.secondary { background: #334155; border-color: #475569; }
    .row { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; align-items: center; }
    .item { border-top: 1px solid #334155; padding: 8px 0; font-size: 0.88rem; }
    .badge { display: inline-block; padding: 2px 6px; border-radius: 4px; font-size: 0.75rem; background: #334155; }
    .badge.ok { background: #166534; color: #dcfce7; }
    .viewport { width: 100%; border: 1px solid #475569; border-radius: 6px; cursor: crosshair; display: block; margin-top: 8px; }
    code { background: #0f172a; padding: 2px 5px; border-radius: 4px; font-size: 0.82rem; }
  </style>
</head>
<body>
  <h1>SemWebAct Console</h1>
  <div class="subtitle">Semantic Web Actions — Sessions, Approvals, Adapter Registry &amp; Studio</div>

  <div class="grid">
    <div class="card">
      <h2>Pending Approvals</h2>
      <div id="approvals">Loading...</div>
    </div>

    <div class="card">
      <h2>Semantic Tools</h2>
      <div class="row">
        <button class="secondary" onclick="refreshTools()">Refresh WebMCP &amp; Adapters</button>
      </div>
      <div id="tools">Loading...</div>
    </div>
  </div>

  <div class="card" style="margin-top: 16px;">
    <h2>Browser Sessions (Interactive Login)</h2>
    <div class="row">
      <input id="siteInput" placeholder="Site ID (e.g. example)" />
      <input id="domainsInput" placeholder="Allowed domains (comma-separated)" style="flex: 1;" />
      <button onclick="createSession()">Create Session</button>
    </div>
    <div id="sessions"></div>
    <div id="viewer" style="display: none; margin-top: 12px;">
      <div class="row">
        <strong id="activeSessionLabel"></strong>
        <input id="navUrl" placeholder="https://example.com" style="flex: 1;" />
        <button onclick="navigateSession()">Go</button>
        <button class="secondary" onclick="refreshScreenshot()">Refresh</button>
      </div>
      <div class="row">
        <input id="typeText" placeholder="Type text into focused field..." style="flex: 1;" />
        <button onclick="sendType()">Type</button>
        <button class="secondary" onclick="sendPress('Enter')">Enter</button>
        <button class="secondary" onclick="sendPress('Tab')">Tab</button>
      </div>
      <img id="screenImg" class="viewport" alt="Session viewport" onclick="handleImageClick(event)" />
    </div>
  </div>

  <div class="grid" style="margin-top: 16px;">
    <div class="card">
      <h2>Adapter Registry</h2>
      <div class="row">
        <input id="installUrl" placeholder="https://.../adapter.yaml" style="flex: 1;" />
        <button onclick="installFromUrl()">Install URL</button>
      </div>
      <div id="adapters">Loading...</div>
    </div>

    <div class="card">
      <h2>Adapter Studio</h2>
      <div class="row">
        <input id="studioSite" placeholder="Site (e.g. example.com)" />
        <button onclick="startStudioRecording()">Start Recording</button>
        <span id="studioRecStatus" class="badge">idle</span>
      </div>
      <div class="row">
        <select id="stepType">
          <option value="fill">fill</option>
          <option value="click">click</option>
          <option value="press">press</option>
        </select>
        <input id="stepLabel" placeholder="Object label (e.g. search_box)" />
        <input id="stepLocator" placeholder="Locator (e.g. label:Search)" />
        <input id="stepValue" placeholder="Value / Key" />
        <button class="secondary" onclick="addStudioStep()">Add Step</button>
      </div>
      <div class="row">
        <input id="studioId" placeholder="Adapter ID (e.g. site.search)" />
        <input id="studioAction" placeholder="Action (e.g. search)" />
        <button onclick="generateStudioYaml()">Generate YAML</button>
        <button onclick="saveStudioYaml()">Save &amp; Activate</button>
      </div>
      <textarea id="studioYaml" rows="8" placeholder="Generated adapter YAML will appear here..."></textarea>
    </div>
  </div>

  <div class="card" style="margin-top: 16px;">
    <h2>Activity Log</h2>
    <div id="activity">Loading...</div>
  </div>

  <script>
    let activeSessionId = null;
    let activeRecordingId = null;

    async function api(path, method = "GET", body) {
      const res = await fetch(path, {
        method,
        headers: body ? { "content-type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      return res.json();
    }

    async function refreshAll() {
      const [toolsData, approvalsData, sessionsData, activityData, adaptersData] = await Promise.all([
        api("/api/tools"),
        api("/api/approvals"),
        api("/api/sessions"),
        api("/api/activity"),
        api("/api/adapters"),
      ]);

      document.getElementById("tools").innerHTML = (toolsData.tools || []).map(t =>
        \`<div class="item"><strong>\${t.name}</strong><br/><span>\${t.description}</span></div>\`
      ).join("") || "<div class='item'>No tools loaded</div>";

      document.getElementById("approvals").innerHTML = (approvalsData.approvals || []).map(a => \`
        <div class="item">
          <span class="badge">\${a.status}</span> <strong>\${a.actionId}</strong> (\${a.risk})
          \${a.token ? \`<br/>Token: <code>\${a.token}</code>\` : ""}
          \${a.status === "pending" ? \`
            <div class="row" style="margin-top:6px;">
              <button onclick="approve('\${a.id}')">Approve</button>
              <button class="danger" onclick="deny('\${a.id}')">Deny</button>
            </div>\` : ""}
        </div>
      \`).join("") || "<div class='item'>No approval requests</div>";

      document.getElementById("sessions").innerHTML = (sessionsData.sessions || []).map(s => \`
        <div class="item row">
          <span><strong>\${s.site}</strong> (<code>\${s.sessionId}</code>)</span>
          <button class="secondary" onclick="selectSession('\${s.sessionId}', '\${s.site}')">Open</button>
          <button class="danger" onclick="destroySession('\${s.sessionId}')">Close</button>
        </div>
      \`).join("") || "<div class='item'>No active browser sessions</div>";

      document.getElementById("adapters").innerHTML = (adaptersData.adapters || []).map(a => \`
        <div class="item row">
          <span>
            <strong>\${a.id}</strong> @ <code>\${a.version}</code>
            <span class="badge">\${a.source}</span>
            \${a.pinned ? '<span class="badge ok">pinned</span>' : ''}
            \${a.trust?.trustedPublisher ? '<span class="badge ok">trusted</span>' : ''}
          </span>
          <button class="secondary" onclick="pinAdapter('\${a.id}', '\${a.version}')">Pin</button>
        </div>
      \`).join("") || "<div class='item'>No adapters installed</div>";

      document.getElementById("activity").innerHTML = (activityData.entries || []).slice().reverse().slice(0, 20).map(e => \`
        <div class="item">
          <span class="badge">\${e.result}</span> <strong>\${e.actionId}</strong>
          via <code>\${e.source}</code> (\${e.risk}) — \${e.timestamp}
        </div>
      \`).join("") || "<div class='item'>No activity yet</div>";
    }

    async function refreshTools() { await api("/api/tools/refresh", "POST", {}); refreshAll(); }
    async function approve(id) { await api(\`/api/approvals/\${id}/approve\`, "POST", {}); refreshAll(); }
    async function deny(id) { await api(\`/api/approvals/\${id}/deny\`, "POST", {}); refreshAll(); }

    async function installFromUrl() {
      const url = document.getElementById("installUrl").value.trim();
      if (!url) return;
      await api("/api/adapters/install", "POST", { url });
      document.getElementById("installUrl").value = "";
      refreshAll();
    }

    async function pinAdapter(id, version) {
      await api(\`/api/adapters/\${encodeURIComponent(id)}/pin\`, "POST", { version });
      refreshAll();
    }

    async function startStudioRecording() {
      const site = document.getElementById("studioSite").value.trim() || "example.com";
      const rec = await api("/api/studio/recordings", "POST", { site });
      activeRecordingId = rec.id;
      document.getElementById("studioRecStatus").textContent = "recording: " + rec.id.slice(0, 8);
    }

    async function addStudioStep() {
      if (!activeRecordingId) return;
      const type = document.getElementById("stepType").value;
      const semanticLabel = document.getElementById("stepLabel").value.trim() || "target";
      const loc = document.getElementById("stepLocator").value.trim();
      const value = document.getElementById("stepValue").value;
      await api(\`/api/studio/recordings/\${activeRecordingId}/events\`, "POST", {
        type,
        url: "https://" + (document.getElementById("studioSite").value.trim() || "example.com"),
        semanticLabel,
        candidateLocators: loc ? [loc] : [],
        value,
      });
    }

    async function generateStudioYaml() {
      if (!activeRecordingId) return;
      const site = document.getElementById("studioSite").value.trim() || "example.com";
      const id = document.getElementById("studioId").value.trim() || "studio.recorded";
      const actionName = document.getElementById("studioAction").value.trim() || "run";
      const res = await api(\`/api/studio/recordings/\${activeRecordingId}/generate\`, "POST", {
        id,
        name: id,
        domains: [site],
        actionName,
      });
      document.getElementById("studioYaml").value = res.adapterYaml || "";
    }

    async function saveStudioYaml() {
      const adapterYaml = document.getElementById("studioYaml").value;
      if (!adapterYaml.trim()) return;
      await api("/api/studio/adapters/save", "POST", { adapterYaml });
      refreshAll();
    }

    async function createSession() {
      const site = document.getElementById("siteInput").value.trim();
      const domains = document.getElementById("domainsInput").value.split(",").map(s => s.trim()).filter(Boolean);
      if (!site || !domains.length) return;
      const created = await api("/api/sessions", "POST", { site, allowedDomains: domains });
      if (created.sessionId) selectSession(created.sessionId, site);
      refreshAll();
    }

    async function destroySession(id) {
      await api(\`/api/sessions/\${id}\`, "DELETE");
      if (activeSessionId === id) {
        activeSessionId = null;
        document.getElementById("viewer").style.display = "none";
      }
      refreshAll();
    }

    function selectSession(id, site) {
      activeSessionId = id;
      document.getElementById("activeSessionLabel").textContent = site + " (" + id.slice(0, 8) + ")";
      document.getElementById("viewer").style.display = "block";
      refreshScreenshot();
    }

    async function refreshScreenshot() {
      if (!activeSessionId) return;
      const res = await api(\`/api/sessions/\${activeSessionId}/screenshot\`, "POST", {});
      if (res.dataBase64) {
        document.getElementById("screenImg").src = "data:image/png;base64," + res.dataBase64;
      }
    }

    async function navigateSession() {
      const url = document.getElementById("navUrl").value.trim();
      if (!activeSessionId || !url) return;
      await api(\`/api/sessions/\${activeSessionId}/navigate\`, "POST", { url });
      await refreshScreenshot();
    }

    async function handleImageClick(ev) {
      if (!activeSessionId) return;
      const img = ev.target;
      const rect = img.getBoundingClientRect();
      const x = Math.round((ev.clientX - rect.left) * (img.naturalWidth / rect.width));
      const y = Math.round((ev.clientY - rect.top) * (img.naturalHeight / rect.height));
      await api(\`/api/sessions/\${activeSessionId}/interact\`, "POST", { type: "click", x, y });
      await refreshScreenshot();
    }

    async function sendType() {
      const text = document.getElementById("typeText").value;
      if (!activeSessionId || !text) return;
      await api(\`/api/sessions/\${activeSessionId}/interact\`, "POST", { type: "type", text });
      document.getElementById("typeText").value = "";
      await refreshScreenshot();
    }

    async function sendPress(key) {
      if (!activeSessionId) return;
      await api(\`/api/sessions/\${activeSessionId}/interact\`, "POST", { type: "press", key });
      await refreshScreenshot();
    }

    refreshAll();
    setInterval(refreshAll, 4000);
  </script>
</body>
</html>`;
