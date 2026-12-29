/**
 * js/charts.js - Zero-Dependency Inline SVG Charting Engine
 * Part of Personal Finance Dashboard (PFD)
 *
 * Responsibilities:
 * - 100% Offline, Zero external npm/CDN libraries (no Chart.js, no D3, no ApexCharts)
 * - Pure declarative SVG generation with viewBox scaling
 * - Accessible SVG structure (role="img", <title>, <desc>, aria labels)
 * - Donut Chart: 5-slice Net Worth breakdown, interactive hover/focus, legend
 * - Area Chart: 30-year compound growth vs contributions, milestone markers, crosshair tracker
 * - Node.js testable via string generators (generateDonutSVG, generateAreaSVG)
 */

(function(global) {
  'use strict';

  global.PFD = global.PFD || {};

  const PALETTES = {
    netWorth: {
      realEstate: '#3b6ef5',     // M3 Sapphire Blue
      nonLiquid: '#7c5ce6',      // M3 Royal Indigo
      liquid: '#22a6d8',         // M3 Cerulean Blue
      ibkrMain: '#c84b9e',       // M3 Refined Magenta-Orchid
      deposits: '#22b58b',       // M3 Balanced Emerald
      ibkrSecondary: '#e59a3c',  // M3 Warm Amber
      ibkrCustom: '#14b8a6'      // M3 Teal
    },
    projections: {
      portfolio: '#4b7bf5',      // M3 Sapphire Blue
      contributions: '#8c6ef5',  // M3 Soft Indigo
      interest: '#d45cb0'        // M3 Magenta-Orchid
    }
  };

  function escapeXml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  function formatNumber(num) {
    if (num === null || num === undefined || isNaN(num)) return '0';
    return Math.round(num).toLocaleString('en-US').replace(/,/g, ' ');
  }

  function formatCompact(val, currency = 'EUR') {
    if (val === null || val === undefined || val === '') return `0 ${currency}`;
    const num = Number(val);
    if (!Number.isFinite(num)) return `0 ${currency}`;
    if (Math.abs(num) >= 1e12) {
      return `${(num / 1e12).toFixed(2)}T ${currency}`;
    }
    if (Math.abs(num) >= 1e9) {
      return `${(num / 1e9).toFixed(2)}B ${currency}`;
    }
    if (Math.abs(num) >= 1e6) {
      return `${(num / 1e6).toFixed(2)}M ${currency}`;
    }
    if (Math.abs(num) >= 1e3) {
      return `${(num / 1e3).toFixed(1)}k ${currency}`;
    }
    return `${Math.round(num)} ${currency}`;
  }

  function computeNiceYCeil(points) {
    let maxVal = 1000;
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      if (!p) continue;
      if (Number.isFinite(p.futureValue) && p.futureValue > maxVal) maxVal = p.futureValue;
      if (Number.isFinite(p.totalContributions) && p.totalContributions > maxVal) maxVal = p.totalContributions;
    }
    const exp = Math.floor(Math.log10(maxVal));
    const base = Math.pow(10, exp);
    const fraction = maxVal / base;
    const ticks = [1.2, 1.5, 2.0, 2.5, 3.0, 4.0, 5.0, 6.0, 8.0, 10.0];
    let niceFactor = 10.0;
    for (let i = 0; i < ticks.length; i++) {
      if (ticks[i] >= fraction) {
        niceFactor = ticks[i];
        break;
      }
    }
    return niceFactor * base;
  }

  const Charts = {
    PALETTES,
    formatCompact,

    /**
     * Generate pure SVG string for Net Worth Donut Chart (Node.js testable)
     * @param {Array<{ id: string, label: string, value: number, color?: string, percent?: number }>} slices
     * @param {Object} [options]
     * @returns {string} Pure SVG string
     */
    generateDonutSVG(slices, options = {}) {
      const width = options.width || 320;
      const height = options.height || 320;
      const cx = width / 2;
      const cy = height / 2;
      const R = options.outerRadius || 125;
      const r = options.innerRadius || 80;
      const currency = options.currency || 'EUR';
      const totalOverride = options.totalOverride;

      const validSlices = (slices || [])
        .filter(s => Number(s.value) > 0)
        .sort((a, b) => Number(b.value) - Number(a.value));
      const computedTotal = validSlices.reduce((acc, s) => acc + Number(s.value), 0);
      const total = totalOverride !== undefined ? totalOverride : computedTotal;

      const title = options.title || 'Net Worth Allocation Breakdown';
      const desc = options.desc || `Donut chart displaying net worth distribution totaling ${formatNumber(total)} ${currency}.`;

      let pathsMarkup = '';
      let defsMarkup = `
        <radialGradient id="pfd-donut-inner-halo" cx="50%" cy="40%" r="60%">
          <stop offset="0%" stop-color="#4b7bf5" stop-opacity="0.14" />
          <stop offset="60%" stop-color="#c84b9e" stop-opacity="0.07" />
          <stop offset="100%" stop-color="#101117" stop-opacity="0" />
        </radialGradient>
      `;
      let currentAngle = 0;

      // Subtle M3 tonal gradient stops for each slice
      const SLICE_HIGHLIGHTS = {
        realEstate: '#6ee7b7',
        nonLiquid: '#c4b5fd',
        liquid: '#67e8f9',
        ibkrMain: '#7cb3ff',
        deposits: '#fde047',
        ibkrSecondary: '#f9a8d4',
        ibkrCustom: '#5eead4'
      };

      const safeCurrency = escapeXml(currency);
      const resolvePaletteColor = (id, fallback) =>
        Object.prototype.hasOwnProperty.call(PALETTES.netWorth, id) ? PALETTES.netWorth[id] : fallback;

      const buildSliceGrad = (id, baseColor) => {
        const safeId = String(id || 'slice').replace(/[^a-zA-Z0-9_-]/g, '');
        const hi = Object.prototype.hasOwnProperty.call(SLICE_HIGHLIGHTS, id) ? SLICE_HIGHLIGHTS[id] : baseColor;
        const safeHi = escapeXml(hi);
        const safeBase = escapeXml(baseColor);
        defsMarkup += `
          <linearGradient id="pfd-slice-grad-${safeId}" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="${safeHi}" />
            <stop offset="55%" stop-color="${safeBase}" />
            <stop offset="100%" stop-color="${safeBase}" stop-opacity="0.92" />
          </linearGradient>
        `;
        return `url(#pfd-slice-grad-${safeId})`;
      };

      if (total <= 0 || validSlices.length === 0) {
        // Placeholder empty ring
        pathsMarkup = `
          <circle cx="${cx}" cy="${cy}" r="${(R + r) / 2}" fill="none" stroke="rgba(148, 179, 255, 0.22)" stroke-width="${R - r}" stroke-dasharray="6 5" opacity="0.7" />
          <text x="${cx}" y="${cy}" text-anchor="middle" dominant-baseline="middle" fill="#8e9ec2" font-size="12" font-weight="500" font-family="var(--font-stack)">No Asset Data</text>
        `;
      } else if (validSlices.length === 1 || Number(validSlices[0].value) >= computedTotal * 0.9999) {
        // Single 100% slice
        const s = validSlices[0];
        const val = Number(s.value);
        const color = s.color || resolvePaletteColor(s.id, '#0d9488');
        const fillRef = buildSliceGrad(s.id, color);
        const d = `M ${cx} ${cy - R} A ${R} ${R} 0 1 1 ${cx} ${cy + R} A ${R} ${R} 0 1 1 ${cx} ${cy - R} M ${cx} ${cy - r} A ${r} ${r} 0 1 0 ${cx} ${cy + r} A ${r} ${r} 0 1 0 ${cx} ${cy - r} Z`;
        pathsMarkup = `
          <path d="${d}" fill="${fillRef}" stroke="rgba(10, 15, 30, 0.85)" stroke-width="2.5" stroke-linejoin="round" class="donut-slice" data-slice-id="${escapeXml(s.id)}" data-label="${escapeXml(s.label)}" data-value="${val}" data-percent="100" tabindex="0" role="graphics-symbol" aria-label="${escapeXml(s.label)}: ${formatNumber(val)} ${safeCurrency} (100%)">
            <title>${escapeXml(s.label)}: ${formatNumber(val)} ${safeCurrency} (100%)</title>
          </path>
        `;
      } else {
        // Multiple slices
        validSlices.forEach(s => {
          const val = Number(s.value);
          const sliceFraction = val / computedTotal;
          const sliceAngle = sliceFraction * 2 * Math.PI;
          const startAngle = currentAngle;
          const endAngle = currentAngle + sliceAngle;
          currentAngle = endAngle;

          const pct = ((val / total) * 100).toFixed(1);
          const color = s.color || resolvePaletteColor(s.id, '#0d9488');
          const fillRef = buildSliceGrad(s.id, color);

          // Coordinates offset by -PI/2 (starting at 12 o'clock)
          const theta1 = startAngle - Math.PI / 2;
          const theta2 = endAngle - Math.PI / 2;

          const x1 = (cx + R * Math.cos(theta1)).toFixed(2);
          const y1 = (cy + R * Math.sin(theta1)).toFixed(2);
          const x2 = (cx + R * Math.cos(theta2)).toFixed(2);
          const y2 = (cy + R * Math.sin(theta2)).toFixed(2);
          const x3 = (cx + r * Math.cos(theta2)).toFixed(2);
          const y3 = (cy + r * Math.sin(theta2)).toFixed(2);
          const x4 = (cx + r * Math.cos(theta1)).toFixed(2);
          const y4 = (cy + r * Math.sin(theta1)).toFixed(2);

          const largeArcFlag = sliceAngle > Math.PI ? 1 : 0;
          const d = `M ${x1} ${y1} A ${R} ${R} 0 ${largeArcFlag} 1 ${x2} ${y2} L ${x3} ${y3} A ${r} ${r} 0 ${largeArcFlag} 0 ${x4} ${y4} Z`;

          pathsMarkup += `
            <path d="${d}" fill="${fillRef}" stroke="rgba(10, 15, 30, 0.85)" stroke-width="2.5" stroke-linejoin="round" class="donut-slice" data-slice-id="${escapeXml(s.id)}" data-label="${escapeXml(s.label)}" data-value="${val}" data-percent="${pct}" tabindex="0" role="graphics-symbol" aria-label="${escapeXml(s.label)}: ${formatNumber(val)} ${safeCurrency} (${pct}%)">
              <title>${escapeXml(s.label)}: ${formatNumber(val)} ${safeCurrency} (${pct}%)</title>
            </path>
          `;
        });
      }

      const centerValText = `${formatNumber(total)} ${currency}`;
      const centerLabelText = options.centerLabel || 'Total Net Worth';

      return `
<svg class="donut-svg" viewBox="0 0 ${width} ${height}" width="100%" height="100%" role="img" aria-labelledby="donut-title donut-desc" style="display: block; overflow: visible;">
  <title id="donut-title">${escapeXml(title)}</title>
  <desc id="donut-desc">${escapeXml(desc)}</desc>
  <defs>${defsMarkup}</defs>
  <circle cx="${cx}" cy="${cy}" r="${r - 4}" fill="url(#pfd-donut-inner-halo)" class="donut-inner-halo" pointer-events="none" />
  <g class="donut-slices-group" role="group">
    ${pathsMarkup}
  </g>
  <g class="donut-center-group" pointer-events="none">
    <text x="${cx}" y="${cy - 4}" class="donut-center-value tabular-nums" text-anchor="middle" font-size="17" font-weight="800" letter-spacing="-0.025em" fill="#f4f7ff" font-family="var(--font-stack)">${escapeXml(centerValText)}</text>
    <text x="${cx}" y="${cy + 16}" class="donut-center-label" text-anchor="middle" font-size="10.5" font-weight="600" letter-spacing="0.03em" fill="#a8b5d1" font-family="var(--font-stack)">${escapeXml(centerLabelText)}</text>
  </g>
</svg>
      `.trim();
    },

    /**
     * Render interactive Donut Chart into target container
     * @param {HTMLElement|string} container
     * @param {Array<Object>} slices
     * @param {Object} [options]
     * @returns {Object} Chart controller { update, destroy }
     */
    renderDonutChart(container, slices, options = {}) {
      const containerEl = typeof container === 'string' ? document.querySelector(container) : container;
      if (!containerEl) return null;

      const currency = options.currency || 'EUR';
      const validSlices = (slices || [])
        .filter(s => Number(s.value) > 0)
        .sort((a, b) => Number(b.value) - Number(a.value));
      const total = options.totalOverride !== undefined
        ? options.totalOverride
        : validSlices.reduce((acc, s) => acc + Number(s.value), 0);

      const svgMarkup = this.generateDonutSVG(validSlices, Object.assign({}, options, { currency, totalOverride: total }));

      // Generate HTML Legend
      const safeLegendCurrency = escapeXml(currency);
      let legendMarkup = '<div class="donut-legend-grid">';
      validSlices.forEach(s => {
        const val = Number(s.value);
        const pct = total > 0 ? ((val / total) * 100).toFixed(1) : '0.0';
        const paletteColor = Object.prototype.hasOwnProperty.call(PALETTES.netWorth, s.id) ? PALETTES.netWorth[s.id] : '#38bdf8';
        const color = escapeXml(s.color || paletteColor);
        legendMarkup += `
          <div class="donut-legend-item" data-slice-id="${escapeXml(s.id)}" tabindex="0">
            <span class="donut-legend-badge" style="background-color: ${color}; box-shadow: 0 0 8px ${color}66;"></span>
            <span class="donut-legend-name">${escapeXml(s.label)}</span>
            <span class="donut-legend-pct tabular-nums">${pct}%</span>
            <span class="donut-legend-val tabular-nums">${formatNumber(val)} ${safeLegendCurrency}</span>
          </div>
        `;
      });
      legendMarkup += '</div>';

      containerEl.innerHTML = `
        <div class="donut-chart-wrapper">
          <div class="donut-svg-container">${svgMarkup}</div>
          ${legendMarkup}
        </div>
      `;

      // Interactive hover & focus handlers (delegated on wrapper to avoid ~48 per-element listeners)
      const centerValEl = containerEl.querySelector('.donut-center-value');
      const centerLabelEl = containerEl.querySelector('.donut-center-label');
      const slicePaths = containerEl.querySelectorAll('.donut-slice');
      const legendItems = containerEl.querySelectorAll('.donut-legend-item');
      const wrapperEl = containerEl.querySelector('.donut-chart-wrapper');

      const defaultValText = `${formatNumber(total)} ${currency}`;
      const defaultLabelText = options.centerLabel || 'Total Net Worth';
      const originX = (options.width || 320) / 2;
      const originY = (options.height || 320) / 2;
      const originCss = `${originX}px ${originY}px`;
      let activeSliceId = null;

      function highlight(sliceId) {
        if (!sliceId || sliceId === activeSliceId) return;
        activeSliceId = sliceId;
        slicePaths.forEach(p => {
          if (p.dataset.sliceId === sliceId) {
            p.classList.add('active');
            p.style.opacity = '1';
            p.style.filter = 'brightness(1.18) drop-shadow(0 0 10px rgba(94, 160, 255, 0.42))';
            p.style.transform = 'scale(1.035)';
            p.style.transformOrigin = originCss;
            if (centerValEl && centerLabelEl) {
              const val = Number(p.dataset.value || 0);
              const pct = p.dataset.percent || '0';
              centerValEl.textContent = `${formatNumber(val)} ${currency}`;
              centerLabelEl.textContent = `${p.dataset.label} (${pct}%)`;
            }
          } else {
            p.classList.remove('active');
            p.style.opacity = '0.45';
            p.style.filter = 'none';
            p.style.transform = 'none';
          }
        });
        legendItems.forEach(item => {
          if (item.dataset.sliceId === sliceId) {
            item.classList.add('active');
          } else {
            item.classList.remove('active');
          }
        });
      }

      function resetHighlight() {
        if (activeSliceId === null) return;
        activeSliceId = null;
        slicePaths.forEach(p => {
          p.classList.remove('active');
          p.style.opacity = '1';
          p.style.filter = 'none';
          p.style.transform = 'none';
        });
        legendItems.forEach(item => item.classList.remove('active'));
        if (centerValEl && centerLabelEl) {
          centerValEl.textContent = defaultValText;
          centerLabelEl.textContent = defaultLabelText;
        }
      }

      if (wrapperEl) {
        const resolveTarget = (e) => e.target && e.target.closest ? e.target.closest('.donut-slice, .donut-legend-item') : null;
        wrapperEl.addEventListener('mouseover', (e) => {
          const el = resolveTarget(e);
          if (el && el.dataset.sliceId) highlight(el.dataset.sliceId);
        });
        wrapperEl.addEventListener('mouseout', (e) => {
          const el = resolveTarget(e);
          if (el) {
            const related = e.relatedTarget && e.relatedTarget.closest ? e.relatedTarget.closest('.donut-slice, .donut-legend-item') : null;
            if (!related) resetHighlight();
          }
        });
        wrapperEl.addEventListener('focusin', (e) => {
          const el = resolveTarget(e);
          if (el && el.dataset.sliceId) highlight(el.dataset.sliceId);
        });
        wrapperEl.addEventListener('focusout', (e) => {
          const el = resolveTarget(e);
          if (el) resetHighlight();
        });
      }

      return {
        update: (newSlices, newOptions) => this.renderDonutChart(container, newSlices, Object.assign({}, options, newOptions)),
        destroy: () => { containerEl.innerHTML = ''; }
      };
    },

    /**
     * Convenience wrapper: Render Net Worth Donut directly from PFD.Models.computeNetWorth output
     * @param {HTMLElement|string} container
     * @param {Object} netWorthData - Output from PFD.Models.computeNetWorth
     * @param {Object} [options]
     */
    renderNetWorthDonut(container, netWorthData, options = {}) {
      if (!netWorthData) return null;
      const currency = netWorthData.currency || options.currency || 'EUR';

      // 6 Slices: Real Estate, Non-Liquid, Liquid Cash, Main Brokerage, Deposits, Secondary Portfolio
      // Note: netWorthData.liquid includes brokerage accounts, so we use liquidNonIbkr for the slice!
      const slices = [
        {
          id: 'realEstate',
          label: 'Real Estate',
          value: netWorthData.realEstate || 0,
          color: PALETTES.netWorth.realEstate
        },
        {
          id: 'nonLiquid',
          label: 'Non-Liquid Assets',
          value: netWorthData.nonLiquid || 0,
          color: PALETTES.netWorth.nonLiquid
        },
        {
          id: 'liquid',
          label: 'Liquid Cash & Funds',
          value: netWorthData.liquidNonIbkr !== undefined ? netWorthData.liquidNonIbkr : (netWorthData.liquid - (netWorthData.ibkrMain || 0) - (netWorthData.ibkrSecondary || 0) - (netWorthData.ibkrCustom || 0)),
          color: PALETTES.netWorth.liquid
        },
        {
          id: 'ibkrMain',
          label: 'Main Brokerage Account',
          value: netWorthData.ibkrMain || 0,
          color: PALETTES.netWorth.ibkrMain
        },
        {
          id: 'deposits',
          label: 'Rental Deposits',
          value: netWorthData.deposits || 0,
          color: PALETTES.netWorth.deposits
        },
        {
          id: 'ibkrSecondary',
          label: 'Secondary Portfolio',
          value: netWorthData.ibkrSecondary || 0,
          color: PALETTES.netWorth.ibkrSecondary
        },
        {
          id: 'ibkrCustom',
          label: 'Custom Portfolios',
          value: netWorthData.ibkrCustom || 0,
          color: PALETTES.netWorth.ibkrCustom
        }
      ].sort((a, b) => Number(b.value) - Number(a.value));

      return this.renderDonutChart(container, slices, Object.assign({}, options, {
        currency,
        totalOverride: netWorthData.total
      }));
    },

    /**
     * Generate pure SVG string for Compound Growth Area Chart (Node.js testable)
     * @param {Array<{ year: number, futureValue: number, totalContributions: number, interestEarned?: number }>} trajectory
     * @param {Object} [options]
     * @returns {string} Pure SVG string
     */
    generateAreaSVG(trajectory, options = {}) {
      const width = options.width || 640;
      const height = options.height || 300;
      const margin = { top: 34, right: 32, bottom: 44, left: 76 };
      const plotW = width - margin.left - margin.right;
      const plotH = height - margin.top - margin.bottom;
      const currency = options.currency || 'EUR';
      const rawMaxYears = options.horizonYears !== undefined
        ? Number(options.horizonYears)
        : (trajectory && trajectory.length > 0 ? Number(trajectory[trajectory.length - 1].year) : 30);
      const maxYears = Number.isFinite(rawMaxYears) && rawMaxYears >= 0 ? rawMaxYears : 30;

      const points = trajectory || [];
      if (points.length === 0) {
        return `<svg viewBox="0 0 ${width} ${height}" width="100%" height="100%"><text x="${width/2}" y="${height/2}" text-anchor="middle" fill="#64748b">No projection data</text></svg>`;
      }

      // 1. Calculate Nice Max Upper Bound
      const yCeil = computeNiceYCeil(points);

      // Coordinate helper functions
      const getX = year => {
        const safeYr = Number.isFinite(Number(year)) ? Number(year) : 0;
        return maxYears > 0 ? margin.left + (safeYr / maxYears) * plotW : margin.left;
      };
      const getY = val => {
        const safeVal = Number.isFinite(Number(val)) ? Number(val) : 0;
        return margin.top + plotH - (Math.max(0, Math.min(safeVal, yCeil)) / yCeil) * plotH;
      };

      // 2. Y-Axis Grid Lines & Ticks (5 intervals)
      let yAxisMarkup = '';
      const numYIntervals = 4;
      for (let i = 0; i <= numYIntervals; i++) {
        const val = (yCeil / numYIntervals) * i;
        const y = getY(val);
        const label = formatCompact(val, currency);
        yAxisMarkup += `
          <line x1="${margin.left}" y1="${y}" x2="${margin.left + plotW}" y2="${y}" stroke="${i === 0 ? 'rgba(148, 179, 255, 0.30)' : 'rgba(148, 179, 255, 0.14)'}" stroke-width="1" stroke-dasharray="${i === 0 ? 'none' : '2 4'}" />
          <text x="${margin.left - 12}" y="${y + 4}" text-anchor="end" font-size="10.5" font-weight="500" font-family="var(--font-stack)" fill="#8e9ec2" class="tabular-nums">${escapeXml(label)}</text>
        `;
      }

      // 3. X-Axis Year Ticks (Years 0, 5, 10, 15, 20, 25, 30)
      let xAxisMarkup = '';
      const yearStep = maxYears <= 15 ? 5 : (maxYears <= 30 ? 5 : 10);
      for (let yr = 0; yr <= maxYears; yr += yearStep) {
        const x = getX(yr);
        xAxisMarkup += `
          <line x1="${x}" y1="${margin.top + plotH}" x2="${x}" y2="${margin.top + plotH + 5}" stroke="rgba(148, 179, 255, 0.28)" stroke-width="1" />
          <text x="${x}" y="${margin.top + plotH + 22}" text-anchor="middle" font-size="11" font-weight="600" font-family="var(--font-stack)" fill="#a8b5d1" class="tabular-nums">Yr ${yr}</text>
        `;
      }

      // 4. Construct Path Data for Total Future Value and Contributions
      let fvLine = '';
      let contribLine = '';
      points.forEach((p, idx) => {
        const x = getX(p.year).toFixed(2);
        const yFv = getY(p.futureValue).toFixed(2);
        const yContrib = getY(p.totalContributions).toFixed(2);

        if (idx === 0) {
          fvLine += `M ${x} ${yFv}`;
          contribLine += `M ${x} ${yContrib}`;
        } else {
          fvLine += ` L ${x} ${yFv}`;
          contribLine += ` L ${x} ${yContrib}`;
        }
      });

      const x0 = getX(points[0].year).toFixed(2);
      const xN = getX(points[points.length - 1].year).toFixed(2);
      const yBottom = (margin.top + plotH).toFixed(2);

      const fvArea = `${fvLine} L ${xN} ${yBottom} L ${x0} ${yBottom} Z`;
      const contribArea = `${contribLine} L ${xN} ${yBottom} L ${x0} ${yBottom} Z`;

      // 5. Milestone Marker Pills (Years 10, 20, 30)
      let milestonesMarkup = '';
      const milestoneYears = [10, 20, 30].filter(y => y <= maxYears);
      milestoneYears.forEach(yr => {
        const pt = points.find(p => p.year === yr);
        if (!pt) return;
        const xm = getX(yr);
        const ym = getY(pt.futureValue);
        const compactVal = formatCompact(pt.futureValue, currency);
        const badgeText = `Yr ${yr}: ${compactVal}`;
        const pillW = Math.max(84, Math.ceil(badgeText.length * 6.3 + 18));
        const pillHalf = (pillW / 2).toFixed(1);
        const badgeX = Math.min(xm, width - pillW / 2 - 4);

        milestonesMarkup += `
          <g class="milestone-marker-group" data-year="${yr}">
            <circle cx="${xm}" cy="${ym}" r="10" fill="rgba(52, 211, 153, 0.16)" class="milestone-halo" />
            <circle cx="${xm}" cy="${ym}" r="6" fill="#0d1326" stroke="#34d399" stroke-width="2.25" class="milestone-dot" />
            <circle cx="${xm}" cy="${ym}" r="2.75" fill="#6ee7b7" />
            <g class="milestone-badge" transform="translate(${badgeX}, ${ym - 19})">
              <rect x="-${pillHalf}" y="-11" width="${pillW}" height="20" rx="10" fill="rgba(14, 21, 42, 0.92)" stroke="rgba(52, 211, 153, 0.65)" stroke-width="1" />
              <text x="0" y="0" text-anchor="middle" dominant-baseline="middle" fill="#6ee7b7" font-size="10" font-weight="700" font-family="var(--font-stack)" class="tabular-nums">${escapeXml(badgeText)}</text>
            </g>
          </g>
        `;
      });

      return `
<svg class="area-svg" viewBox="0 0 ${width} ${height}" width="100%" height="100%" role="img" aria-label="30-Year Stocks & Funds Compound Growth Area Chart" style="display: block; overflow: visible;">
  <defs>
    <!-- M3 Soft Elevation Filter for Primary Curve -->
    <filter id="pfd-line-glow" x="-10%" y="-20%" width="120%" height="140%">
      <feGaussianBlur stdDeviation="3" result="blur" />
      <feMerge>
        <feMergeNode in="blur" />
        <feMergeNode in="SourceGraphic" />
      </feMerge>
    </filter>

    <!-- Total Portfolio Tonal Gradient -->
    <linearGradient id="pfd-grad-portfolio" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#34d399" stop-opacity="0.38" />
      <stop offset="48%" stop-color="#24c1e0" stop-opacity="0.14" />
      <stop offset="100%" stop-color="#0d9488" stop-opacity="0.0" />
    </linearGradient>

    <linearGradient id="pfd-stroke-portfolio" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#24c1e0" />
      <stop offset="55%" stop-color="#34d399" />
      <stop offset="100%" stop-color="#6ee7b7" />
    </linearGradient>

    <!-- Contributions Baseline Tonal Gradient -->
    <linearGradient id="pfd-grad-contrib" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#0d9488" stop-opacity="0.28" />
      <stop offset="65%" stop-color="#6366f1" stop-opacity="0.08" />
      <stop offset="100%" stop-color="#6366f1" stop-opacity="0.0" />
    </linearGradient>

    <linearGradient id="pfd-stroke-contrib" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#0d9488" />
      <stop offset="100%" stop-color="#6366f1" />
    </linearGradient>
  </defs>

  <!-- Grid & Axes -->
  <g class="area-grid-group">
    ${yAxisMarkup}
    ${xAxisMarkup}
  </g>

  <!-- Filled Areas -->
  <g class="area-paths-group">
    <path d="${fvArea}" fill="url(#pfd-grad-portfolio)" />
    <path d="${contribArea}" fill="url(#pfd-grad-contrib)" />
  </g>

  <!-- Stroke Lines -->
  <g class="area-lines-group">
    <path d="${contribLine}" fill="none" stroke="url(#pfd-stroke-contrib)" stroke-width="2" stroke-dasharray="5 3" stroke-linecap="round" />
    <path d="${fvLine}" fill="none" stroke="url(#pfd-stroke-portfolio)" stroke-width="2.75" stroke-linecap="round" stroke-linejoin="round" filter="url(#pfd-line-glow)" />
  </g>

  <!-- Milestone Markers -->
  <g class="area-milestones-group">
    ${milestonesMarkup}
  </g>

  <!-- Interactive Crosshair & Tracker Dots (Hidden by default, shown on mousemove) -->
  <g class="area-interactive-tracker" style="display: none;" pointer-events="none">
    <line class="tracker-crosshair" x1="0" y1="${margin.top}" x2="0" y2="${margin.top + plotH}" stroke="rgba(148, 179, 255, 0.55)" stroke-width="1.25" stroke-dasharray="3 3" />
    <circle class="tracker-dot-fv" r="5.5" fill="#34d399" stroke="#ffffff" stroke-width="2" />
    <circle class="tracker-dot-contrib" r="4.5" fill="#0d9488" stroke="#ffffff" stroke-width="2" />
  </g>

  <!-- Transparent capture overlay for hit testing -->
  <rect class="chart-event-overlay" x="${margin.left}" y="${margin.top}" width="${plotW}" height="${plotH}" fill="transparent" cursor="crosshair" />
</svg>
      `.trim();
    },

    /**
     * Render interactive Area Chart into target container
     * @param {HTMLElement|string} container
     * @param {Array<Object>} trajectory
     * @param {Object} [options]
     * @returns {Object} Chart controller
     */
    renderAreaChart(container, trajectory, options = {}) {
      const containerEl = typeof container === 'string' ? document.querySelector(container) : container;
      if (!containerEl) return null;

      const currency = options.currency || 'EUR';
      const points = trajectory || [];
      const svgMarkup = this.generateAreaSVG(points, Object.assign({}, options, { currency }));

      // Floating HTML Tooltip element
      let tooltipEl = containerEl.querySelector('.chart-floating-tooltip');
      if (!tooltipEl) {
        tooltipEl = document.createElement('div');
        tooltipEl.className = 'chart-floating-tooltip hidden';
      }

      containerEl.innerHTML = `
        <div class="area-chart-wrapper" style="position: relative; width: 100%;">
          <div class="area-chart-legend">
            <span class="legend-badge-item"><span class="badge-dot" style="background-color: #34d399; box-shadow: 0 0 8px rgba(52, 211, 153, 0.55);"></span>Total Portfolio Value (Compounded)</span>
            <span class="legend-badge-item"><span class="badge-dot" style="background-color: #0d9488;"></span>Total Contributions (Principal)</span>
            <span class="legend-badge-item"><span class="badge-dot" style="background-color: #a78bfa; box-shadow: 0 0 8px rgba(167, 139, 250, 0.55);"></span>Compound Interest Earned</span>
          </div>
          <div class="area-svg-container">${svgMarkup}</div>
        </div>
      `;
      containerEl.querySelector('.area-chart-wrapper').appendChild(tooltipEl);

      const svgEl = containerEl.querySelector('.area-svg');
      const overlay = containerEl.querySelector('.chart-event-overlay');
      const trackerGroup = containerEl.querySelector('.area-interactive-tracker');
      const crosshair = containerEl.querySelector('.tracker-crosshair');
      const dotFv = containerEl.querySelector('.tracker-dot-fv');
      const dotContrib = containerEl.querySelector('.tracker-dot-contrib');

      if (!overlay || points.length === 0) return null;

      const margin = { top: 34, right: 32, bottom: 44, left: 76 };
      const width = options.width || 640;
      const height = options.height || 300;
      const plotW = width - margin.left - margin.right;
      const plotH = height - margin.top - margin.bottom;
      const rawMaxYears = options.horizonYears !== undefined ? Number(options.horizonYears) : Number(points[points.length - 1].year);
      const maxYears = Number.isFinite(rawMaxYears) && rawMaxYears >= 0 ? rawMaxYears : 30;
      const wrapperEl = containerEl.querySelector('.area-chart-wrapper');
      let lastHoveredYear = null;

      const yCeil = computeNiceYCeil(points);
      const safeTooltipCurrency = escapeXml(currency);

      const getX = yr => {
        const safeYr = Number.isFinite(Number(yr)) ? Number(yr) : 0;
        return maxYears > 0 ? margin.left + (safeYr / maxYears) * plotW : margin.left;
      };
      const getY = val => {
        const safeVal = Number.isFinite(Number(val)) ? Number(val) : 0;
        return margin.top + plotH - (Math.max(0, Math.min(safeVal, yCeil)) / yCeil) * plotH;
      };

      let _pointerRafId = null;
      let _pendingClientX = 0;
      let _pendingClientY = 0;

      const handlePointer = (clientX, clientY) => {
        // Batch all DOM geometry reads BEFORE any DOM writes to prevent forced synchronous reflow
        const rect = svgEl.getBoundingClientRect();
        if (!rect.width) return;
        const wrapperRect = wrapperEl ? wrapperEl.getBoundingClientRect() : rect;

        const svgScaleX = width / rect.width;
        const mouseSvgX = (clientX - rect.left) * svgScaleX;

        const ratio = (mouseSvgX - margin.left) / plotW;
        const targetYear = Math.max(0, Math.min(maxYears, Math.round(ratio * maxYears)));
        const pt = (points[targetYear] && points[targetYear].year === targetYear)
          ? points[targetYear]
          : points.find(p => p.year === targetYear);
        if (!pt) return;

        // Only update SVG tracker & tooltip innerHTML when hovered year changes
        if (targetYear !== lastHoveredYear) {
          lastHoveredYear = targetYear;
          const x = getX(targetYear);
          const yFv = getY(pt.futureValue);
          const yContrib = getY(pt.totalContributions);

          trackerGroup.style.display = 'block';
          crosshair.setAttribute('x1', x);
          crosshair.setAttribute('x2', x);
          dotFv.setAttribute('cx', x);
          dotFv.setAttribute('cy', yFv);
          dotContrib.setAttribute('cx', x);
          dotContrib.setAttribute('cy', yContrib);

          const interest = pt.interestEarned !== undefined ? pt.interestEarned : (pt.futureValue - pt.totalContributions);
          tooltipEl.innerHTML = `
            <div class="tooltip-header">Year ${targetYear} (${targetYear * 12} mo)</div>
            <div class="tooltip-row"><span class="tooltip-label" style="color: #34d399;">● Portfolio:</span><span class="tooltip-val tabular-nums">${formatNumber(pt.futureValue)} ${safeTooltipCurrency}</span></div>
            <div class="tooltip-row"><span class="tooltip-label" style="color: #5ea0ff;">● Contributed:</span><span class="tooltip-val tabular-nums">${formatNumber(pt.totalContributions)} ${safeTooltipCurrency}</span></div>
            <div class="tooltip-row"><span class="tooltip-label" style="color: #a78bfa;">● Interest:</span><span class="tooltip-val tabular-nums">+${formatNumber(interest)} ${safeTooltipCurrency}</span></div>
          `;
          tooltipEl.classList.remove('hidden');
        }

        // Position tooltip relative to container wrapper
        const posX = clientX - wrapperRect.left;
        const posY = clientY - wrapperRect.top;

        // Clamp tooltip position so it stays on screen
        const tipW = 190;
        const left = posX + 15 + tipW > wrapperRect.width ? posX - tipW - 15 : posX + 15;
        const top = Math.max(10, posY - 40);

        tooltipEl.style.left = `${Math.max(10, left)}px`;
        tooltipEl.style.top = `${top}px`;
      };

      const schedulePointer = (clientX, clientY) => {
        _pendingClientX = clientX;
        _pendingClientY = clientY;
        if (_pointerRafId !== null) return;
        const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (fn => { fn(); return null; });
        _pointerRafId = raf(() => {
          _pointerRafId = null;
          handlePointer(_pendingClientX, _pendingClientY);
        });
      };

      overlay.addEventListener('mousemove', e => schedulePointer(e.clientX, e.clientY));
      overlay.addEventListener('touchmove', e => {
        if (e.touches.length > 0) {
          schedulePointer(e.touches[0].clientX, e.touches[0].clientY);
        }
      }, { passive: true });

      overlay.addEventListener('mouseleave', () => {
        if (_pointerRafId !== null && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(_pointerRafId);
          _pointerRafId = null;
        }
        lastHoveredYear = null;
        trackerGroup.style.display = 'none';
        tooltipEl.classList.add('hidden');
      });
      overlay.addEventListener('touchend', () => {
        lastHoveredYear = null;
        trackerGroup.style.display = 'none';
        tooltipEl.classList.add('hidden');
      });

      return {
        update: (newTrajectory, newOptions) => this.renderAreaChart(container, newTrajectory, Object.assign({}, options, newOptions)),
        destroy: () => { containerEl.innerHTML = ''; }
      };
    },

    /**
     * Generate pure SVG string comparing Current vs Target Portfolio Allocation (Node.js testable)
     * @param {Array<{ id: string, shortLabel: string, label: string, color: string, currentPct: number, targetPct: number, driftPct: number }>} buckets
     * @param {Object} [options]
     * @returns {string} Pure SVG string
     */
    generateRebalanceComparisonSVG(buckets, options = {}) {
      const list = Array.isArray(buckets) ? buckets : [];
      const width = options.width || 620;
      const rowHeight = 56;
      const topPad = 36;
      const bottomPad = 24;
      const height = Math.max(160, topPad + list.length * rowHeight + bottomPad);

      const labelW = 148;
      const rightColW = 132;
      const barAreaX = labelW + 12;
      const barAreaW = Math.max(140, width - barAreaX - rightColW - 16);

      // Compute scale max (at least 60%, rounded up to nearest 10%)
      let maxPct = 60;
      for (const b of list) {
        maxPct = Math.max(maxPct, Number(b.currentPct) || 0, Number(b.targetPct) || 0);
      }
      const scaleMax = Math.min(100, Math.ceil(maxPct / 10) * 10);

      const xForPct = (pct) => {
        const clamped = Math.max(0, Math.min(scaleMax, Number(pct) || 0));
        return barAreaX + (clamped / scaleMax) * barAreaW;
      };

      // Vertical gridlines
      const gridSteps = [0, 20, 40, 60, 80, 100].filter(v => v <= scaleMax);
      let gridMarkup = '';
      for (const step of gridSteps) {
        const gx = xForPct(step);
        gridMarkup += `
          <line x1="${gx.toFixed(1)}" y1="${topPad - 8}" x2="${gx.toFixed(1)}" y2="${height - bottomPad}"
                stroke="currentColor" stroke-opacity="0.1" stroke-dasharray="${step === 0 ? 'none' : '3 3'}" />
          <text x="${gx.toFixed(1)}" y="${topPad - 14}" text-anchor="middle" font-size="10" fill="currentColor" fill-opacity="0.55">${step}%</text>
        `;
      }

      let rowsMarkup = '';
      list.forEach((b, idx) => {
        const y = topPad + idx * rowHeight;
        const currPct = Number(b.currentPct) || 0;
        const targPct = Number(b.targetPct) || 0;
        const driftPct = Number(b.driftPct) || 0;
        const color = b.color || '#0d9488';
        const currW = Math.max(0, xForPct(currPct) - barAreaX);
        const targW = Math.max(0, xForPct(targPct) - barAreaX);
        const targX = xForPct(targPct);

        const driftSign = driftPct > 0 ? '+' : '';
        const driftColor = Math.abs(driftPct) <= 2 ? '#34d399' : (driftPct > 0 ? '#f87171' : '#60a5fa');
        const safeLabel = escapeXml(b.shortLabel || b.label || b.id);

        rowsMarkup += `
          <g class="rebalance-bar-row" data-bucket="${escapeXml(b.id)}">
            <!-- Bucket dot + label -->
            <circle cx="10" cy="${y + 22}" r="4.5" fill="${escapeXml(color)}" />
            <text x="22" y="${y + 26}" font-size="12" font-weight="600" fill="currentColor">${safeLabel}</text>

            <!-- Bar track -->
            <rect x="${barAreaX}" y="${y + 8}" width="${barAreaW}" height="14" rx="4" fill="currentColor" fill-opacity="0.06" />
            <!-- Current allocation bar -->
            <rect x="${barAreaX}" y="${y + 8}" width="${currW.toFixed(1)}" height="14" rx="4" fill="${escapeXml(color)}" fill-opacity="0.9" />

            <!-- Target allocation bar (subtle lower bar) -->
            <rect x="${barAreaX}" y="${y + 26}" width="${barAreaW}" height="8" rx="3" fill="currentColor" fill-opacity="0.04" />
            <rect x="${barAreaX}" y="${y + 26}" width="${targW.toFixed(1)}" height="8" rx="3" fill="${escapeXml(color)}" fill-opacity="0.32" stroke="${escapeXml(color)}" stroke-width="1" stroke-dasharray="3 2" />

            <!-- Target marker tick -->
            <line x1="${targX.toFixed(1)}" y1="${y + 5}" x2="${targX.toFixed(1)}" y2="${y + 37}" stroke="currentColor" stroke-opacity="0.7" stroke-width="1.5" stroke-dasharray="2 2" />

            <!-- Right stats: Current vs Target + Drift -->
            <text x="${width - 8}" y="${y + 19}" text-anchor="end" font-size="11.5" font-weight="700" fill="currentColor" class="tabular-nums">${currPct.toFixed(1)}% <tspan fill-opacity="0.55" font-weight="500">/ ${targPct.toFixed(0)}%</tspan></text>
            <text x="${width - 8}" y="${y + 34}" text-anchor="end" font-size="10.5" font-weight="700" fill="${driftColor}" class="tabular-nums">${driftSign}${driftPct.toFixed(1)}% drift</text>
          </g>
        `;
      });

      return `
        <svg class="pfd-rebalance-svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="Current vs Target Portfolio Allocation Comparison" xmlns="http://www.w3.org/2000/svg">
          <title>Current vs Target Portfolio Allocation</title>
          <desc>Horizontal bar chart comparing current portfolio allocation percentages against target allocation percentages and drift across ${list.length} asset classes.</desc>
          ${gridMarkup}
          ${rowsMarkup}
          <!-- Legend footer -->
          <g transform="translate(${barAreaX}, ${height - 10})">
            <rect x="0" y="-8" width="12" height="8" rx="2" fill="#0d9488" fill-opacity="0.9" />
            <text x="17" y="-1" font-size="10" fill="currentColor" fill-opacity="0.7">Current %</text>
            <rect x="82" y="-8" width="12" height="8" rx="2" fill="#0d9488" fill-opacity="0.3" stroke="#0d9488" stroke-width="1" stroke-dasharray="2 1" />
            <text x="99" y="-1" font-size="10" fill="currentColor" fill-opacity="0.7">Target %</text>
          </g>
        </svg>
      `.trim();
    },

    /**
     * Render Current vs Target Allocation Comparison SVG into a DOM container.
     */
    renderRebalanceComparisonChart(container, buckets, options = {}) {
      const containerEl = typeof container === 'string' ? document.querySelector(container) : container;
      if (!containerEl) return null;
      containerEl.innerHTML = this.generateRebalanceComparisonSVG(buckets, options);
      return {
        update: (newBuckets, newOptions) => this.renderRebalanceComparisonChart(containerEl, newBuckets, Object.assign({}, options, newOptions)),
        destroy: () => { containerEl.innerHTML = ''; }
      };
    }
  };

  // Export
  if (typeof window !== 'undefined') {
    window.PFD = window.PFD || {};
    window.PFD.Charts = Charts;
  }
  if (typeof globalThis !== 'undefined') {
    globalThis.PFD = globalThis.PFD || {};
    globalThis.PFD.Charts = Charts;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Charts;
  }
})(typeof window !== 'undefined' ? window : globalThis);
