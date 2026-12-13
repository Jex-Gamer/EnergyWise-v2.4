const $ = id => document.getElementById(id);
const chartInstances = {};
const WORKSPACE_KEY = "energywise_workspace_id_v1";
const CSV_KEY = "energywise_csv_backup_v1";
let workspaceId = localStorage.getItem(WORKSPACE_KEY);
if (!workspaceId) {
  workspaceId = crypto.randomUUID();
  localStorage.setItem(WORKSPACE_KEY, workspaceId);
}
function fmt(value, digits = 2) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
  return Number(value).toLocaleString(undefined, { maximumFractionDigits: digits, minimumFractionDigits: digits });
}
function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
}
function showMessage(message, isError = false) {
  $("message").textContent = message;
  $("message").style.color = isError ? "#a33d31" : "#176b68";
}
async function api(url, options = {}) {
  const response = await fetch(url, { headers: { "Content-Type": "application/json", "X-Workspace-ID": workspaceId, ...(options.headers || {}) }, ...options });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Request failed.");
  return data;
}
function drawChart(id, config) {
  if (chartInstances[id]) chartInstances[id].destroy();
  const canvas = $(id);
  if (!canvas || typeof Chart === "undefined") return;
  chartInstances[id] = new Chart(canvas, config);
}
function commonOptions(yTitle) {
  return { responsive: true, maintainAspectRatio: false, interaction: { mode: "index", intersect: false }, plugins: { legend: { position: "bottom" } }, scales: { x: { ticks: { maxRotation: 55, minRotation: 0 } }, y: { beginAtZero: true, title: { display: true, text: yTitle } } } };
}
function renderMetrics(data) {
  const s = data.summary, nb = data.next_bill, y = data.year_over_year;
  const sign = v => (v > 0 ? "+" : "");
  const values = [
    ["Total electricity", fmt(s.total_kwh, 0), `kWh over ${data.recordCount} bills`],
    ["Total cost", `$${fmt(s.total_charges, 0)}`, "all imported bills"],
    ["Average bill", `$${fmt(s.average_bill, 0)}`, "per billing period"],
    ["Average price", `$${fmt(s.average_cost_per_kwh, 3)}`, "per kWh (charges ÷ usage)"],
    ["Next bill estimate", nb && nb.expected_cost !== null ? `$${fmt(nb.expected_cost, 0)}` : "—", nb ? `about ${fmt(nb.expected_kwh, 0)} kWh` : "needs about a year of bills"],
    ["Vs. a year ago", y ? `${sign(y.daily_use_change_percent)}${fmt(y.daily_use_change_percent, 1)}%` : "—", y ? `daily use; cost ${y.cost_change_percent === null ? "n/a" : sign(y.cost_change_percent) + fmt(y.cost_change_percent, 1) + "%"}` : "needs 13+ months of bills"]
  ];
  $("metrics").innerHTML = values.map(([label, value, unit]) => `<article class="metric"><span>${label}</span><strong>${value}</strong><small>${unit}</small></article>`).join("");
  $("recordCount").textContent = `${data.recordCount} billing periods analyzed`;
}
function renderCharts(data) {
  const rows = data.chart_data, labels = rows.map(row => row.period_start);
  drawChart("usageChart", { type: "line", data: { labels, datasets: [{ label: "Electricity use (kWh)", data: rows.map(r => r.usage_kwh), borderWidth: 2, tension: 0.2 }] }, options: commonOptions("kWh per billing period") });
  drawChart("chargesChart", { type: "bar", data: { labels, datasets: [{ label: "Bill amount ($)", data: rows.map(r => r.charges), borderWidth: 1 }] }, options: commonOptions("US dollars per billing period") });
  drawChart("trendChart", { type: "line", data: { labels, datasets: [{ label: "Actual kWh/day", data: rows.map(r => r.daily_kwh), borderWidth: 2, tension: 0.15 }, { label: "Straight-line trend", data: rows.map(r => r.regression_daily_kwh), borderWidth: 2, borderDash: [6, 5], tension: 0, pointRadius: 0 }] }, options: commonOptions("kWh per day") });
  drawChart("dailyChart", { type: "bar", data: { labels, datasets: [{ label: "Daily-normalized use (kWh/day)", data: rows.map(r => r.daily_kwh), borderWidth: 1 }] }, options: commonOptions("kWh per day") });
  drawChart("costChart", { type: "scatter", data: { datasets: [{ label: "Each billing period", data: rows.map(r => ({ x: r.usage_kwh, y: r.charges })) }] }, options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: "bottom" } }, scales: { x: { title: { display: true, text: "Electricity use (kWh)" } }, y: { title: { display: true, text: "Current charges ($)" } } } } });
  drawChart("dailyCostChart", { type: "bar", data: { labels, datasets: [{ label: "Daily charges ($/day)", data: rows.map(r => r.daily_charge), borderWidth: 1 }] }, options: commonOptions("USD per day") });
}
function renderPlainTrend(data) {
  const t = data.plain_trend;
  if (!t) { $("trendSummary").textContent = "Not enough data for a trend."; return; }
  $("trendSummary").innerHTML = `<strong>Trend rate: ${t.change_per_year_kwh_per_day >= 0 ? "+" : ""}${fmt(t.change_per_year_kwh_per_day, 1)} kWh/day per year${t.change_per_year_percent === null ? "" : ` (${t.change_per_year_percent >= 0 ? "+" : ""}${fmt(t.change_per_year_percent, 1)}% per year)`} · R² = ${fmt(t.r_squared, 2)}</strong><br>${escapeHtml(t.summary)}`;
}
function renderForecastPlain(data) {
  const n = data.next_bill;
  if (!n) { $("forecastPlain").innerHTML = `<p class="subtext">A next-bill estimate needs about a year of bills so it can account for the season. See the technical section for a straight-line estimate.</p>`; return; }
  const range = (lo, hi, pre = "") => (lo === null ? "—" : `${pre}${fmt(lo, 0)} – ${pre}${fmt(hi, 0)}`);
  $("forecastPlain").innerHTML = `<div class="results-grid"><div class="result-item"><span>Likely bill (${escapeHtml(n.period_start)} to ${escapeHtml(n.period_end)})</span><strong>${n.expected_cost === null ? "—" : "$" + fmt(n.expected_cost, 0)}</strong><span>Range ${range(n.low_cost, n.high_cost, "$")}</span></div><div class="result-item"><span>Likely electricity use</span><strong>${fmt(n.expected_kwh, 0)} kWh</strong><span>Range ${range(n.low_kwh, n.high_kwh)} kWh</span></div><div class="result-item"><span>Price assumed</span><strong>$${fmt(n.rate_per_kwh, 3)}/kWh</strong><span>Median of your last 6 bills</span></div></div><p class="subtext"><strong>Method:</strong> ${escapeHtml(n.method)}. Assumes typical weather for that month; an unusually hot or cold month will differ. Rates can change.</p>`;
}
function renderExpectedChart(data) {
  const rows = data.chart_data, eu = data.expected_use, labels = rows.map(r => r.period_start);
  const flagged = rows.map(r => r.weather_flagged);
  const modelName = eu.model === "weather" ? "Weather-adjusted model" : eu.model === "seasonal" ? "Time-of-year model (add your location for a weather-adjusted one)" : null;
  $("expectedSubtext").textContent = modelName
    ? `${modelName}: explains ${fmt((eu.r_squared || 0) * 100, 0)}% of your ups and downs; typical error ±${fmt(eu.typical_error_kwh_per_day, 1)} kWh/day. Red points are bills well above what was expected.`
    : (eu.note || "Not enough data for an expected-use model.");
  const datasets = [{ label: "Actual kWh/day", data: rows.map(r => r.daily_kwh), borderWidth: 2, tension: 0.15, pointRadius: flagged.map(f => (f ? 7 : 3)), pointBackgroundColor: flagged.map(f => (f ? "#c0392b" : undefined)), pointBorderColor: flagged.map(f => (f ? "#c0392b" : undefined)) }];
  if (modelName) datasets.push({ label: "Expected kWh/day", data: rows.map(r => r.expected_daily_kwh), borderWidth: 2, borderDash: [6, 5], tension: 0.15, pointRadius: 0 });
  drawChart("expectedChart", { type: "line", data: { labels, datasets }, options: commonOptions("kWh per day") });
}
function renderStatistics(data) {
  const s = data.statistics;
  const rows = [["Mean daily use", s.mean_daily_kwh, "kWh/day"], ["Median daily use", s.median_daily_kwh, "kWh/day"], ["Sample standard deviation", s.sample_standard_deviation, "kWh/day"], ["Sample variance", s.sample_variance, "(kWh/day)²"], ["Minimum daily use", s.minimum_daily_kwh, "kWh/day"], ["Maximum daily use", s.maximum_daily_kwh, "kWh/day"], ["First quartile (Q1)", s.q1, "kWh/day"], ["Third quartile (Q3)", s.q3, "kWh/day"], ["Interquartile range", s.iqr, "kWh/day"], ["Median absolute deviation", s.mad, "kWh/day"], ["Coefficient of variation", s.coefficient_of_variation, "ratio"]];
  $("statisticsTable").innerHTML = `<table><thead><tr><th>Statistic</th><th>Value</th><th>Unit</th></tr></thead><tbody>${rows.map(([name, value, unit]) => `<tr><td>${name}</td><td>${fmt(value, 4)}</td><td>${unit}</td></tr>`).join("")}</tbody></table>`;
}
function renderModels(data) {
  const r = data.relationships, m = data.regression;
  const items = [["Correlation: usage vs charges", r.correlation_usage_and_charges, "Pearson r; −1 to +1"], ["Correlation: daily use vs daily charge", r.correlation_daily_usage_and_daily_charge, "Pearson r; −1 to +1"], ["Linear regression R²", m?.r_squared, "Fit of trend against daily use"], ["Regression slope", m?.slope_daily_kwh_per_period, "Change in kWh/day per period"]];
  $("modelResults").innerHTML = items.map(([label, value, note]) => `<div class="result-item"><span>${label}</span><strong>${fmt(value, 4)}</strong><span>${note}</span></div>`).join("");
}
function renderAnomalies(data) {
  $("anomalyTable").innerHTML = `<table><thead><tr><th>Period start</th><th>Period end</th><th>kWh</th><th>kWh/day</th><th>Z-score</th><th>Robust Z</th><th>IQR flag</th><th>MAD flag</th><th>Screening</th></tr></thead><tbody>${data.anomalies.map(row => `<tr><td>${escapeHtml(row.period_start)}</td><td>${escapeHtml(row.period_end)}</td><td>${fmt(row.electricity_kwh, 0)}</td><td>${fmt(row.daily_kwh)}</td><td>${fmt(row.z_score, 3)}</td><td>${fmt(row.robust_z_score, 3)}</td><td>${row.iqr_flag ? "Yes" : "No"}</td><td>${row.mad_flag ? "Yes" : "No"}</td><td class="${row.flagged ? "flag" : "normal"}">${row.flagged ? "Unusual" : "Within screen"}</td></tr>`).join("")}</tbody></table>`;
}
function renderForecast(data) {
  const f = data.forecast;
  $("forecast").innerHTML = `<div class="results-grid"><div class="result-item"><span>Estimated daily use</span><strong>${fmt(f.estimated_next_period_daily_kwh)} kWh/day</strong></div><div class="result-item"><span>Assumed period length</span><strong>${fmt(f.assumed_next_period_days, 1)} days</strong></div><div class="result-item"><span>Estimated period use</span><strong>${fmt(f.estimated_next_period_kwh)} kWh</strong></div></div><p class="subtext"><strong>Method:</strong> ${escapeHtml(f.method)}. ${escapeHtml(f.caution)}</p>`;
}
function renderInsights(data) {
  const insights = data.insights || [];
  const actionable = insights.filter(item => item.severity !== "info").length;
  $("insightSummary").innerHTML = `<strong>${actionable} finding${actionable === 1 ? "" : "s"} to investigate</strong><span> · ${data.recordCount} billing periods analyzed · Findings are leads, not diagnoses</span>`;
  $("insightsList").innerHTML = insights.map(item => {
    const savings = item.potential_savings === null || item.potential_savings === undefined ? "Not estimated" : `Up to $${fmt(item.potential_savings)} (illustrative)`;
    const excess = item.potential_kwh === null || item.potential_kwh === undefined ? "Not estimated" : `${fmt(item.potential_kwh)} kWh (illustrative)`;
    const hasNumbers = item.potential_kwh !== null && item.potential_kwh !== undefined || item.potential_savings !== null && item.potential_savings !== undefined;
    const periods = item.periods?.length ? `<div class="insight-periods"><strong>Periods:</strong> ${item.periods.map(escapeHtml).join(" · ")}</div>` : "";
    return `<article class="insight-card ${escapeHtml(item.severity)}"><div class="insight-topline"><span>${escapeHtml(item.category)}</span><span>Evidence confidence: ${escapeHtml(item.confidence)}</span></div><h3>${escapeHtml(item.title)}</h3><div class="insight-section"><strong>What the data shows</strong><p>${escapeHtml(item.evidence)}</p></div><div class="insight-section"><strong>What it could mean</strong><p>${escapeHtml(item.interpretation)}</p></div><div class="action-box"><strong>Recommended investigation</strong><p>${escapeHtml(item.action)}</p></div>${hasNumbers ? `<div class="savings-row"><div><span>Potential excess use</span><strong>${excess}</strong></div><div><span>Potential cost impact</span><strong>${savings}</strong></div></div>` : ""}<p class="savings-note">${escapeHtml(item.savings_note)}</p>${periods}<button class="ask-btn" data-ask="waste" data-question="${escapeHtml(`Explain this finding in plain language and tell me what to do about it: ${item.title}`)}">Ask the AI about this</button></article>`;
  }).join("");
}
const LOC_KEY = "energywise_location_v1";
function showWeatherMessage(message, isError = false) {
  $("weatherMessage").textContent = message;
  $("weatherMessage").style.color = isError ? "#a33d31" : "#176b68";
}
async function applyLocation(query) {
  const result = await api("/api/weather/location", { method: "POST", body: JSON.stringify({ query }) });
  localStorage.setItem(LOC_KEY, query);
  showWeatherMessage(result.message);
  return result;
}
async function refresh() {
  const savedLocation = localStorage.getItem(LOC_KEY);
  if (savedLocation) $("locationInput").value = savedLocation;
  if (savedLocation) { try { await applyLocation(savedLocation); } catch (error) { showWeatherMessage(error.message, true); } }
  try {
    const data = await api("/api/analysis");
    renderMetrics(data); renderCharts(data); renderPlainTrend(data); renderForecastPlain(data);
    renderStatistics(data); renderModels(data); renderAnomalies(data); renderForecast(data);
    renderExpectedChart(data); renderInsights(data);
    showMessage("Analysis refreshed for this browser workspace.");
    if (window.EnergyAI) window.EnergyAI.notifyData("waste", `${data.recordCount}|${data.summary.total_kwh}|${data.weather_location || ""}|${data.expected_use.model}`);
  } catch (error) {
    $("recordCount").textContent = "No valid dataset loaded yet.";
    showMessage(error.message, true);
    $("insightSummary").textContent = "Import at least 3 billing periods to generate findings.";
  }
  if (typeof refreshAppliances === "function") await refreshAppliances();
}
$("locationButton").addEventListener("click", async () => {
  const q = $("locationInput").value.trim();
  if (!q) return showWeatherMessage("Enter a city and state (for example Garner, NC) or a 5-digit ZIP.", true);
  $("locationButton").disabled = true; showWeatherMessage("Looking up weather…");
  try { await applyLocation(q); await refresh(); }
  catch (error) { showWeatherMessage(error.message, true); }
  finally { $("locationButton").disabled = false; }
});
$("locationInput").addEventListener("keydown", e => { if (e.key === "Enter") $("locationButton").click(); });
$("locationClear").addEventListener("click", async () => {
  try { await api("/api/weather", { method: "DELETE" }); localStorage.removeItem(LOC_KEY); $("locationInput").value = ""; showWeatherMessage("Weather location removed."); await refresh(); }
  catch (error) { showWeatherMessage(error.message, true); }
});

async function renderValidation() {
  const box = $("validationBody");
  try {
    const response = await fetch("validation_results.json");
    if (!response.ok) throw new Error("missing");
    const v = await response.json();
    const sc = v.scenarios[0], sc2 = v.scenarios[1];
    const table = scenario => `<div class="table-wrap"><table><thead><tr><th>Detector</th><th>Finds +20%</th><th>Finds +40%</th><th>Finds +60%</th><th>False alarms on normal bills</th><th>Precision</th><th>F1</th></tr></thead><tbody>${scenario.results.map(r => { const b = r.by_magnitude; return `<tr${/Weather-adjusted/.test(r.detector) ? ' class="highlight-row"' : ""}><td>${escapeHtml(r.detector)}</td><td>${b[20].recall_percent}%</td><td>${b[40].recall_percent}%</td><td>${b[60].recall_percent}%</td><td>${b[0].false_alarm_percent_of_normal_bills}%</td><td>${r.overall.precision_percent}%</td><td>${r.overall.f1_percent}%</td></tr>`; }).join("")}</tbody></table></div>`;
    box.innerHTML = `<p class="subtext"><strong>Question:</strong> if extra electricity use is secretly added to some bills, does the detector find it, and how often does it cry wolf? <strong>Method:</strong> ${v.households_per_scenario} simulated households, ${v.periods_per_household} bills each, daily weather driving baseload + cooling + heating. ${escapeHtml(v.injected)} Tested ${escapeHtml(v.generated)}, seed ${v.seed}.</p>
      <h3 class="small-heading">${escapeHtml(sc.scenario)}</h3>${table(sc)}
      <div class="chart-wrap"><canvas id="validationChart"></canvas></div>
      <h3 class="small-heading">${escapeHtml(sc2.scenario)}</h3>${table(sc2)}
      <p class="subtext"><strong>Reading this:</strong> “Finds +40%” is the share of bills with 40% extra use that the detector flagged. “False alarms” is the share of normal bills it wrongly flagged. The app uses the weather-adjusted model when it has weather and the time-of-year model otherwise.</p>
      <p class="subtext"><strong>Gemini alone:</strong> ${v.gemini_alone?.skipped ? "not included in this run. " : ""}Run <code>node validation/run_validation.js --gemini 20</code> locally with your key to add a row for Gemini reading the raw bills without ENERGYWISE's weather model.</p>
      <h3 class="small-heading">Limitations</h3><ul class="plain-list">${v.limitations.map(l => `<li>${escapeHtml(l)}</li>`).join("")}</ul>`;
    drawChart("validationChart", { type: "bar", data: { labels: ["+20% extra use", "+40% extra use", "+60% extra use"], datasets: sc.results.map(r => ({ label: r.detector, data: [r.by_magnitude[20].recall_percent, r.by_magnitude[40].recall_percent, r.by_magnitude[60].recall_percent], borderWidth: 1 })) }, options: { ...commonOptions("% of unusual bills found"), scales: { y: { beginAtZero: true, max: 100, title: { display: true, text: "% of bills with extra use that were found" } } } } });
  } catch { box.innerHTML = '<p class="subtext">Test results are not available. Run <code>node validation/run_validation.js</code> to generate them.</p>'; }
}
$("validationBox").addEventListener("toggle", () => { Object.values(chartInstances).forEach(c => c.resize()); });
$("technicalDetails").addEventListener("toggle", () => { Object.values(chartInstances).forEach(c => c.resize()); });
renderValidation();

function activateTab(tabId) {
  document.querySelectorAll(".tab-button").forEach(button => button.classList.toggle("active", button.dataset.tab === tabId));
  document.querySelectorAll(".tab-panel").forEach(panel => panel.classList.toggle("active", panel.id === tabId));
  Object.values(chartInstances).forEach(chart => chart.resize());
  if (window.EnergyAI) window.EnergyAI.onTab(tabId);
}
document.querySelectorAll(".tab-button").forEach(button => button.addEventListener("click", () => activateTab(button.dataset.tab)));
async function checkServer() {
  try { await api("/api/health"); $("connection").textContent = "Server connected"; }
  catch { $("connection").textContent = "Server unavailable"; }
}
$("importButton").addEventListener("click", async () => {
  const file = $("csvFile").files[0];
  if (!file) return showMessage("Choose your CSV file first.", true);
  try {
    const csv = await file.text();
    const result = await api("/api/import", { method: "POST", body: JSON.stringify({ csv }) });
    localStorage.setItem(CSV_KEY, csv);
    showMessage(result.message); await refresh();
  } catch (error) { showMessage(error.message, true); }
});
$("demoButton").addEventListener("click", async () => {
  try {
    const response = await fetch("demo_dataset.csv");
    if (!response.ok) throw new Error("Could not load the demonstration dataset.");
    const csv = await response.text();
    await api("/api/bills", { method: "DELETE" });
    const result = await api("/api/import", { method: "POST", body: JSON.stringify({ csv }) });
    localStorage.setItem(CSV_KEY, csv);
    await loadApplianceCsvFromUrl("demo_appliances.csv");
    showMessage("Loaded 12 months of synthetic demonstration bills and a synthetic appliance list. These are not real household data.");
    await refresh();
  } catch (error) { showMessage(error.message, true); }
});
$("sampleButton").addEventListener("click", async () => {
  try {
    const response = await fetch("sample_data/my_energy_data.csv");
    if (!response.ok) throw new Error("Could not load the project energy data.");
    const csv = await response.text();
    await api("/api/bills", { method: "DELETE" });
    await api("/api/import", { method: "POST", body: JSON.stringify({ csv }) });
    localStorage.setItem(CSV_KEY, csv);
    await loadApplianceCsvFromUrl("sample_data/my_appliance_data.csv");
    showMessage("Loaded the project's own billing history and appliance list.");
    await refresh();
  } catch (error) { showMessage(error.message, true); }
});
$("refreshButton").addEventListener("click", refresh);
$("clearButton").addEventListener("click", async () => {
  if (!confirm("Delete all billing and appliance records stored by ENERGYWISE on this computer?")) return;
  try { const result = await api("/api/bills", { method: "DELETE" }); localStorage.removeItem(CSV_KEY); await clearAppliances(); showMessage(result.message); location.reload(); }
  catch (error) { showMessage(error.message, true); }
});
async function initialize() {
  try {
    await checkServer();
    const savedCsv = localStorage.getItem(CSV_KEY);
    if (savedCsv) {
      await api("/api/restore", { method: "POST", body: JSON.stringify({ csv: savedCsv }) });
    }
    if (typeof restoreAppliances === "function") await restoreAppliances();
    await refresh();
  } catch (error) {
    showMessage(error.message, true);
  }
}
// Wait for appliances.js and ai.js (deferred) before starting.
window.addEventListener("load", initialize);
