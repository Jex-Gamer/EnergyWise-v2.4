/* Appliance tab: import, analysis rendering, charts. Uses helpers from app.js. */
const APPLIANCE_KEY = "energywise_appliance_csv_backup_v1";
const BASIS_KEY = "energywise_appliance_basis_v1";

function getBasis() { return "annual"; }
function showApplianceMessage(message, isError = false) {
  $("applianceMessage").textContent = message;
  $("applianceMessage").style.color = isError ? "#a33d31" : "#176b68";
}

async function importApplianceCsv(csv) {
  const result = await api("/api/appliances/import", { method: "POST", body: JSON.stringify({ csv }) });
  localStorage.setItem(APPLIANCE_KEY, csv);
  return result;
}
async function loadApplianceCsvFromUrl(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error("Could not load the appliance sample file.");
  return importApplianceCsv(await response.text());
}
async function restoreAppliances() {
  const saved = localStorage.getItem(APPLIANCE_KEY);
  if (saved) await api("/api/appliances/restore", { method: "POST", body: JSON.stringify({ csv: saved }) });
}
async function clearAppliances() {
  await api("/api/appliances", { method: "DELETE" });
  localStorage.removeItem(APPLIANCE_KEY);
}

const pct = v => (v === null || v === undefined ? "—" : `${fmt(v * 100, 1)}%`);
const STATUS_TEXT = { above: ["Above typical", "flag"], within: ["Within typical", "normal"], below: ["Below typical", "muted"], unknown: ["No reference", "muted"] };

function renderApplianceMetrics(d) {
  const s = d.summary;
  const items = [
    ["Tracked appliance use", fmt(s.tracked_annual_kwh, 0), "kWh per year (listed appliances)"],
    ["Household total", s.household_annual_kwh === null ? "—" : fmt(s.household_annual_kwh, 0), "kWh per year (from your bills)"],
    ["Share explained", pct(s.tracked_share_of_household), "of household use is in your list"],
    ["Tracked cost", s.tracked_annual_cost === null ? "—" : `$${fmt(s.tracked_annual_cost, 0)}`, "per year at your average rate"]
  ];
  $("applianceMetrics").innerHTML = items.map(([l, v, u]) => `<article class="metric"><span>${l}</span><strong>${v}</strong><small>${u}</small></article>`).join("");
}

function renderApplianceCharts(d) {
  const rows = d.appliances;
  const labels = rows.map(r => (r.quantity > 1 ? `${r.appliance} ×${r.quantity}` : r.appliance));
  const typLow = rows.map(r => (r.typical ? r.typical.low * r.quantity : null));
  const typHigh = rows.map(r => (r.typical ? r.typical.high * r.quantity : null));
  drawChart("applianceChart", {
    type: "bar",
    data: {
      labels,
      datasets: [
        { type: "bar", label: "Your rated kWh/year", data: rows.map(r => r.annual_kwh), borderWidth: 1 },
        { type: "line", label: "Typical low", data: typLow, showLine: false, pointStyle: "triangle", pointRadius: 7, borderWidth: 2 },
        { type: "line", label: "Typical high", data: typHigh, showLine: false, pointStyle: "rectRot", pointRadius: 7, borderWidth: 2 }
      ]
    },
    options: commonOptions("kWh per year")
  });

  const b = d.breakdown;
  if (b) {
    const slices = [...rows.map(r => [r.appliance, r.annual_kwh]), ["Other always-on load (not listed)", b.other_baseload_kwh], ["Weather-driven load (heating/cooling)", b.seasonal_kwh]].filter(([, v]) => v > 0);
    drawChart("breakdownChart", {
      type: "doughnut",
      data: { labels: slices.map(s => s[0]), datasets: [{ data: slices.map(s => Math.round(s[1])), borderWidth: 1 }] },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: "bottom" }, tooltip: { callbacks: { label: c => `${c.label}: ${fmt(c.parsed, 0)} kWh/yr` } } } }
    });
  } else {
    const slices = rows.map(r => [r.appliance, r.annual_kwh]);
    drawChart("breakdownChart", {
      type: "doughnut",
      data: { labels: slices.map(s => s[0]), datasets: [{ data: slices.map(s => Math.round(s[1])), borderWidth: 1 }] },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: "bottom" } } }
    });
  }
}

function applianceCheck(a) {
  if (a.watts_status === "above") return ["Hours don't match rating", "flag"];
  if (a.status === "above") return ["Above typical", "flag"];
  if (a.status === "unknown" && a.watts_status === "unknown") return ["No reference", "muted"];
  if (a.status === "below" || a.watts_status === "below") return ["Below typical", "muted"];
  return ["Looks plausible", "normal"];
}
function renderApplianceTable(d) {
  const head = ["Appliance", "Qty", "kWh/year (total)", "Hours/week", "Implied watts", "Typical watts", "% of home", "Cost/year", "Check"];
  const body = d.appliances.map(a => {
    const [label, cls] = applianceCheck(a);
    const tw = a.typical ? `${a.typical.watts_low.toLocaleString()}–${a.typical.watts_high.toLocaleString()}` : "—";
    return `<tr><td>${escapeHtml(a.appliance)}</td><td>${a.quantity}</td><td>${fmt(a.annual_kwh, 0)}</td><td>${a.hours_per_week === null ? "—" : fmt(a.hours_per_week, 1)}</td><td>${a.implied_avg_watts === null ? "—" : fmt(a.implied_avg_watts, 0)}</td><td>${tw}</td><td>${pct(a.share_of_household)}</td><td>${a.annual_cost === null ? "—" : "$" + fmt(a.annual_cost, 0)}</td><td class="${cls}">${label}</td></tr>`;
  }).join("");
  $("applianceTable").innerHTML = `<table><thead><tr>${head.map(h => `<th>${h}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table>`;
}

function renderApplianceFindings(d) {
  $("applianceFindings").innerHTML = d.findings.map(item => {
    const hasNumbers = item.potential_kwh !== null || item.potential_savings !== null;
    const numbers = hasNumbers ? `<div class="savings-row"><div><span>Potential excess use</span><strong>${item.potential_kwh === null ? "Not estimated" : fmt(item.potential_kwh, 0) + " kWh/yr (illustrative)"}</strong></div><div><span>Potential cost impact</span><strong>${item.potential_savings === null ? "Not estimated" : "Up to $" + fmt(item.potential_savings, 0) + "/yr (illustrative)"}</strong></div></div>` : "";
    return `<article class="insight-card ${escapeHtml(item.severity)}"><div class="insight-topline"><span>${escapeHtml(item.category)}</span><span>Evidence confidence: ${escapeHtml(item.confidence)}</span></div><h3>${escapeHtml(item.title)}</h3><div class="insight-section"><strong>What the data shows</strong><p>${escapeHtml(item.evidence)}</p></div><div class="insight-section"><strong>What it could mean</strong><p>${escapeHtml(item.interpretation)}</p></div><div class="action-box"><strong>Recommended next step</strong><p>${escapeHtml(item.action)}</p></div>${numbers}<p class="savings-note">${escapeHtml(item.savings_note)}</p><button class="ask-btn" data-ask="appliances" data-question="${escapeHtml(`Explain this appliance finding in plain language and tell me what to do about it: ${item.title}`)}">Ask the AI about this</button></article>`;
  }).join("");
}

function renderMissing(d) {
  const list = d.missing_loads || [];
  $("missingPanel").hidden = !list.length;
  $("missingLoads").innerHTML = list.map(l => `<span class="chip static">${escapeHtml(l)}</span>`).join("");
}

async function refreshAppliances() {
  try {
    const data = await api(`/api/appliances?basis=${getBasis()}`);
    $("applianceEmpty").hidden = true;
    $("applianceResults").hidden = false;
    $("applianceAssumption").textContent = data.assumption + " " + (data.breakdown?.method || "") + (data.household ? "" : " Load billing data too to compare against your whole-home use.");
    renderApplianceMetrics(data); renderApplianceCharts(data); renderApplianceTable(data); renderApplianceFindings(data); renderMissing(data);
    if (window.EnergyAI) window.EnergyAI.notifyData("appliances", `${data.applianceCount}|${data.summary.tracked_annual_kwh}|${data.household?.annual_kwh ?? ""}`);
  } catch (error) {
    $("applianceResults").hidden = true;
    $("applianceEmpty").hidden = false;
  }
}

$("applianceImportButton").addEventListener("click", async () => {
  const file = $("applianceFile").files[0];
  if (!file) return showApplianceMessage("Choose your appliance CSV file first.", true);
  try {
    const result = await importApplianceCsv(await file.text());
    showApplianceMessage(result.message);
    await refreshAppliances();
  } catch (error) { showApplianceMessage(error.message, true); }
});
