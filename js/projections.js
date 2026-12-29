/**
 * js/projections.js - Compound Growth Engine & Portfolio Scenarios
 * Part of Personal Finance Dashboard (PFD)
 *
 * Responsibilities:
 * - 10/20/30-Year compound interest growth projection with monthly compounding
 * - Closed-form annuity math: FV = P0 * (1 + i)^n + PMT * ((1 + i)^n - 1) / i
 * - Edge case handling for zero return rate: FV = P0 + PMT * n
 * - 3 Scenarios: Total Combined, Main Account, Secondary Portfolio
 * - Trajectory series generator (0..30 years) for SVG Area Chart
 * - Dynamic currency scaling across supported currencies
 */

(function(global) {
  'use strict';

  global.PFD = global.PFD || {};

  function resolveState(candidate) {
    if (candidate && typeof candidate === 'object' && candidate.assets) {
      return candidate;
    }
    if (global.PFD && global.PFD.state && global.PFD.state.assets) {
      return global.PFD.state;
    }
    if (global.PFD && global.PFD.Storage && typeof global.PFD.Storage.loadState === 'function') {
      return global.PFD.Storage.loadState();
    }
    return null;
  }

  const Projections = {
    /**
     * Compute compound growth for a specific time horizon.
     *
     * @param {number|Object} initialBalances - P0 number or { total, main, secondary }
     * @param {number|Object} monthlyContributions - PMT number or { total, main, secondary }
     * @param {number} annualReturnRate - Decimal annual return rate (e.g. 0.07 for 7%)
     * @param {number} years - Time horizon in years
     * @returns {{ years: number, months: number, futureValue: number, totalContributions: number, interestEarned: number, annualReturnRate: number }}
     */
    computeGrowth(initialBalances, monthlyContributions, annualReturnRate, years) {
      const rawP0 = typeof initialBalances === 'number' ? initialBalances : Number(initialBalances?.total);
      const P0 = Number.isFinite(rawP0) ? rawP0 : 0;
      const rawPMT = typeof monthlyContributions === 'number' ? monthlyContributions : Number(monthlyContributions?.total);
      const PMT = Number.isFinite(rawPMT) ? rawPMT : 0;
      const rawR = Number(annualReturnRate);
      const r = Number.isFinite(rawR) ? rawR : 0;
      const rawT = Number(years);
      const t = Number.isFinite(rawT) ? Math.max(0, rawT) : 0;
      const n = Math.round(t * 12);

      let fv = 0;
      if (r === 0 || n === 0) {
        fv = P0 + PMT * n;
      } else {
        const i = r / 12.0;
        if (1 + i <= 0) {
          fv = 0;
        } else {
          const compoundFactor = Math.pow(1 + i, n);
          fv = P0 * compoundFactor + PMT * ((compoundFactor - 1) / i);
        }
      }

      const totalContributions = P0 + PMT * n;
      const interestEarned = fv - totalContributions;

      return {
        years: t,
        year: t,
        months: n,
        futureValue: fv,
        totalContributions,
        interestEarned,
        annualReturnRate: r
      };
    },

    /**
     * Generate year-by-year trajectory series (years 0 to maxYears) for SVG chart rendering.
     *
     * @param {number} P0 - Initial balance in active currency
     * @param {number} PMT - Monthly contribution in active currency
     * @param {number} annualReturnRate - Annual return rate (e.g. 0.07)
     * @param {number} [maxYears=30] - Maximum years (default 30)
     * @returns {Array<{ year: number, months: number, futureValue: number, totalContributions: number, interestEarned: number }>}
     */
    computeTrajectory(P0, PMT, annualReturnRate, maxYears = 30) {
      const points = [];
      for (let y = 0; y <= maxYears; y++) {
        const pt = this.computeGrowth(P0, PMT, annualReturnRate, y);
        points.push({
          year: y,
          months: pt.months,
          futureValue: pt.futureValue,
          totalContributions: pt.totalContributions,
          interestEarned: pt.interestEarned
        });
      }
      return points;
    },

    /**
     * Get scenario parameters (P0 and default PMT) from live state in active currency.
     *
     * @param {Object} [state] - Application state
     * @param {string} [scenario='total'] - 'total' | 'main' | 'secondary'
     * @param {string} [activeCurrency='CZK'] - 'CZK' | 'EUR' | 'USD'
     * @param {Object} [rates] - Exchange rates
     * @returns {{ P0: number, defaultPMT: number, name: string, description: string, currency: string }}
     */
    _computeScenarioBases(st, activeCurrency = 'CZK', rates = null) {
      const curr = (activeCurrency || st?.settings?.currency || 'CZK').toUpperCase();
      const Models = global.PFD.Models;
      const effectiveRates = Models ? Models.getRates(rates || st?.exchangeRates) : {};

      let ibkrMainCzk = 0;
      let ibkrSecondaryCzk = 0;

      if (Models && typeof Models.computeNetWorth === 'function') {
        const nwCzk = Models.computeNetWorth(st?.assets, st?.ibkrHoldings, 'CZK', effectiveRates);
        ibkrMainCzk = Number(nwCzk.ibkrMain || 0);
        ibkrSecondaryCzk = Number(nwCzk.ibkrSecondary || 0) + Number(nwCzk.ibkrCustom || 0);
      }

      let mainPmtCzk = 0;
      let secondaryPmtCzk = 0;
      const recurring = st?.recurring || [];

      for (let i = 0; i < recurring.length; i++) {
        const item = recurring[i];
        if (!item || item.group !== 'investment' || item.active === false) continue;
        const rawAmt = Number(item.amount) || 0;
        let itemValCzk = Models
          ? Models.convertCurrency(rawAmt, item.currency || 'CZK', 'CZK', effectiveRates)
          : rawAmt;
        const cadence = String(item.cadence || 'monthly').toLowerCase().trim();
        if (cadence === 'annually' || cadence === 'annual' || cadence === 'yearly') {
          itemValCzk = itemValCzk / 12;
        } else if (cadence === 'bi-annually' || cadence === 'semi-annually' || cadence === 'semiannually') {
          itemValCzk = itemValCzk / 6;
        } else if (cadence === 'quarterly') {
          itemValCzk = itemValCzk / 3;
        }
        const nm = String(item.name || '').toLowerCase();
        if (nm.includes('secondary') || nm.includes('family') || nm.includes('sub-account')) {
          secondaryPmtCzk += itemValCzk;
        } else {
          mainPmtCzk += itemValCzk;
        }
      }

      const toCurr = (val) => (Models ? Models.convertCurrency(val, 'CZK', curr, effectiveRates) : val);

      return {
        curr,
        main: {
          P0: toCurr(ibkrMainCzk),
          defaultPMT: toCurr(mainPmtCzk),
          name: 'Main Portfolio Only',
          description: 'Primary brokerage holdings and main recurring investments.',
          currency: curr
        },
        secondary: {
          P0: toCurr(ibkrSecondaryCzk),
          defaultPMT: toCurr(secondaryPmtCzk),
          name: 'Secondary Portfolio',
          description: 'Secondary or family investment account and its recurring contributions.',
          currency: curr
        },
        total: {
          P0: toCurr(ibkrMainCzk + ibkrSecondaryCzk),
          defaultPMT: toCurr(mainPmtCzk + secondaryPmtCzk),
          name: 'Total Portfolio',
          description: 'Combined brokerage holdings and all active recurring investments.',
          currency: curr
        }
      };
    },

    getScenarioDefaults(state = null, scenario = 'total', activeCurrency = 'CZK', rates = null) {
      const st = resolveState(state);
      const bases = this._computeScenarioBases(st, activeCurrency, rates);
      if (scenario === 'main') return bases.main;
      if (scenario === 'secondary') return bases.secondary;
      return bases.total;
    },

    /**
     * Compute milestone stat card numbers (10y, 20y, 30y, and Secondary 30y)
     *
     * @param {Object} [state]
     * @param {string} [scenario='total']
     * @param {number} [annualReturnRate=0.07]
     * @param {number|null} [contributionOverride=null]
     * @param {string} [activeCurrency='CZK']
     * @param {Object} [rates]
     * @returns {Object} Milestones data object
     */
    getMilestonesData(state = null, scenario = 'total', annualReturnRate = 0.07, contributionOverride = null, activeCurrency = 'CZK', rates = null) {
      const st = resolveState(state);
      const bases = this._computeScenarioBases(st, activeCurrency, rates);
      const curr = bases.curr;
      const config = scenario === 'main' ? bases.main : (scenario === 'secondary' ? bases.secondary : bases.total);
      const P0 = config.P0;
      const hasValidOverride = contributionOverride !== null &&
        contributionOverride !== undefined &&
        (typeof contributionOverride !== 'string' || contributionOverride.trim() !== '') &&
        Number.isFinite(Number(contributionOverride));
      const PMT = hasValidOverride
        ? Math.max(0, Number(contributionOverride))
        : config.defaultPMT;
      const safeRate = Number.isFinite(Number(annualReturnRate)) ? Number(annualReturnRate) : 0;

      const y10 = this.computeGrowth(P0, PMT, safeRate, 10);
      const y20 = this.computeGrowth(P0, PMT, safeRate, 20);
      const y30 = this.computeGrowth(P0, PMT, safeRate, 30);

      // Dedicated Secondary Portfolio 30y calculation
      const secondaryConfig = bases.secondary;
      const secondary30 = this.computeGrowth(secondaryConfig.P0, secondaryConfig.defaultPMT, safeRate, 30);

      return {
        scenario,
        P0,
        PMT,
        annualReturnRate: safeRate,
        currency: curr,
        config,
        y10,
        y20,
        y30,
        secondary30
      };
    }
  };

  // Export
  if (typeof window !== 'undefined') {
    window.PFD = window.PFD || {};
    window.PFD.Projections = Projections;
  }
  if (typeof globalThis !== 'undefined') {
    globalThis.PFD = globalThis.PFD || {};
    globalThis.PFD.Projections = Projections;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Projections;
  }
})(typeof window !== 'undefined' ? window : globalThis);
