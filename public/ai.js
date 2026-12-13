/* AI assistant panels. The browser never sees the API key; the server talks to Gemini.
   - The analysis report runs automatically the first time you open a tab with data loaded.
   - Chat answers stream in word by word, can use calculator tools, and are fact-checked. */

const AI_COPY = {
  waste: {
    title: "AI analysis of your bills",
    blurb: "Gemini reads ENERGYWISE's weather-adjusted results and explains what they mean for your household.",
    placeholder: "Ask about your bills, for example: what would raising my AC setpoint 3°F save?",
    chips: ["Which bills were higher than the weather explains?", "What would raising my AC setpoint by 3°F save?", "Is my price per kWh normal?", "What should I do first?"]
  },
  appliances: {
    title: "AI analysis of your appliances",
    blurb: "Gemini checks your appliance list against your bills and tells you what to verify first.",
    placeholder: "Ask about your appliances, for example: which number looks wrong?",
    chips: ["Which of my appliance numbers look wrong?", "What would cutting my TV time in half save?", "What big loads am I missing?", "How do I measure an appliance with a plug-in meter?"]
  }
};

/* Minimal, safe markdown: escape first, then add bold/italic/lists/paragraphs. */
function renderMarkdown(text) {
  const inline = s => escapeHtml(s).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/(^|[^*])\*(?!\s)(.+?)\*/g, "$1<em>$2</em>").replace(/`([^`]+)`/g, "<code>$1</code>");
  const out = [];
  let list = null;
  const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    let m;
    if (!line) { close(); continue; }
    if ((m = line.match(/^[-*•]\s+(.*)/))) { if (list !== "ul") { close(); out.push("<ul>"); list = "ul"; } out.push(`<li>${inline(m[1])}</li>`); }
    else if ((m = line.match(/^\d+[.)]\s+(.*)/))) { if (list !== "ol") { close(); out.push("<ol>"); list = "ol"; } out.push(`<li>${inline(m[1])}</li>`); }
    else if ((m = line.match(/^#{1,4}\s+(.*)/))) { close(); out.push(`<p><strong>${inline(m[1])}</strong></p>`); }
    else { close(); out.push(`<p>${inline(line)}</p>`); }
  }
  close();
  return out.join("");
}

function renderVerification(v) {
  if (!v || !v.checked) return "";
  const bad = v.checked - v.matched;
  const via = v.tools_used ? " or its calculator" : "";
  if (!bad) return `<div class="verify ok"><strong>✓ Fact-check:</strong> all ${v.checked} figures in this answer match your data${via}.</div>`;
  return `<div class="verify warn"><strong>Fact-check:</strong> ${v.matched} of ${v.checked} figures matched your data${via}. Could not match: ${v.unverified.map(escapeHtml).join(", ")}. These may be the AI's own rounding or arithmetic, so double-check them.</div>`;
}

function renderAiReport(r) {
  const str = v => (typeof v === "string" ? v : "");
  const arr = v => (Array.isArray(v) ? v : []);
  const level = v => (["high", "medium", "low"].includes(String(v).toLowerCase()) ? String(v).toLowerCase() : "medium");
  const findings = arr(r.key_findings).map(f => `<div class="ai-finding ${level(f.priority)}"><span class="tag">${level(f.priority)} priority</span><strong>${escapeHtml(str(f.title))}</strong><p>${escapeHtml(str(f.detail))}</p></div>`).join("");
  const actions = arr(r.actions).map(a => `<li><strong>${escapeHtml(str(a.action))}</strong><span>${escapeHtml(str(a.why))}</span><em>Effort: ${escapeHtml(str(a.effort) || "n/a")} · Impact: ${escapeHtml(str(a.estimated_impact) || "not estimated")}</em></li>`).join("");
  const checks = arr(r.things_to_check).map(c => `<li>${escapeHtml(typeof c === "string" ? c : JSON.stringify(c))}</li>`).join("");
  return `<div class="ai-report"><h3>${escapeHtml(str(r.headline) || "AI analysis")}</h3><div class="ai-text">${renderMarkdown(str(r.summary))}</div>${findings ? `<h4>Key findings</h4><div class="ai-findings">${findings}</div>` : ""}${actions ? `<h4>Suggested actions</h4><ol class="ai-actions">${actions}</ol>` : ""}${checks ? `<h4>Worth checking or measuring</h4><ul class="ai-checks">${checks}</ul>` : ""}${r.caveats ? `<p class="savings-note">${escapeHtml(str(r.caveats))}</p>` : ""}${renderVerification(r.verification)}</div>`;
}

const panels = {};

function mountAiPanel(root) {
  const scope = root.dataset.scope;
  const copy = AI_COPY[scope];
  const state = { scope, root, dataKey: null, running: false, configured: null, history: [], shownKey: null };
  panels[scope] = state;

  root.innerHTML = `<section class="panel ai-panel">
    <div class="ai-head"><div><h2>${copy.title}</h2><p>${copy.blurb}</p></div><span class="ai-badge" data-role="badge">Gemini + your data</span></div>
    <div class="ai-setup" data-role="setup" hidden></div>
    <div data-role="report" class="ai-report-slot" aria-live="polite"><p class="hint">Load your data and open this tab: the analysis writes itself here automatically.</p></div>
    <div class="ai-actions-row"><button class="secondary" data-role="generate">Regenerate analysis</button></div>
    <h3 class="chat-title">Ask a question about your home</h3>
    <div class="chips" data-role="chips">${copy.chips.map(c => `<button type="button" class="chip">${escapeHtml(c)}</button>`).join("")}</div>
    <div class="chat-log" data-role="log" aria-live="polite"></div>
    <div class="chat-input"><input type="text" maxlength="500" data-role="input" placeholder="${escapeHtml(copy.placeholder)}"><button data-role="send">Send</button></div>
    <p class="hint">AI answers can be wrong. The assistant works from your numbers, can run calculations on them, and every figure it writes is checked against your data, but it is not professional advice. Questions send a summary of your bills and appliance list to Google's Gemini API.</p>
  </section>`;
  const q = role => root.querySelector(`[data-role="${role}"]`);
  const log = q("log"), input = q("input"), sendBtn = q("send"), genBtn = q("generate"), slot = q("report"), setup = q("setup");
  const basis = () => (typeof getBasis === "function" ? getBasis() : "annual");
  const cacheKey = () => `ew_ai_${scope}_${state.dataKey}`;

  function showSetupHelp(message) { setup.hidden = false; setup.innerHTML = `<strong>AI is not connected yet.</strong><p>${escapeHtml(message)}</p>`; }

  async function generate() {
    if (state.running || !state.dataKey) return;
    state.running = true; genBtn.disabled = true;
    slot.innerHTML = `<div class="ai-skeleton"><span><span class="spinner"></span> Analyzing your data with Gemini… usually 5–15 seconds.</span><i></i><i></i><i></i></div>`;
    try {
      const data = await api("/api/ai/feedback", { method: "POST", body: JSON.stringify({ scope, basis: basis() }) });
      try { sessionStorage.setItem(cacheKey(), JSON.stringify(data.report)); } catch { /* storage full or blocked */ }
      slot.innerHTML = renderAiReport(data.report);
      state.shownKey = state.dataKey;
    } catch (error) {
      slot.innerHTML = `<p class="message" style="color:#a33d31">${escapeHtml(error.message)} <button class="chip" type="button" data-role="retry">Try again</button></p>`;
      slot.querySelector('[data-role="retry"]')?.addEventListener("click", generate);
    } finally { state.running = false; genBtn.disabled = false; }
  }

  function tryAuto() {
    if (!state.dataKey || state.running || state.configured !== true) return;
    if (root.offsetParent === null) return;            // tab not visible yet
    if (state.shownKey === state.dataKey) return;      // already showing this data
    let cached = null;
    try { cached = sessionStorage.getItem(cacheKey()); } catch { /* ignore */ }
    if (cached) { try { slot.innerHTML = renderAiReport(JSON.parse(cached)); state.shownKey = state.dataKey; return; } catch { /* regenerate */ } }
    generate();
  }
  state.tryAuto = tryAuto;

  state.setData = key => {
    if (key === state.dataKey) return;
    state.dataKey = key; state.shownKey = null; state.history = []; log.innerHTML = "";
    slot.innerHTML = `<p class="hint">Open this tab to see the analysis.</p>`;
    tryAuto();
  };

  function addBubble(role, html) {
    const el = document.createElement("div");
    el.className = `chat-msg ${role}`;
    el.innerHTML = html;
    log.appendChild(el);
    log.scrollTop = log.scrollHeight;
    return el;
  }

  async function send(text) {
    const question = text.trim();
    if (!question || sendBtn.disabled) return;
    input.value = "";
    addBubble("user", escapeHtml(question));
    state.history.push({ role: "user", text: question });
    const bubble = addBubble("assistant pending", "<span class='spinner'></span> Thinking…");
    sendBtn.disabled = true;
    let answer = "", verification = null, failed = false;
    const paint = () => { bubble.className = "chat-msg assistant"; bubble.innerHTML = renderMarkdown(answer) + renderVerification(verification); log.scrollTop = log.scrollHeight; };
    try {
      const response = await fetch("/api/ai/chat", { method: "POST", headers: { "Content-Type": "application/json", "X-Workspace-ID": workspaceId }, body: JSON.stringify({ scope, messages: state.history, basis: basis() }) });
      if (!response.ok || !(response.headers.get("content-type") || "").includes("ndjson")) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || "Request failed.");
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      const handle = event => {
        if (event.type === "status") { if (!answer) bubble.innerHTML = `<span class='spinner'></span> ${escapeHtml(event.text)}…`; }
        else if (event.type === "delta") { answer += event.text; paint(); }
        else if (event.type === "verify") { verification = event; paint(); }
        else if (event.type === "error") { failed = true; if (!answer) { bubble.className = "chat-msg assistant error"; bubble.textContent = event.message; } else { answer += `\n\n*(${event.message})*`; paint(); } }
      };
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let i;
        while ((i = buffer.indexOf("\n")) >= 0) { const line = buffer.slice(0, i).trim(); buffer = buffer.slice(i + 1); if (line) { try { handle(JSON.parse(line)); } catch { /* skip bad line */ } } }
      }
      if (answer && !failed) state.history.push({ role: "assistant", text: answer });
      else if (!answer) state.history.pop();
    } catch (error) {
      bubble.className = "chat-msg assistant error";
      bubble.textContent = error.message;
      state.history.pop();
    } finally { sendBtn.disabled = false; input.focus(); }
  }
  state.send = send;

  genBtn.addEventListener("click", () => { state.shownKey = null; try { sessionStorage.removeItem(cacheKey()); } catch { /* ignore */ } generate(); });
  sendBtn.addEventListener("click", () => send(input.value));
  input.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); send(input.value); } });
  root.querySelectorAll(".chip").forEach(chip => chip.addEventListener("click", () => send(chip.textContent)));

  api("/api/ai/status").then(s => {
    state.configured = Boolean(s.configured);
    if (!s.configured) showSetupHelp("The site owner needs to add a Google AI Studio key as the GEMINI_API_KEY environment variable on the server. Everything else in ENERGYWISE keeps working without it.");
    else tryAuto();
  }).catch(() => {});
}

document.querySelectorAll(".ai-mount").forEach(mountAiPanel);

window.EnergyAI = {
  notifyData(scope, key) { panels[scope]?.setData(key); },
  onTab() { setTimeout(() => Object.values(panels).forEach(p => p.tryAuto()), 50); },
  ask(scope, question) {
    const p = panels[scope];
    if (!p) return;
    p.root.scrollIntoView({ behavior: "smooth", block: "start" });
    p.send(question);
  }
};

document.addEventListener("click", event => {
  const button = event.target.closest("[data-ask]");
  if (button) window.EnergyAI.ask(button.dataset.ask, button.dataset.question);
});
