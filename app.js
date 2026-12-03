const { DeckGL, ColumnLayer, ScatterplotLayer } = deck;

let DATA = null;
let currentSlotIndex = 0;
let deckInstance = null;
let is3D = true; 
let filterMode = 'all'; 
let selectedStationId = null; 
let isDayMode = false; 

const MAP_STYLE_DAY = "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json";
const MAP_STYLE_NIGHT = "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json";

fetch("./netflow.json")
  .then(res => res.json())
  .then(data => {
    data.stations = data.stations.filter(s => s.lon !== 0 && s.lat !== 0);
    DATA = data;
    initMap();
  })
  .catch(err => { console.error("数据加载失败", err); });

function initMap() {
  const centerLon = DATA.stations.reduce((s, x) => s + x.lon, 0) / DATA.stations.length;
  const centerLat = DATA.stations.reduce((s, x) => s + x.lat, 0) / DATA.stations.length;

  deckInstance = new DeckGL({
    container: document.getElementById("map"),
    mapStyle: MAP_STYLE_NIGHT, 
    initialViewState: { longitude: centerLon, latitude: centerLat, zoom: 11.5, pitch: 55, bearing: -20 },
    controller: true,
    layers: [],
    onClick: (info) => {
      if (info.object && info.object.id) {
        selectedStationId = info.object.id;
        openDetail(info.object);
        renderSlot(currentSlotIndex); 
      } else {
        closeDetail();
      }
    },
    getTooltip: ({ object }) => {
      if (!object) return null;
      const color = object.net > 0 ? "#ef4444" : (object.net < 0 ? "#3b82f6" : "var(--text-main)");
      const sign = object.net > 0 ? "+" : "";
      return {
        html: `
          <div style="font-weight:800; font-size:20px; margin-bottom:8px; color:var(--text-main);">${object.name}</div>
          <div style="font-size:16px; color:var(--text-sub); line-height:1.6;">
            净流量: <span style="color:${color}; font-weight:900; font-size:22px;">${sign}${object.net}</span> 辆<br/>
            总流量: <span style="color:var(--text-main); font-weight:700; font-size:18px;">${object.total}</span> 辆
          </div>
        `
      };
    }
  });

  renderSlot(0);
  setupControls();
  setupTimelineDrag();
}

function setupTimelineDrag() {
  const wrapper = document.getElementById('timeline-wrapper');
  const thumb = document.getElementById('timeline-thumb');
  const progress = document.getElementById('timeline-progress');
  let isDragging = false;

  function handleDrag(e) {
    if (!isDragging) return;
    const rect = wrapper.getBoundingClientRect();
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    let x = clientX - rect.left;
    x = Math.max(0, Math.min(x, rect.width)); 
    
    const percent = x / rect.width;
    const newIndex = Math.round(percent * (DATA.slots.length - 1));
    
    if (newIndex !== currentSlotIndex) {
      if (playing) stopPlay(); 
      renderSlot(newIndex);
    }
  }

  wrapper.addEventListener('mousedown', (e) => { isDragging = true; handleDrag(e); });
  document.addEventListener('mousemove', handleDrag);
  document.addEventListener('mouseup', () => { isDragging = false; });

  wrapper.addEventListener('touchstart', (e) => { isDragging = true; handleDrag(e); }, {passive: true});
  document.addEventListener('touchmove', handleDrag, {passive: true});
  document.addEventListener('touchend', () => { isDragging = false; });
}

let playing = false, timer = null;
function setupControls() {
  const btn = document.getElementById("playBtn");
  
  window.startPlay = function() {
    playing = true;
    btn.textContent = "⏸ 暂停";
    btn.style.background = "linear-gradient(135deg, #ef4444, #dc2626)";
    timer = setInterval(() => {
      const next = (currentSlotIndex + 1) % DATA.slots.length;
      renderSlot(next);
    }, 800); 
  }

  window.stopPlay = function() {
    playing = false;
    btn.textContent = "▶ 播放";
    btn.style.background = "linear-gradient(135deg, #3b82f6, #8b5cf6)";
    clearInterval(timer);
  }

  btn.addEventListener("click", () => { playing ? stopPlay() : startPlay(); });

  document.getElementById("view-toggle").addEventListener("click", () => {
    is3D = !is3D;
    deckInstance.setProps({
      initialViewState: {
        ...deckInstance.props.initialViewState,
        pitch: is3D ? 55 : 0, bearing: is3D ? -20 : 0, transitionDuration: 1000 
      }
    });
  });
}

window.setFilter = function(mode) {
  filterMode = mode;
  ['all', 'in', 'out'].forEach(m => document.getElementById(`btn-${m}`).classList.toggle('active', mode === m));
  renderSlot(currentSlotIndex);
};

window.flyToStation = function(id) {
  const st = DATA.stations.find(s => s.id === id);
  if (!st) return;
  deckInstance.setProps({
    initialViewState: { longitude: st.lon, latitude: st.lat, zoom: 15, pitch: 60, bearing: -20, transitionDuration: 1500 }
  });
  const currentData = DATA.flows[DATA.slots[currentSlotIndex]].find(f => f.id === id);
  if (currentData) {
    selectedStationId = id;
    openDetail({ id: id, name: st.name, net: currentData.n, total: currentData.t });
    renderSlot(currentSlotIndex);
  }
};

function renderSlot(index) {
  currentSlotIndex = index;
  const slotStr = DATA.slots[index]; 
  const hour = parseInt(slotStr.split(":")[0], 10);
  const totalSlots = DATA.slots.length;

  const percent = (index / (totalSlots - 1)) * 100;
  document.getElementById('timeline-thumb').style.left = `${percent}%`;
  document.getElementById('timeline-progress').style.width = `${percent}%`;
  document.getElementById('timeLabel').textContent = slotStr;

  const isDay = (hour >= 6 && hour < 18);
  
  if (isDay !== isDayMode) {
    isDayMode = isDay;
    document.body.classList.toggle('day-mode', isDayMode);
    document.getElementById('thumb-icon').textContent = isDayMode ? "☀️" : "🌙";
    deckInstance.setProps({ mapStyle: isDayMode ? MAP_STYLE_DAY : MAP_STYLE_NIGHT });
  }

  const flowList = DATA.flows[slotStr];
  const stationMap = Object.fromEntries(DATA.stations.map(s => [s.id, s]));

  let points = flowList.map(f => {
      const st = stationMap[f.id];
      if (!st) return null;
      return { id: f.id, lon: st.lon, lat: st.lat, net: f.n, total: f.t, name: st.name || st.id };
    }).filter(Boolean);

  if (filterMode === 'in') points = points.filter(p => p.net > 0);
  if (filterMode === 'out') points = points.filter(p => p.net < 0);

  updateLeaderboard(points);

  const getElevation = d => {
    let baseH = Math.min(4000, Math.max(50, d.total * 80)); 
    return selectedStationId === d.id ? baseH * 1.8 : baseH; 
  };

  // ================= 核心修改：定义高亮专属颜色 =================
  // 夜间用纯白，白天用亮金/琥珀色
  const highlightColor = isDayMode ? [245, 158, 11, 255] : [255, 255, 255, 255]; 
  const highlightGlow = isDayMode ? [245, 158, 11, 255] : [255, 255, 255, 255];

  const getFillColor = d => {
    if (selectedStationId === d.id) return highlightColor; // 应用选中的颜色
    
    const intensity = Math.min(1, Math.abs(d.net) / 10);
    if (isDayMode) {
      if (d.net > 0) return [239, 68, 68, 220 + 35 * intensity];
      if (d.net < 0) return [59, 130, 246, 220 + 35 * intensity];
      return [156, 163, 175, 200];
    } else {
      if (d.net > 0) return [239, 68, 68, 120 + 135 * intensity];
      if (d.net < 0) return [59, 130, 246, 120 + 135 * intensity];
      return [107, 114, 128, 150];
    }
  };

  const columnLayer = new ColumnLayer({
    id: "column-layer", data: points, diskResolution: 12, radius: 25, extruded: true, pickable: true,
    getPosition: d => [d.lon, d.lat], getElevation: getElevation, getFillColor: getFillColor,
    material: { ambient: 0.7, diffuse: 0.6, shininess: 50, specularColor: [100, 100, 100] },
    transitions: { getElevation: 300, getFillColor: 300 }
  });

  const topCapLayer = new ScatterplotLayer({
    id: "top-cap-layer", data: points, pickable: false, 
    getPosition: d => [d.lon, d.lat, getElevation(d)],
    // 顶部小球在选中时也变成高亮色
    getFillColor: d => selectedStationId === d.id ? highlightGlow : (isDayMode ? [255,255,255,255] : [255,255,255,200]),
    getRadius: 25, radiusUnits: 'meters', transitions: { getPosition: 300, getFillColor: 300 }
  });

  let highlightLayers = [];
  if (selectedStationId) {
    const selectedPoint = points.find(p => p.id === selectedStationId);
    if (selectedPoint) {
      highlightLayers.push(new ScatterplotLayer({
        id: "highlight-ring", data: [selectedPoint],
        getPosition: d => [d.lon, d.lat],
        getFillColor: [255, 255, 255, 0], 
        // 底部光环也同步替换为高亮色
        getLineColor: highlightColor, 
        stroked: true, filled: false, lineWidthMinPixels: 3,
        getRadius: 120, radiusUnits: 'meters',
      }));
    }
  }

  deckInstance.setProps({ layers: [columnLayer, topCapLayer, ...highlightLayers] });
}

function updateLeaderboard(points) {
  const sorted = [...points].sort((a, b) => b.net - a.net);
  const topIn = sorted.filter(p => p.net > 0).slice(0, 3);
  const topOut = sorted.filter(p => p.net < 0).slice(-3).reverse();

  const buildHTML = (arr, isIn) => {
    if (!arr.length) return '<div style="color:var(--text-sub); font-size:13px;">暂无数据</div>';
    return arr.map(p => `
      <div class="lb-item" onclick="flyToStation('${p.id}')">
        <div class="lb-name" title="${p.name}">${p.name}</div>
        <div class="lb-val ${isIn ? 'in' : 'out'}">${isIn ? '+' : ''}${p.net}</div>
      </div>
    `).join('');
  };
  document.getElementById('top-in').innerHTML = buildHTML(topIn, true);
  document.getElementById('top-out').innerHTML = buildHTML(topOut, false);
}

function openDetail(station) {
  document.getElementById("detail-panel").classList.add("show");
  document.getElementById("d-name").textContent = station.name;
  document.getElementById("d-id").textContent = "Station ID: " + station.id;
  
  const dayData = [];
  DATA.slots.forEach((slot) => {
    const record = DATA.flows[slot].find(f => f.id === station.id);
    dayData.push(record ? record.n : 0);
  });

  const netEl = document.getElementById("d-net");
  netEl.textContent = (station.net > 0 ? "+" : "") + station.net;
  netEl.style.color = station.net > 0 ? "#ef4444" : (station.net < 0 ? "#3b82f6" : "var(--text-main)");
  document.getElementById("d-total").textContent = station.total;

  drawSparkline(dayData, currentSlotIndex);
}

function closeDetail() {
  selectedStationId = null;
  document.getElementById("detail-panel").classList.remove("show");
  renderSlot(currentSlotIndex); 
}

function drawSparkline(data, activeIndex) {
  const svg = document.getElementById("sparkline");
  const width = 260, height = 150;
  const max = Math.max(...data.map(Math.abs)) || 1;
  const stepX = width / (data.length - 1);
  let pointsStr = "", areaStr = `M 0,${height/2} `;

  data.forEach((val, i) => {
    const x = i * stepX;
    const y = (height / 2) - (val / max) * (height / 2 - 10);
    pointsStr += `${x},${y} `;
    areaStr += `L ${x},${y} `;
  });
  areaStr += `L ${width},${height/2} Z`;

  const activeX = activeIndex * stepX;
  const lineColor = isDayMode ? "#3b82f6" : "#60a5fa";
  const zeroLineColor = isDayMode ? "rgba(0,0,0,0.1)" : "rgba(255,255,255,0.1)";
  const cursorColor = isDayMode ? "#000" : "#fff";

  svg.innerHTML = `
    <line x1="0" y1="${height/2}" x2="${width}" y2="${height/2}" stroke="${zeroLineColor}" stroke-width="1" />
    <path d="${areaStr}" fill="url(#grad)" opacity="0.3" />
    <polyline points="${pointsStr}" fill="none" stroke="${lineColor}" stroke-width="2.5" stroke-linejoin="round" />
    <line x1="${activeX}" y1="0" x2="${activeX}" y2="${height}" stroke="${cursorColor}" stroke-width="1" stroke-dasharray="3,3" opacity="0.6" />
    <circle cx="${activeX}" cy="${(height / 2) - (data[activeIndex] / max) * (height / 2 - 10)}" r="5" fill="${lineColor}" stroke="#fff" stroke-width="2" />
    <defs>
      <linearGradient id="grad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#ef4444" />
        <stop offset="50%" stop-color="transparent" />
        <stop offset="100%" stop-color="#3b82f6" />
      </linearGradient>
    </defs>
  `;
}