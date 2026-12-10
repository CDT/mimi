'use strict';
const $ = id => document.getElementById(id);
const history = [], traffic = [];
let lastSuccess = 0;
const size = (n, digits = 1) => {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i ? digits : 0)} ${units[i]}`;
};
function line(values, width, height, max = 100, count = 31) {
  return values.map((v, i) => `${i ? 'L' : 'M'}${((count - values.length + i) * width / (count - 1)).toFixed(1)},${(height - Math.min(max, v) / max * (height - 2)).toFixed(1)}`).join(' ');
}
function renderPostgres(pg) {
  const online = pg?.status === 'online' && pg.sample_age_seconds <= 15;
  $('pg-status').textContent = online ? 'Online' : pg?.status === 'checking' ? 'Checking' : 'Unavailable';
  $('pg-status').dataset.state = online ? 'online' : 'unavailable';
  $('pg-version').textContent = online ? pg.version.split(' ')[0] : '';
  const values = {
    connections: online ? pg.connections + ' / ' + pg.max_connections : '--',
    active: online ? pg.active : '--',
    size: online ? size(pg.size) : '--',
    tps: online && pg.transactions_per_second !== null ? pg.transactions_per_second.toFixed(1) : '--',
    cache: online && pg.cache_hit !== null ? pg.cache_hit.toFixed(1) + '%' : '--',
    uptime: online ? Math.floor(pg.uptime / 86400) + 'd ' + Math.floor(pg.uptime % 86400 / 3600) + 'h ' + Math.floor(pg.uptime % 3600 / 60) + 'm' : '--'
  };
  for (const [key, value] of Object.entries(values)) $('pg-' + key).textContent = value;
  $('pg-detail').textContent = online ? pg.databases + (pg.databases === 1 ? ' database' : ' databases') + ' ? ' + pg.deadlocks + ' deadlocks since reset' : 'PostgreSQL metrics unavailable';
}
function render(data) {
  renderPostgres(data.postgres);
  document.body.classList.add('online'); document.body.classList.remove('offline');
  $('connection').textContent = 'All connected'; $('host').textContent = data.hostname;
  for (const key of ['cpu', 'ram', 'disk']) {
    $(key).textContent = data[key].percent.toFixed(1);
    $(`${key}-bar`).style.width = `${data[key].percent}%`;
  }
  $('cores').textContent = `${data.cpu.cores} CORES`;
  $('cpu-detail').textContent = `${data.cpu.load[0].toFixed(2)} load average`;
  for (const key of ['ram', 'disk']) $(`${key}-detail`).textContent = `${size(data[key].used)} / ${size(data[key].total)}`;
  $('rx').textContent = `${size(data.network.rx)}/s`;
  $('tx').textContent = `${size(data.network.tx)}/s`;
  const uptime = Math.floor(data.uptime / 60), days = Math.floor(uptime / 1440);
  $('uptime').textContent = `${days ? days + 'd ' : ''}${Math.floor(uptime % 1440 / 60)}h ${uptime % 60}m`;
  $('battery').textContent = data.battery.percent === null ? 'Unavailable' : `${data.battery.percent}% · ${data.battery.status}`;
  $('temperature').textContent = data.battery.temperature === null ? 'Unavailable' : `${data.battery.temperature.toFixed(1)} °C`;
  history.push({ cpu: data.cpu.percent, ram: data.ram.percent });
  traffic.push(data.network.rx + data.network.tx);
  if (history.length > 31) history.shift(); if (traffic.length > 31) traffic.shift();
  $('cpu-path').setAttribute('d', line(history.map(v => v.cpu), 600, 111));
  $('ram-path').setAttribute('d', line(history.map(v => v.ram), 600, 111));
  $('net-path').setAttribute('d', line(traffic, 300, 25, Math.max(1024, ...traffic)));
  $('updated').textContent = `Last checked ${new Date().toLocaleTimeString([], {hour:'2-digit', minute:'2-digit', second:'2-digit'})}`;
}
async function poll() {
  try {
    const response = await fetch('/api/metrics', {cache:'no-store', signal:AbortSignal.timeout(4500)});
    if (!response.ok) throw new Error('Metrics unavailable');
    const data = await response.json();
    if (!data.cpu || data.sample_age_seconds > 15) throw new Error('Stale metrics');
    lastSuccess = Date.now(); render(data);
  } catch (_) {
    document.body.classList.remove('online'); document.body.classList.add('offline');
    renderPostgres(null);
    $('connection').textContent = 'Reconnecting';
    if (lastSuccess) $('updated').textContent = `Last reading ${new Date(lastSuccess).toLocaleTimeString()}`;
  } finally { setTimeout(poll, 2000); }
}
function clock() {
  const now = new Date();
  $('clock').textContent = now.toLocaleTimeString([], {hour:'2-digit', minute:'2-digit', hour12:false});
  $('date').textContent = now.toLocaleDateString('en', {weekday:'short', month:'short', day:'numeric'}).toUpperCase();
}
clock(); setInterval(clock, 1000); poll();
