/*
  Smart City Command Center dashboard client logic
  Responsibilities:
  - Poll the Flask API and re-render the dashboard
  - Draw Leaflet map markers and optimized routes
  - Render Chart.js trends and per-bin history
  - Show AI collection forecasts
*/

const REFRESH_INTERVAL_MS = 8000;

let map = null;
let markers = {};
let cityTrendChart = null;
let statusDonutChart = null;
let binDetailChart = null;
let routeLine = null;
let currentBinsCache = [];

document.addEventListener("DOMContentLoaded", () => {
  startClock();
  initMap();
  initCharts();
  refreshAll();
  setInterval(refreshAll, REFRESH_INTERVAL_MS);

  document.getElementById("recalcRouteBtn").addEventListener("click", loadRoute);
  document.getElementById("modalClose").addEventListener("click", closeModal);
  document.getElementById("modalBackdrop").addEventListener("click", (e) => {
    if (e.target.id === "modalBackdrop") closeModal();
  });
});

function startClock() {
  const clockEl = document.getElementById("clock");

  function tick() {
    const now = new Date();
    clockEl.innerHTML = `${now.toLocaleDateString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric"
    })}<br>${now.toLocaleTimeString("en-IN", { hour12: false })}`;
  }

  tick();
  setInterval(tick, 1000);
}

async function refreshAll() {
  await Promise.all([
    loadBins(),
    loadAlerts(),
    loadCityTrend(),
    loadRoute(),
    loadPredictions()
  ]);
}

async function loadBins() {
  try {
    const res = await fetch("/api/bins");
    const data = await res.json();
    if (!data.success) return;

    currentBinsCache = data.bins || [];
    renderSummary(currentBinsCache);
    renderBinCards(currentBinsCache);
    renderMapMarkers(currentBinsCache);
    renderStatusDonut(currentBinsCache);
  } catch (err) {
    console.error("Failed to load bins:", err);
  }
}

function renderSummary(bins) {
  const counts = { green: 0, yellow: 0, red: 0 };
  bins.forEach((bin) => {
    if (bin.status) counts[bin.status] = (counts[bin.status] || 0) + 1;
  });

  const critical = counts.red;
  const efficiency = bins.length
    ? Math.max(0, Math.min(100, Math.round(100 - (critical / bins.length) * 100)))
    : 0;

  document.getElementById("statTotal").textContent = bins.length;
  document.getElementById("statCritical").textContent = critical;
  document.getElementById("statEfficiency").textContent = `${efficiency}%`;
}

function statusLabel(status) {
  return { green: "Normal", yellow: "Filling", red: "Full" }[status] || "Unknown";
}

function renderBinCards(bins) {
  const grid = document.getElementById("binsGrid");
  grid.innerHTML = "";

  bins.forEach((bin) => {
    const fill = bin.fill_level ?? 0;
    const weight = bin.weight_kg ?? 0;
    const status = bin.status || "green";

    const card = document.createElement("div");
    card.className = "bin-card";
    card.tabIndex = 0;
    card.setAttribute("role", "button");
    card.setAttribute("aria-label", `View details for ${bin.name}`);

    card.innerHTML = `
      <div class="bin-card__top">
        <div>
          <div class="bin-card__id">${bin.bin_id}</div>
          <div class="bin-card__name">${bin.name}</div>
          <div class="bin-card__zone">${bin.zone} Zone</div>
        </div>
        <span class="status-pill ${status}">${statusLabel(status)}</span>
      </div>
      <div class="gauge-row">
        <div class="gauge-track">
          <div class="gauge-fill ${status}" style="width:${fill}%;"></div>
        </div>
        <div class="gauge-pct">${fill.toFixed(0)}%</div>
      </div>
      <div class="bin-card__metrics">
        <div>
          <div class="metric-label">Load</div>
          <div class="metric-value">${weight.toFixed(1)} kg</div>
        </div>
        <div style="text-align:right;">
          <div class="metric-label">Updated</div>
          <div class="metric-value">${formatTimeAgo(bin.timestamp)}</div>
        </div>
      </div>
    `;

    card.addEventListener("click", () => openBinDetail(bin.bin_id));
    card.addEventListener("keypress", (e) => {
      if (e.key === "Enter") openBinDetail(bin.bin_id);
    });

    grid.appendChild(card);
  });
}

function formatTimeAgo(timestamp) {
  if (!timestamp) return "-";
  const then = new Date(timestamp);
  const seconds = Math.floor((Date.now() - then.getTime()) / 1000);
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  return `${Math.floor(seconds / 3600)}h ago`;
}

async function loadAlerts() {
  try {
    const res = await fetch("/api/alerts");
    const data = await res.json();
    if (!data.success) return;
    renderAlerts(data.alerts || []);
  } catch (err) {
    console.error("Failed to load alerts:", err);
  }
}

function renderAlerts(alerts) {
  const rail = document.getElementById("alertsRail");
  const criticalCount = alerts.filter((a) => a.severity === "critical").length;
  document.getElementById("alertsHint").textContent = `${alerts.length} alerts, ${criticalCount} critical`;

  if (alerts.length === 0) {
    rail.innerHTML = `<div class="empty-state">No active alerts right now - all bins within safe limits.</div>`;
    return;
  }

  rail.innerHTML = "";
  alerts.forEach((a) => {
    const item = document.createElement("div");
    item.className = `alert-item ${a.severity === "critical" ? "" : "warning"}`;
    item.innerHTML = `
      <span class="alert-item__icon">${a.severity === "critical" ? "🚨" : "⚠️"}</span>
      <span class="alert-item__text"><strong>${a.bin_name}</strong> (${a.bin_id}) - ${a.message}</span>
      <span class="alert-item__time">${formatTimeAgo(a.timestamp)}</span>
      <button class="alert-item__resolve" data-bin="${a.bin_id}">Mark Collected</button>
    `;

    item.querySelector(".alert-item__resolve").addEventListener("click", async (e) => {
      const binId = e.target.dataset.bin;
      await fetch(`/api/alerts/resolve/${binId}`, { method: "POST" });
      refreshAll();
    });

    rail.appendChild(item);
  });
}

function initMap() {
  map = L.map("map", { zoomControl: true }).setView([16.6995, 74.2356], 13);

  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "&copy; OpenStreetMap contributors",
    maxZoom: 19
  }).addTo(map);
}

function statusColor(status) {
  return { green: "#22c55e", yellow: "#f59e0b", red: "#ef4444" }[status] || "#8fa89c";
}

function renderMapMarkers(bins) {
  bins.forEach((bin) => {
    const color = statusColor(bin.status);

    if (markers[bin.bin_id]) {
      const marker = markers[bin.bin_id];
      marker.setStyle({ fillColor: color, color: color });
      marker.setPopupContent(popupHtml(bin));
    } else {
      const marker = L.circleMarker([bin.lat, bin.lng], {
        radius: 10,
        fillColor: color,
        color: color,
        weight: 2,
        opacity: 1,
        fillOpacity: 0.55
      }).addTo(map);

      marker.bindPopup(popupHtml(bin));
      marker.on("click", () => openBinDetail(bin.bin_id));
      markers[bin.bin_id] = marker;
    }
  });
}

function popupHtml(bin) {
  const fill = (bin.fill_level ?? 0).toFixed(0);
  const weight = (bin.weight_kg ?? 0).toFixed(1);
  return `<strong>${bin.name}</strong><br>${bin.bin_id} - ${bin.zone} Zone<br>Fill: ${fill}% - ${weight} kg`;
}

async function loadRoute() {
  try {
    const res = await fetch("/api/route/optimize");
    const data = await res.json();
    if (!data.success) return;
    renderRoute(data);
  } catch (err) {
    console.error("Failed to load route:", err);
  }
}

function renderRoute(data) {
  document.getElementById("routeBinCount").textContent = data.bins_needing_collection;
  document.getElementById("routeDistance").textContent = data.total_distance_km;
  document.getElementById("routeTime").textContent = data.estimated_time_minutes;
  document.getElementById("statRoutes").textContent = data.bins_needing_collection;

  const list = document.getElementById("routeList");
  if (!data.route || data.route.length === 0) {
    list.innerHTML = `<div class="empty-state">No bins currently need collection (all below threshold).</div>`;
  } else {
    list.innerHTML = "";
    data.route.forEach((stop, idx) => {
      const row = document.createElement("div");
      row.className = "route-stop";
      row.innerHTML = `
        <span class="route-stop__num">${idx + 1}</span>
        <span class="route-stop__name">${stop.name} <span style="color:var(--text-faint)">(${stop.fill_level.toFixed(0)}%)</span></span>
        <span class="route-stop__dist">+${stop.distance_from_prev_km} km</span>
      `;
      list.appendChild(row);
    });
  }

  if (routeLine) {
    map.removeLayer(routeLine);
    routeLine = null;
  }

  if (data.route && data.route.length > 0 && data.depot) {
    const latlngs = [[data.depot.lat, data.depot.lng], ...data.route.map((s) => [s.lat, s.lng])];
    routeLine = L.polyline(latlngs, {
      color: "#00d4ff",
      weight: 3,
      dashArray: "6 6",
      opacity: 0.85
    }).addTo(map);

    if (!markers.__depot__) {
      markers.__depot__ = L.marker([data.depot.lat, data.depot.lng], {
        icon: L.divIcon({
          className: "",
          html: `<div style="background:#00d4ff;width:16px;height:16px;border-radius:4px;border:2px solid #06111a;"></div>`,
          iconSize: [16, 16]
        })
      }).addTo(map).bindPopup(`<strong>${data.depot.name}</strong><br>Truck depot`);
    }
  }
}

function chartDefaults() {
  return {
    color: "#a8b8d4",
    gridColor: "rgba(255,255,255,0.08)"
  };
}

function initCharts() {
  const d = chartDefaults();

  const trendCtx = document.getElementById("cityTrendChart").getContext("2d");
  cityTrendChart = new Chart(trendCtx, {
    type: "line",
    data: {
      labels: [],
      datasets: [{
        label: "Avg Fill Level (%)",
        data: [],
        borderColor: "#00d4ff",
        backgroundColor: "rgba(0, 212, 255, 0.12)",
        fill: true,
        tension: 0.35,
        pointRadius: 0,
        borderWidth: 2
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { ticks: { color: d.color, maxTicksLimit: 8, font: { family: "JetBrains Mono", size: 10 } }, grid: { color: d.gridColor } },
        y: { min: 0, max: 100, ticks: { color: d.color, font: { family: "JetBrains Mono", size: 10 } }, grid: { color: d.gridColor } }
      }
    }
  });

  const donutCtx = document.getElementById("statusDonutChart").getContext("2d");
  statusDonutChart = new Chart(donutCtx, {
    type: "doughnut",
    data: {
      labels: ["Normal", "Filling", "Full"],
      datasets: [{
        data: [0, 0, 0],
        backgroundColor: ["#22c55e", "#f59e0b", "#ef4444"],
        borderColor: "#0b1020",
        borderWidth: 3
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: "68%",
      plugins: {
        legend: { position: "bottom", labels: { color: d.color, font: { family: "Inter", size: 11 }, padding: 16 } }
      }
    }
  });
}

async function loadCityTrend() {
  try {
    const res = await fetch("/api/trends/city?hours=48");
    const data = await res.json();
    if (!data.success) return;

    cityTrendChart.data.labels = data.labels;
    cityTrendChart.data.datasets[0].data = data.averages;
    cityTrendChart.update("none");
  } catch (err) {
    console.error("Failed to load city trend:", err);
  }
}

function renderStatusDonut(bins) {
  const counts = { green: 0, yellow: 0, red: 0 };
  bins.forEach((b) => {
    if (b.status) counts[b.status] = (counts[b.status] || 0) + 1;
  });

  statusDonutChart.data.datasets[0].data = [counts.green, counts.yellow, counts.red];
  statusDonutChart.update("none");
}

async function loadPredictions() {
  try {
    const res = await fetch("/api/predict/all");
    const data = await res.json();
    if (!data.success) return;
    renderPredictions(data.predictions || []);
  } catch (err) {
    console.error("Failed to load predictions:", err);
  }
}

function renderPredictions(predictions) {
  const grid = document.getElementById("predictGrid");
  if (!predictions || predictions.length === 0) {
    grid.innerHTML = `<div class="empty-state">Gathering collection forecast data...</div>`;
    return;
  }

  const ranked = [...predictions].sort((a, b) => {
    const ah = a.hours_until_full == null ? 9999 : a.hours_until_full;
    const bh = b.hours_until_full == null ? 9999 : b.hours_until_full;
    return ah - bh;
  });

  grid.innerHTML = "";
  ranked.forEach((p) => {
    const binMeta = currentBinsCache.find((b) => b.bin_id === p.bin_id);
    const name = binMeta ? binMeta.name : p.bin_id;
    const forecastText = p.hours_until_full ? `Full in ~${p.hours_until_full}h` : "Normal trajectory";
    const urgent = p.hours_until_full != null && p.hours_until_full <= 2;

    const card = document.createElement("div");
    card.className = `forecast-card ${urgent ? "forecast-card--urgent" : ""}`;
    card.innerHTML = `
      <div class="forecast-card__head">
        <span>${p.bin_id}</span>
        <span class="trend-badge ${p.trend}">${p.trend}</span>
      </div>
      <div class="forecast-card__title">${name}</div>
      <div class="forecast-card__main">${forecastText}</div>
      <div class="forecast-card__row">
        <span>Now <strong>${p.current_level.toFixed(0)}%</strong></span>
        <span>6h <strong>${p.predicted_level.toFixed(0)}%</strong></span>
      </div>
    `;
    grid.appendChild(card);
  });
}

async function openBinDetail(binId) {
  const bin = currentBinsCache.find((b) => b.bin_id === binId);
  if (!bin) return;

  const modalContent = document.getElementById("modalContent");
  modalContent.innerHTML = `
    <div class="bin-card__id">${bin.bin_id}</div>
    <h2 style="font-family:var(--font-display); margin:4px 0 2px;">${bin.name}</h2>
    <div class="bin-card__zone" style="margin-bottom:18px;">${bin.zone} Zone - Lat ${bin.lat.toFixed(4)}, Lng ${bin.lng.toFixed(4)}</div>
    <div class="route-stats">
      <div class="route-stat"><div class="route-stat__value">${(bin.fill_level ?? 0).toFixed(0)}%</div><div class="route-stat__label">Fill Level</div></div>
      <div class="route-stat"><div class="route-stat__value">${(bin.weight_kg ?? 0).toFixed(1)}</div><div class="route-stat__label">Weight (kg)</div></div>
      <div class="route-stat"><div class="route-stat__value" id="modalPredictVal">-</div><div class="route-stat__label">Predicted (6h)</div></div>
    </div>
    <div class="chart-wrap" style="height:220px; margin-top:10px;">
      <canvas id="binDetailChart"></canvas>
    </div>
  `;

  document.getElementById("modalBackdrop").classList.add("open");

  const histRes = await fetch(`/api/bins/${binId}/history?limit=40`);
  const histData = await histRes.json();
  const labels = (histData.history || []).map((h) => {
    const d = new Date(h.timestamp);
    return d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false });
  });
  const levels = (histData.history || []).map((h) => h.fill_level);

  const ctx = document.getElementById("binDetailChart").getContext("2d");
  if (binDetailChart) binDetailChart.destroy();
  binDetailChart = new Chart(ctx, {
    type: "line",
    data: {
      labels,
      datasets: [{
        label: "Fill Level (%)",
        data: levels,
        borderColor: "#22c55e",
        backgroundColor: "rgba(34, 197, 94, 0.12)",
        fill: true,
        tension: 0.3,
        pointRadius: 0,
        borderWidth: 2
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { ticks: { color: "#a8b8d4", maxTicksLimit: 6, font: { family: "JetBrains Mono", size: 9 } }, grid: { display: false } },
        y: { min: 0, max: 100, ticks: { color: "#a8b8d4", font: { family: "JetBrains Mono", size: 9 } }, grid: { color: "rgba(255,255,255,0.08)" } }
      }
    }
  });

  const predRes = await fetch(`/api/bins/${binId}/predict?hours=6`);
  const predData = await predRes.json();
  document.getElementById("modalPredictVal").textContent = `${predData.predicted_level.toFixed(0)}%`;
}

function closeModal() {
  document.getElementById("modalBackdrop").classList.remove("open");
}
