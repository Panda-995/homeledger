'use strict';
/**
 * 服务端 SVG 图表引擎
 * 全部图表在服务端渲染成内联 SVG：无需前端图表库、无外网依赖、NAS 离线可用
 */
const { esc, relDate, safeColor } = require('./util');

/** 渲染前统一过颜色白名单：调用方漏校验也不会变成 SVG/HTML 属性注入 */
const col = (v, fallback) => safeColor(v, fallback || '#8c8c8c');

const C = {
  grid: 'var(--border)',
  axis: 'var(--muted)',
  text: 'var(--text-2)',
  textStrong: 'var(--text)',
  income: 'var(--income)',
  expense: 'var(--expense)',
  primary: '#4f7cff',
};

function nf(n, d = 2) {
  return Number(n || 0).toLocaleString('zh-CN', { minimumFractionDigits: d, maximumFractionDigits: d });
}

/** 取一个好看的 Y 轴上界 */
function niceMax(v) {
  if (v <= 0) return 100;
  const exp = Math.floor(Math.log10(v));
  const base = Math.pow(10, exp);
  const m = v / base;
  const step = m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10;
  return step * base;
}

// 横向用百分比定位，文字按实际像素绘制，避免手机上整张 SVG 等比缩小。
function plot({ labels, series, height, min, max, legend = true, bars = false }) {
  const top = legend ? 40 : 12;
  const bottom = height - 28;
  const yAt = (v) => bottom - (v - min) * (bottom - top) / (max - min);
  const n = labels.length;
  const xAt = (i) => bars ? 100 * (i + 0.5) / n : n === 1 ? 50 : 100 * i / (n - 1);
  const ticks = Array.from({ length: 5 }, (_, i) => {
    const v = max - (max - min) * i / 4;
    return { y: yAt(v), label: v.toLocaleString('zh-CN', { maximumFractionDigits: 4 }) };
  });
  const left = Math.max(...ticks.map(t => t.label.length)) * 7 + 11;
  let s = `<div class="plot" style="padding-left:${left}px;padding-right:${bars ? 3 : 20}px">
    <svg width="100%" height="${height}" role="img" aria-label="${esc(series.map(se => se.name).join('、'))}">`;
  if (legend) {
    let x = 0;
    series.forEach(se => {
      s += `<rect x="${x}" y="6" width="10" height="10" rx="3" fill="${col(se.color)}"/>
        <text x="${x + 16}" y="16" fill="${C.text}">${esc(se.name)}</text>`;
      x += 16 + se.name.length * 12 + 22;
    });
  }
  ticks.forEach(({ y, label }) => {
    s += `<line y1="${y}" x2="100%" y2="${y}" stroke="${C.grid}" stroke-dasharray="${y === bottom ? 'none' : '4 4'}"/>
      <text x="-8" y="${y + 4}" text-anchor="end">${label}</text>`;
  });
  // 窄屏减少横轴标注，保留首尾、所有数据点与悬停金额。
  const marks = (count) => new Set(Array.from({ length: count }, (_, i) => Math.round(i * (n - 1) / (count - 1))));
  const wide = marks(12), narrow = marks(bars && n <= 7 ? 7 : 5);
  labels.forEach((lab, i) => {
    if (!wide.has(i) && !narrow.has(i)) return;
    const mode = !wide.has(i) ? 'narrow' : !narrow.has(i) ? 'wide' : '';
    s += `<text class="${mode}" x="${xAt(i)}%" y="${height - 5}" text-anchor="middle">${esc(lab)}</text>`;
  });
  return { s, xAt, yAt, bottom };
}

/** 分组柱状图，数据单位为元 */
function barChart({ labels = [], series = [], height = 240, showLegend = true, valueUnit = '' } = {}) {
  const max = niceMax(Math.max(...series.flatMap(se => se.data.map(v => Math.abs(Number(v) || 0))), 0));
  const frame = plot({ labels, series, height, min: 0, max, legend: showLegend, bars: true });
  const group = (series.length > 1 ? 48 : 30) / Math.max(labels.length, 1);
  const width = group / Math.max(series.length, 1);
  let s = frame.s;
  labels.forEach((lab, i) => {
    series.forEach((se, j) => {
      const v = Math.abs(Number(se.data[i]) || 0);
      const h = frame.bottom - frame.yAt(v);
      const x = frame.xAt(i) - group / 2 + (j + 0.07) * width;
      const tip = `${esc(se.name)} ${esc(lab)}：${nf(v)}${esc(valueUnit)}`;
      s += `<rect x="${x}%" y="${frame.bottom - Math.max(h, 1.5)}" width="${width * 0.86}%" height="${Math.max(h, 1.5)}"
        rx="3" fill="${col(se.color)}" opacity="${v ? 1 : 0.22}" data-tip="${tip}"><title>${tip}</title></rect>`;
    });
  });
  return s + '</svg></div>';
}

/** 折线图只缩放曲线和填充区域，刻度和悬停点保持原尺寸 */
function lineChart({ labels = [], series = [], height = 220, fill = true, valueUnit = '' } = {}) {
  const allVals = series.flatMap(se => se.data.map(v => Number(v) || 0));
  const max = niceMax(Math.max(...allVals, 0));
  const rawMin = Math.min(...allVals, 0);
  const min = rawMin < 0 ? -niceMax(-rawMin) : 0;
  const frame = plot({ labels, series, height, min, max });
  let s = frame.s;
  series.forEach(se => {
    const pts = se.data.map((v, i) => [frame.xAt(i), frame.yAt(Number(v) || 0)]);
    if (!pts.length) return;
    const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(4)},${y.toFixed(2)}`).join(' ');
    s += `<svg viewBox="0 0 100 ${height}" width="100%" height="${height}" preserveAspectRatio="none">`;
    if (fill) {
      s += `<path d="${d} L${pts[pts.length - 1][0]},${frame.bottom} L${pts[0][0]},${frame.bottom} Z" fill="${col(se.color)}" opacity=".09"/>`;
    }
    s += `<path d="${d}" fill="none" stroke="${col(se.color)}" vector-effect="non-scaling-stroke" stroke-width="2" stroke-linejoin="round"/></svg>`;
    pts.forEach(([x, y], i) => {
      const tip = `${esc(se.name)} ${esc(labels[i])}：${nf(se.data[i])}${esc(valueUnit)}`;
      s += `<circle cx="${x}%" cy="${y}" r="9" fill="transparent" data-tip="${tip}"><title>${tip}</title></circle>
        <circle cx="${x}%" cy="${y}" r="2.8" fill="var(--card)" stroke="${col(se.color)}" stroke-width="2" pointer-events="none"/>`;
    });
  });
  return s + '</svg></div>';
}

/* ------------------------------ 环形图（分类占比） ---------------------------- */

function donutChart(items = [], { size = 200, thickness = 26, centerTitle = '', centerValue = '', valueUnit = '' } = {}) {
  const total = items.reduce((a, b) => a + Math.abs(Number(b.value) || 0), 0);
  const r = size / 2 - thickness / 2 - 2;
  const cx = size / 2, cy = size / 2;
  const circ = 2 * Math.PI * r;
  let offset = 0;
  let s = `<svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" style="display:block">`;
  if (total <= 0) {
    s += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${C.grid}" stroke-width="${thickness}"/>`;
  } else {
    items.forEach((it) => {
      const v = Math.abs(Number(it.value) || 0);
      if (v <= 0) return;
      const len = (v / total) * circ;
      const gap = len === circ ? 0 : Math.min(2, len / 2);
      s += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${col(it.color)}"
        stroke-width="${thickness}" stroke-dasharray="${(len - gap).toFixed(3)} ${(circ - len + gap).toFixed(3)}"
        stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 ${cx} ${cy})" stroke-linecap="butt">
        <title>${esc(it.name)}：${nf(v)}${esc(valueUnit)}（${((v / total) * 100).toFixed(1)}%）</title></circle>`;
      offset += len;
    });
  }
  if (centerValue) {
    s += `<text x="${cx}" y="${cy - 2}" font-size="16" font-weight="700" fill="${C.textStrong}" text-anchor="middle">${esc(centerValue)}</text>`;
  }
  if (centerTitle) {
    s += `<text x="${cx}" y="${cy + 16}" font-size="11" fill="${C.axis}" text-anchor="middle">${esc(centerTitle)}</text>`;
  }
  s += `</svg>`;
  return s;
}

/** 环形图配套图例列表（HTML） */
function donutLegend(items = [], total = null, valueUnit = '') {
  const sum = total === null ? items.reduce((a, b) => a + Math.abs(Number(b.value) || 0), 0) : total;
  return items
    .map((it) => {
      const v = Math.abs(Number(it.value) || 0);
      const p = sum ? ((v / sum) * 100).toFixed(1) : '0.0';
      return `<div class="legend-row">
        <span class="legend-dot" style="background:${col(it.color)}"></span>
        <span class="legend-name" title="${esc(it.name)}">${esc(it.name)}</span>
        <span class="legend-bar"><i style="width:${p}%;background:${col(it.color)}"></i></span>
        <span class="legend-pct">${p}%</span>
        <span class="legend-val">${nf(v)}${esc(valueUnit)}</span>
      </div>`;
    })
    .join('');
}

/* ----------------------------- 水平条形排行（TOP N） ---------------------------- */

function rankBars(items = [], { valueUnit = '', max: maxOverride = null } = {}) {
  const max = maxOverride !== null ? maxOverride : Math.max(...items.map((i) => Math.abs(Number(i.value) || 0)), 1);
  return items
    .map(
      (it, idx) => `<div class="rank-row">
      <span class="rank-idx">${idx + 1}</span>
      <span class="rank-name" title="${esc(it.name)}">${esc(it.name)}</span>
      <span class="rank-track"><i style="width:${Math.max((Math.abs(it.value) / max) * 100, 1.5).toFixed(1)}%;background:${col(it.color, C.primary)}"></i></span>
      <span class="rank-val">${nf(it.value)}${esc(valueUnit)}</span>
    </div>`
    )
    .join('');
}

/* ------------------------------ 日历热力图（记账日历） ---------------------------- */

/**
 * @param {object} o
 * @param {string} o.month  YYYY-MM
 * @param {Array<{date:string,income:number,expense:number,count:number}>} o.days
 */
function calendarHeatmap({ month, days = [], today = '' } = {}) {
  const { firstWeekday, daysInMonth, fmtAmount } = require('./util');
  const total = daysInMonth(month);
  const startWd = firstWeekday(month);
  const maxExpense = Math.max(...days.map((d) => d.expense || 0), 1);
  const map = new Map(days.map((d) => [d.date, d]));
  const cell = 74, gapY = 6;
  const cols = 7, rows = Math.ceil((startWd + total) / 7);
  const W = cols * cell + (cols - 1) * 0;
  const H = rows * (cell * 0.86 + gapY) + 26;

  let s = `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" preserveAspectRatio="xMidYMid meet" role="img" style="display:block">`;
  ['日', '一', '二', '三', '四', '五', '六'].forEach((wd, i) => {
    s += `<text x="${i * cell + cell / 2}" y="12" font-size="12" fill="${C.axis}" text-anchor="middle">${wd}</text>`;
  });
  for (let i = 0; i < startWd + total; i++) {
    const col = i % 7, row = Math.floor(i / 7);
    const dayNum = i - startWd + 1;
    const x = col * cell + 3;
    const y0 = 22 + row * (cell * 0.86 + gapY);
    const w = cell - 6, h = cell * 0.86;
    if (dayNum < 1 || dayNum > total) continue;
    const dateStr = `${month}-${String(dayNum).padStart(2, '0')}`;
    const d = map.get(dateStr) || { expense: 0, income: 0, count: 0 };
    const intensity = Math.min((d.expense || 0) / maxExpense, 1);
    const bg = d.expense > 0 ? `rgba(245,34,45,${(0.06 + intensity * 0.16).toFixed(3)})` : '';
    const isToday = dateStr === today;
    s += `<rect x="${x}" y="${y0}" width="${w}" height="${h}" rx="8" fill="${bg}" ${bg ? '' : 'class="hm-empty"'} stroke="${isToday ? C.primary : 'var(--border)'}" stroke-width="${isToday ? 1.6 : 1}"/>`;
    s += `<text x="${x + 9}" y="${y0 + 17}" font-size="12" font-weight="600" fill="${isToday ? C.primary : 'var(--text-2)'}">${dayNum}</text>`;
    if (d.count > 0) {
      s += `<text x="${x + 9}" y="${(y0 + h - 18).toFixed(1)}" font-size="10.5" fill="${C.expense}" font-weight="600">-${fmtAmount(d.expense, d.expense >= 100000 ? 0 : 2)}</text>`;
      if (d.income > 0) s += `<text x="${x + 9}" y="${(y0 + h - 6).toFixed(1)}" font-size="10.5" fill="${C.income}" font-weight="600">+${fmtAmount(d.income, 2)}</text>`;
    }
    s += `<title>${relDate(dateStr)} 支出 ${fmtAmount(d.expense)} 收入 ${fmtAmount(d.income)} 共 ${d.count} 笔</title>`;
  }
  s += `</svg>`;
  return s;
}

/* --------------------------------- 进度条 --------------------------------- */

function progressBar(used, total, { color = C.primary, height = 8, warn = false } = {}) {
  const p = total > 0 ? Math.min((used / total) * 100, 100) : 0;
  const over = used > total;
  const c = over || warn ? '#f5222d' : p > 80 ? '#fa8c16' : color;
  return `<div class="progress" style="height:${height}px"><i style="width:${p.toFixed(1)}%;background:${c}"></i></div>`;
}

module.exports = { barChart, lineChart, donutChart, donutLegend, rankBars, calendarHeatmap, progressBar };
