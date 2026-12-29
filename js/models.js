/**
 * js/models.js - Financial Models, Multi-Currency Converter & Net Worth Engine
 * Part of Personal Finance Dashboard (PFD)
 *
 * Implements:
 * - Multi-currency conversion across CZK, EUR, USD, GBP, and London GBp (pence sterling)
 * - Configurable exchange rates with defaults:
 *     CZK/EUR = 25.0
 *     CZK/USD = 23.0
 *     CZK/GBP = 29.5
 *     GBp = 0.01 GBP = 0.295 CZK
 * - London Stock Exchange GBp pence reconciliation (1 GBp = 0.01 GBP)
 * - Live brokerage holding valuations (Main & Secondary Portfolio) with Unrealized P&L
 * - Net Worth aggregation (Liquid, Non-Liquid, Deposits, Total) in target currency
 * - Localized currency formatters with tabular alignment support
 */

(function(global) {
  'use strict';

  // Authoritative default exchange rates (CZK per 1 unit of foreign currency)
  const DEFAULT_RATES = {
    CZK: 1.0,
    EUR: 25.0,
    USD: 23.0,
    GBP: 29.5,
    GBp: 0.295, // 1 GBp = 0.01 GBP
    CHF: 26.15,
    PLN: 5.72,
    HUF: 0.0615,
    SEK: 2.14,
    NOK: 2.08,
    DKK: 3.26,
    RON: 4.89,
    CAD: 15.82,
    AUD: 14.35,
    NZD: 13.10,
    JPY: 0.145,
    CNY: 3.01,
    HKD: 2.78,
    SGD: 16.40,
    KRW: 0.0158,
    INR: 0.258,
    BRL: 3.85,
    MXN: 1.12,
    ZAR: 1.21,
    TRY: 0.62,
    ILS: 5.95,
    AED: 5.89
  };

  // All major world currencies supported in the Currency Selection Wizard
  const MAJOR_CURRENCIES = [
    { code: 'CZK', name: 'Czech Koruna', symbol: 'Kč', decimals: 0 },
    { code: 'EUR', name: 'Euro', symbol: '€', decimals: 2 },
    { code: 'USD', name: 'US Dollar', symbol: '$', decimals: 2 },
    { code: 'GBP', name: 'British Pound', symbol: '£', decimals: 2 },
    { code: 'CHF', name: 'Swiss Franc', symbol: 'CHF', decimals: 2 },
    { code: 'PLN', name: 'Polish Złoty', symbol: 'zł', decimals: 2 },
    { code: 'HUF', name: 'Hungarian Forint', symbol: 'Ft', decimals: 0 },
    { code: 'SEK', name: 'Swedish Krona', symbol: 'kr', decimals: 2 },
    { code: 'NOK', name: 'Norwegian Krone', symbol: 'kr', decimals: 2 },
    { code: 'DKK', name: 'Danish Krone', symbol: 'kr', decimals: 2 },
    { code: 'RON', name: 'Romanian Leu', symbol: 'lei', decimals: 2 },
    { code: 'CAD', name: 'Canadian Dollar', symbol: 'CA$', decimals: 2 },
    { code: 'AUD', name: 'Australian Dollar', symbol: 'A$', decimals: 2 },
    { code: 'NZD', name: 'New Zealand Dollar', symbol: 'NZ$', decimals: 2 },
    { code: 'JPY', name: 'Japanese Yen', symbol: '¥', decimals: 0 },
    { code: 'CNY', name: 'Chinese Yuan', symbol: '¥', decimals: 2 },
    { code: 'HKD', name: 'Hong Kong Dollar', symbol: 'HK$', decimals: 2 },
    { code: 'SGD', name: 'Singapore Dollar', symbol: 'S$', decimals: 2 },
    { code: 'KRW', name: 'South Korean Won', symbol: '₩', decimals: 0 },
    { code: 'INR', name: 'Indian Rupee', symbol: '₹', decimals: 2 },
    { code: 'BRL', name: 'Brazilian Real', symbol: 'R$', decimals: 2 },
    { code: 'MXN', name: 'Mexican Peso', symbol: 'MX$', decimals: 2 },
    { code: 'ZAR', name: 'South African Rand', symbol: 'R', decimals: 2 },
    { code: 'TRY', name: 'Turkish Lira', symbol: '₺', decimals: 2 },
    { code: 'ILS', name: 'Israeli Shekel', symbol: '₪', decimals: 2 },
    { code: 'AED', name: 'UAE Dirham', symbol: 'AED', decimals: 2 }
  ];

  const CURRENCY_META_MAP = {};
  MAJOR_CURRENCIES.forEach(c => { CURRENCY_META_MAP[c.code] = c; });

  // Fast cache for getRates() to avoid recomputing merged rates on identical customRates inputs
  let _cachedRatesRef = null;
  let _cachedRatesSig = '';
  let _cachedRatesResult = null;
  const DANGEROUS_RATE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

  function normalizeCurrencyCode(code) {
    if (typeof code !== 'string') return '';
    const trimmed = code.trim();
    if (!trimmed) return '';
    return trimmed === 'GBp' ? 'GBp' : trimmed.toUpperCase();
  }

  function parsePositiveFinite(value) {
    if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
    const num = Number(value);
    return Number.isFinite(num) && num > 0 ? num : null;
  }

  const Models = {
    DEFAULT_RATES,
    DEFAULT_EXCHANGE_RATES: DEFAULT_RATES,
    MAJOR_CURRENCIES,

    /**
     * Resolve effective rates, merging custom overrides with defaults.
     * @param {Object} [customRates]
     * @returns {Object} Rates dictionary
     */
    getRates(customRates = {}) {
      if (!customRates || typeof customRates !== 'object' || Array.isArray(customRates)) {
        return Object.assign({}, DEFAULT_RATES);
      }
      const keys = Object.keys(customRates);
      if (keys.length === 0) {
        return Object.assign({}, DEFAULT_RATES);
      }
      let sig = String(keys.length);
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        sig += `|${k}:${customRates[k]}`;
      }
      if (customRates === _cachedRatesRef && sig === _cachedRatesSig && _cachedRatesResult) {
        return Object.assign({}, _cachedRatesResult);
      }
      const merged = Object.assign({}, DEFAULT_RATES);
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        if (
          DANGEROUS_RATE_KEYS.has(k) ||
          k === 'CZK' ||
          k === 'lastUpdated' ||
          k === 'source' ||
          k === 'CZK_EUR' ||
          k === 'CZK_USD' ||
          k === 'CZK_GBP' ||
          k === 'EUR' ||
          k === 'USD' ||
          k === 'GBP' ||
          k === 'GBp'
        ) {
          continue;
        }
        const num = parsePositiveFinite(customRates[k]);
        if (num !== null) {
          merged[k] = num;
        }
      }
      const eurOverride = parsePositiveFinite(customRates.CZK_EUR) ?? parsePositiveFinite(customRates.EUR);
      if (eurOverride !== null) {
        merged.EUR = eurOverride;
      }
      const usdOverride = parsePositiveFinite(customRates.CZK_USD) ?? parsePositiveFinite(customRates.USD);
      if (usdOverride !== null) {
        merged.USD = usdOverride;
      }
      const gbpOverride = parsePositiveFinite(customRates.CZK_GBP) ?? parsePositiveFinite(customRates.GBP);
      if (gbpOverride !== null) {
        merged.GBP = gbpOverride;
        merged.GBp = merged.GBP / 100.0;
      }
      const gbpPenceOverride = parsePositiveFinite(customRates.GBp);
      if (gbpPenceOverride !== null) {
        merged.GBp = gbpPenceOverride;
      }
      merged.CZK = 1.0;
      _cachedRatesRef = customRates;
      _cachedRatesSig = sig;
      _cachedRatesResult = merged;
      return Object.assign({}, merged);
    },

    /**
     * Parse and invert Frankfurter API rates (where base=CZK returns foreign currency per 1 CZK, e.g. EUR: 0.041105).
     * Supports all major world currencies returned by Frankfurter/ECB.
     * @param {Object} data - Frankfurter response `{ date, base, rates: { EUR, USD, ... } }` or direct rates map
     * @returns {Object|null} Normalized rates object in CZK per 1 foreign unit
     */
    parseFrankfurterRates(data) {
      if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
      const hasRatesObj = Boolean(data.rates && typeof data.rates === 'object' && !Array.isArray(data.rates));
      const baseCode = typeof data.base === 'string' ? data.base.trim().toUpperCase() : null;
      const isFrankfurterBaseCzk = baseCode === 'CZK' && hasRatesObj;
      const isOtherBase = Boolean(baseCode && baseCode !== 'CZK');

      let baseInCzk = null;
      if (isOtherBase) {
        if (!hasRatesObj) return null;
        baseInCzk = parsePositiveFinite(data.rates.CZK);
        if (baseInCzk === null) return null;
      }

      const raw = hasRatesObj ? data.rates : data;

      const parseVal = (v, code) => {
        const num = parsePositiveFinite(v);
        if (num === null) return null;
        if (isFrankfurterBaseCzk) {
          return Math.round((1.0 / num) * 100000) / 100000;
        }
        if (isOtherBase) {
          if (code === 'CZK') return 1.0;
          return Math.round((baseInCzk / num) * 100000) / 100000;
        }
        // Heuristic for legacy direct-map calls without base:'CZK'
        if ((code === 'EUR' || code === 'USD' || code === 'GBP' || code === 'CHF') && num < 1) {
          return Math.round((1.0 / num) * 10000) / 10000;
        }
        return Math.round(num * 100000) / 100000;
      };

      const result = Object.assign({}, DEFAULT_RATES);
      let validRateCount = 0;

      if (isOtherBase && baseCode && !DANGEROUS_RATE_KEYS.has(baseCode)) {
        result[baseCode] = Math.round(baseInCzk * 100000) / 100000;
        validRateCount++;
      }

      Object.keys(raw).forEach(code => {
        if (
          DANGEROUS_RATE_KEYS.has(code) ||
          code === 'lastUpdated' ||
          code === 'source' ||
          code === 'date' ||
          code === 'base' ||
          code === 'amount'
        ) {
          return;
        }
        const cleanCode = code.replace(/^CZK_/, '');
        if (!cleanCode || DANGEROUS_RATE_KEYS.has(cleanCode)) return;
        const parsed = parseVal(raw[code], cleanCode);
        if (parsed !== null && parsed > 0 && Number.isFinite(parsed)) {
          result[cleanCode] = parsed;
          validRateCount++;
        }
      });

      if (validRateCount === 0) {
        return null;
      }

      result.EUR = result.EUR || DEFAULT_RATES.EUR;
      result.USD = result.USD || DEFAULT_RATES.USD;
      result.GBP = result.GBP || DEFAULT_RATES.GBP;
      result.GBp = Math.round((result.GBP / 100.0) * 10000) / 10000;
      result.CZK = 1.0;
      result.CZK_EUR = result.EUR;
      result.CZK_USD = result.USD;
      result.CZK_GBP = result.GBP;
      result.lastUpdated = (typeof data.date === 'string' && data.date) ||
                           (typeof raw.lastUpdated === 'string' && raw.lastUpdated) ||
                           new Date().toISOString().split('T')[0];
      result.source = data.source || 'Frankfurter / ECB API';

      return result;
    },

    /**
     * Alias for parseFrankfurterRates
     */
    invertFrankfurterRates(data) {
      return this.parseFrankfurterRates(data);
    },

    /**
     * Fetch daily CZK/EUR, CZK/USD, CZK/GBP rates from Frankfurter API once per day.
     * Safely guards against `file://` CORS console errors and offline mode.
     * @param {Object} [options] - `{ currentRates, lastUpdated, force, fetchFn }`
     * @returns {Promise<{ updated: boolean, rates: Object, lastUpdated: string, source: string }>}
     */
    async fetchDailyRates(options = {}) {
      const today = options.today || new Date().toISOString().split('T')[0];
      const existingRates = this.getRates(options.currentRates);
      const lastUpdated = options.lastUpdated || (options.currentRates && options.currentRates.lastUpdated) || null;

      // Skip if already updated today unless forced
      if (!options.force && lastUpdated === today) {
        const cachedSource = (options.currentRates && options.currentRates.source) || existingRates.source || 'Cached';
        return {
          updated: false,
          rates: Object.assign({}, existingRates, { lastUpdated, source: cachedSource }),
          lastUpdated,
          source: 'cache'
        };
      }

      const fetchImpl = options.fetchFn || (typeof global.fetch === 'function' ? global.fetch.bind(global) : null);
      const isFileProtocol = typeof window !== 'undefined' && window.location && window.location.protocol === 'file:';
      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      const isNativeFetch = fetchImpl && Function.prototype.toString.call(fetchImpl).includes('[native code]') && !options.fetchFn && !(typeof window !== 'undefined' && window.__pfdAllowNetworkFetch);

      // Under file:// with un-mocked native fetch, or when offline, skip network request to prevent browser CORS console error
      if (!fetchImpl || isOffline || (isFileProtocol && isNativeFetch)) {
        const fallbackDate = lastUpdated || today;
        return {
          updated: false,
          rates: Object.assign({}, existingRates, { lastUpdated: fallbackDate, source: 'Offline / Cached Defaults' }),
          lastUpdated: fallbackDate,
          source: 'offline-fallback'
        };
      }

      let timeoutId = null;
      try {
        const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 5000;
        const fetchOpts = {
          method: 'GET',
          headers: { 'Accept': 'application/json' }
        };
        if (typeof AbortController !== 'undefined') {
          const controller = new AbortController();
          fetchOpts.signal = controller.signal;
          timeoutId = setTimeout(() => controller.abort(), timeoutMs);
        }
        const response = await fetchImpl('https://api.frankfurter.app/latest?from=CZK', fetchOpts);
        if (!response || !response.ok) {
          throw new Error(`HTTP ${response ? response.status : 'error'}`);
        }
        const data = await response.json();
        const parsed = this.parseFrankfurterRates(data);
        if (parsed) {
          parsed.lastUpdated = today;
          return {
            updated: true,
            rates: parsed,
            lastUpdated: today,
            source: 'Frankfurter / ECB API'
          };
        }
      } catch (_) {
        // Silent fallback so 0 console errors are emitted when offline or blocked by sandbox
      } finally {
        if (timeoutId !== null) clearTimeout(timeoutId);
      }

      const fallbackDate = lastUpdated || today;
      return {
        updated: false,
        rates: Object.assign({}, existingRates, { lastUpdated: fallbackDate, source: 'Offline / Cached Defaults' }),
        lastUpdated: fallbackDate,
        source: 'fallback'
      };
    },

    /**
     * Convert an amount between any supported currency pair (CZK, EUR, USD, GBP, GBp).
     * @param {number} amount
     * @param {string} fromCurrency - 'CZK' | 'EUR' | 'USD' | 'GBP' | 'GBp'
     * @param {string} toCurrency - 'CZK' | 'EUR' | 'USD' | 'GBP' | 'GBp'
     * @param {Object} [customRates] - Optional custom exchange rates
     * @returns {number} Converted amount
     */
    convertCurrency(amount, fromCurrency = 'CZK', toCurrency = 'CZK', customRates = null) {
      if (typeof amount !== 'number' || !Number.isFinite(amount)) return 0;
      if (!fromCurrency || !toCurrency || typeof fromCurrency !== 'string' || typeof toCurrency !== 'string') {
        return amount;
      }

      const from = normalizeCurrencyCode(fromCurrency);
      const to = normalizeCurrencyCode(toCurrency);
      if (!from || !to || from === to) {
        return amount;
      }

      const rates = this.getRates(customRates);
      const getOwnRate = (code) => {
        if (!Object.prototype.hasOwnProperty.call(rates, code)) return null;
        const r = rates[code];
        return (typeof r === 'number' && Number.isFinite(r) && r > 0) ? r : null;
      };

      // Step 1: Convert amount to base CZK
      let czkAmount = 0;
      if (from === 'CZK') {
        czkAmount = amount;
      } else if (from === 'GBp') {
        // Prefer explicit GBp rate if present; otherwise 100 GBp = 1 GBP
        const rateGBp = getOwnRate('GBp') || ((getOwnRate('GBP') || 29.5) / 100.0);
        czkAmount = amount * rateGBp;
      } else {
        const rate = getOwnRate(from);
        if (rate === null) {
          console.warn(`Unknown exchange rate for currency: ${from}. Defaulting 1:1.`);
          czkAmount = amount;
        } else {
          czkAmount = amount * rate;
        }
      }

      // Step 2: Convert base CZK to target currency
      if (to === 'CZK') {
        return czkAmount;
      } else if (to === 'GBp') {
        const rateGBp = getOwnRate('GBp') || ((getOwnRate('GBP') || 29.5) / 100.0);
        return czkAmount / rateGBp;
      } else {
        const rate = getOwnRate(to);
        if (rate === null) {
          console.warn(`Unknown exchange rate for currency: ${to}. Defaulting 1:1.`);
          return czkAmount;
        }
        return czkAmount / rate;
      }
    },

    /**
     * Compute market value, cost basis, and unrealized P&L for a single IBKR holding in target currency.
     * Accurately handles GBp (pence) prices vs GBP market values.
     * @param {Object} holding
     * @param {string} [targetCurrency='CZK']
     * @param {Object} [customRates]
     * @returns {{ marketValue: number, costBasis: number, unrealizedPnL: number, pnlPercent: number, targetCurrency: string }}
     */
    computeHoldingValue(holding, targetCurrency = 'CZK', customRates = null) {
      if (!holding) {
        return { marketValue: 0, costBasis: 0, unrealizedPnL: 0, pnlPercent: 0, targetCurrency };
      }

      const shares = Number(holding.shares || holding.position || 0);
      const lastPrice = Number(holding.lastPrice || 0);
      const priceCurrency = normalizeCurrencyCode(holding.priceCurrency || holding.currency || 'CZK') || 'CZK';
      const hasExplicitCurrency = typeof holding.currency === 'string' && holding.currency.trim().length > 0;
      const baseCurrency = hasExplicitCurrency
        ? (normalizeCurrencyCode(holding.currency) || 'CZK')
        : (priceCurrency === 'GBp' ? 'GBP' : priceCurrency);

      // Calculate market value and track the currency it is denominated in
      let marketValueRaw = 0;
      let marketValueCurrency = baseCurrency;
      if (holding.marketValue !== undefined && holding.marketValue !== null && holding.marketValue !== '') {
        marketValueRaw = Number(holding.marketValue);
        marketValueCurrency = baseCurrency;
      } else if (priceCurrency === 'GBp') {
        // LSE pence: market value in GBP = shares * (lastPrice / 100)
        marketValueRaw = shares * (lastPrice / 100.0);
        marketValueCurrency = 'GBP';
      } else {
        marketValueRaw = shares * lastPrice;
        marketValueCurrency = priceCurrency;
      }

      // Calculate cost basis and track the currency it is denominated in
      let costBasisRaw = 0;
      let costBasisCurrency = baseCurrency;
      if (holding.costBasis !== undefined && holding.costBasis !== null && holding.costBasis !== '') {
        costBasisRaw = Number(holding.costBasis);
        costBasisCurrency = baseCurrency;
      } else if (holding.avgPrice !== undefined && holding.avgPrice !== null && holding.avgPrice !== '') {
        const avgPrice = Number(holding.avgPrice);
        if (priceCurrency === 'GBp') {
          costBasisRaw = shares * (avgPrice / 100.0);
          costBasisCurrency = 'GBP';
        } else {
          costBasisRaw = shares * avgPrice;
          costBasisCurrency = priceCurrency;
        }
      }

      // Convert to target currency
      const marketValue = this.convertCurrency(marketValueRaw, marketValueCurrency, targetCurrency, customRates);
      const costBasis = this.convertCurrency(costBasisRaw, costBasisCurrency, targetCurrency, customRates);
      const unrealizedPnL = marketValue - costBasis;
      const pnlPercent = costBasis > 0 ? (unrealizedPnL / costBasis) * 100.0 : 0;

      return {
        marketValue,
        costBasis,
        unrealizedPnL,
        pnlPercent,
        targetCurrency
      };
    },

    /**
     * Compute Net Worth breakdown and total across Liquid, Non-Liquid, and Deposits.
     * Incorporates detailed live brokerage holdings (Main and Secondary Portfolio).
     * @param {Object} assets - { liquid: Array, nonLiquid: Array, deposits: Array, ibkr?: Object }
     * @param {Object} [ibkrHoldings] - Optional separate { secondary: Array, main: Array }
     * @param {string} [activeCurrency='CZK'] - 'CZK' | 'EUR'
     * @param {Object} [customRates] - Custom exchange rates
     * @param {Object} [options] - Optional options like { transactions: Array }
     * @returns {Object} Comprehensive Net Worth summary
     */
    computeNetWorth(assets, ibkrHoldings = null, activeCurrency = 'CZK', customRates = null, options = null) {
      const currency = normalizeCurrencyCode(activeCurrency || 'CZK') || 'CZK';
      const emptyResult = {
        total: 0,
        liquid: 0,
        nonLiquid: 0,
        deposits: 0,
        realEstate: 0,
        ibkrMain: 0,
        ibkrSecondary: 0,
        ibkrCustom: 0,
        liquidNonIbkr: 0,
        currency,
        percentages: {
          liquid: 0,
          nonLiquid: 0,
          deposits: 0,
          realEstate: 0,
          ibkrMain: 0,
          ibkrSecondary: 0,
          ibkrCustom: 0
        }
      };

      if (!assets || typeof assets !== 'object') {
        return emptyResult;
      }

      const transactions = options?.transactions || (assets.transactions ? assets.transactions : null);
      const Assets = global.PFD?.Assets;
      const effectiveRates = this.getRates(customRates);

      // Precompute all portfolio deltas in a single pass when transactions are provided
      const portfolioDeltas = (transactions && Assets && typeof Assets.computeAllPortfolioDeltas === 'function')
        ? Assets.computeAllPortfolioDeltas(transactions, null, effectiveRates)
        : null;

      // Resolve brokerage holdings container
      const ibkr = ibkrHoldings || assets.ibkr || { secondary: [], main: [] };

      // 1. Calculate Main Portfolio holdings value
      let ibkrMainTotal = 0;
      if (Array.isArray(ibkr.main)) {
        for (const holding of ibkr.main) {
          const val = this.computeHoldingValue(holding, currency, effectiveRates);
          ibkrMainTotal += val.marketValue;
        }
      }

      // 2. Calculate Secondary Portfolio holdings value
      let ibkrSecondaryTotal = 0;
      if (Array.isArray(ibkr.secondary)) {
        for (const holding of ibkr.secondary) {
          const val = this.computeHoldingValue(holding, currency, effectiveRates);
          ibkrSecondaryTotal += val.marketValue;
        }
      }

      // 2b. Calculate any additional custom investment portfolio accounts in ibkr
      let ibkrCustomTotal = 0;
      if (ibkr && typeof ibkr === 'object') {
        for (const accKey of Object.keys(ibkr)) {
          if (accKey === 'main' || accKey === 'secondary') continue;
          if (Array.isArray(ibkr[accKey])) {
            for (const holding of ibkr[accKey]) {
              const val = this.computeHoldingValue(holding, currency, effectiveRates);
              ibkrCustomTotal += val.marketValue;
            }
          }
        }
      }

      // Incorporate dynamic cash deltas for brokerage accounts if transactions provided
      if (transactions && Assets) {
        const ibkrCashDeltaMain = portfolioDeltas
          ? (portfolioDeltas.ibkr_main || 0)
          : (typeof Assets.computePortfolioDelta === 'function' ? Assets.computePortfolioDelta('ibkr_main', transactions, null, effectiveRates) : 0);
        const ibkrCashDeltaSecondary = portfolioDeltas
          ? (portfolioDeltas.ibkr_secondary || 0)
          : (typeof Assets.computePortfolioDelta === 'function' ? Assets.computePortfolioDelta('ibkr_secondary', transactions, null, effectiveRates) : 0);
        ibkrMainTotal += this.convertCurrency(ibkrCashDeltaMain, 'CZK', currency, effectiveRates);
        ibkrSecondaryTotal += this.convertCurrency(ibkrCashDeltaSecondary, 'CZK', currency, effectiveRates);
      }

      // 3. Calculate Non-IBKR Liquid assets (Savings, Funds, Vested RSUs, Cash)
      let liquidNonIbkrTotal = 0;
      if (Array.isArray(assets.liquid)) {
        for (const asset of assets.liquid) {
          if (!asset || typeof asset !== 'object') continue;
          // CRITICAL: Prevent double counting if synthetic/virtual IBKR rows are passed in assets.liquid
          if (asset.isVirtual || (asset.id && String(asset.id).startsWith('ibkr_'))) {
            continue;
          }
          if (Number(asset.shares) > 0 && Number(asset.lastPrice) > 0) {
            const pCurr = normalizeCurrencyCode(asset.priceCurrency || asset.holdingCurrency || 'USD') || 'USD';
            const mvCurr = pCurr === 'GBp' ? 'GBP' : pCurr;
            const mvInPriceCurr = pCurr === 'GBp'
              ? Number(asset.shares) * (Number(asset.lastPrice) / 100.0)
              : Number(asset.shares) * Number(asset.lastPrice);
            liquidNonIbkrTotal += this.convertCurrency(mvInPriceCurr, mvCurr, currency, effectiveRates);
            continue;
          }
          let rawVal;
          const assetCurr = (asset.currency || 'CZK').trim();
          if (portfolioDeltas && typeof Assets.getLinkedPortfolioKey === 'function') {
            const pKey = Assets.getLinkedPortfolioKey(asset);
            if (pKey) {
              const baseVal = Number(asset.baselineValue !== undefined ? asset.baselineValue : (asset.value || 0));
              const deltaCzk = portfolioDeltas[pKey] || 0;
              const deltaInAssetCurr = assetCurr.toUpperCase() !== 'CZK'
                ? this.convertCurrency(deltaCzk, 'CZK', assetCurr, effectiveRates)
                : deltaCzk;
              rawVal = Math.round((baseVal + deltaInAssetCurr) * 100) / 100;
            } else {
              rawVal = Number(asset.value || 0);
            }
          } else {
            rawVal = transactions && Assets && typeof Assets.getEffectiveAssetValue === 'function'
              ? Assets.getEffectiveAssetValue(asset, transactions, null, effectiveRates)
              : Number(asset.value || 0);
          }
          const converted = this.convertCurrency(rawVal, assetCurr, currency, effectiveRates);
          liquidNonIbkrTotal += converted;
        }
      }

      const liquidTotal = liquidNonIbkrTotal + ibkrMainTotal + ibkrSecondaryTotal + ibkrCustomTotal;

      // 4. Calculate Non-Liquid assets (Unvested RSUs, Pension Funds)
      let nonLiquidTotal = 0;
      if (Array.isArray(assets.nonLiquid)) {
        for (const asset of assets.nonLiquid) {
          if (!asset || typeof asset !== 'object') continue;
          if (Number(asset.shares) > 0 && Number(asset.lastPrice) > 0) {
            const pCurr = normalizeCurrencyCode(asset.priceCurrency || asset.holdingCurrency || 'USD') || 'USD';
            const mvCurr = pCurr === 'GBp' ? 'GBP' : pCurr;
            const mvInPriceCurr = pCurr === 'GBp'
              ? Number(asset.shares) * (Number(asset.lastPrice) / 100.0)
              : Number(asset.shares) * Number(asset.lastPrice);
            nonLiquidTotal += this.convertCurrency(mvInPriceCurr, mvCurr, currency, effectiveRates);
            continue;
          }
          let rawVal;
          const assetCurr = (asset.currency || 'CZK').trim();
          if (portfolioDeltas && typeof Assets.getLinkedPortfolioKey === 'function') {
            const pKey = Assets.getLinkedPortfolioKey(asset);
            if (pKey) {
              const baseVal = Number(asset.baselineValue !== undefined ? asset.baselineValue : (asset.value || 0));
              const deltaCzk = portfolioDeltas[pKey] || 0;
              const deltaInAssetCurr = assetCurr.toUpperCase() !== 'CZK'
                ? this.convertCurrency(deltaCzk, 'CZK', assetCurr, effectiveRates)
                : deltaCzk;
              rawVal = Math.round((baseVal + deltaInAssetCurr) * 100) / 100;
            } else {
              rawVal = Number(asset.value || 0);
            }
          } else {
            rawVal = transactions && Assets && typeof Assets.getEffectiveAssetValue === 'function'
              ? Assets.getEffectiveAssetValue(asset, transactions, null, effectiveRates)
              : Number(asset.value || 0);
          }
          const converted = this.convertCurrency(rawVal, assetCurr, currency, effectiveRates);
          nonLiquidTotal += converted;
        }
      }

      // 5. Calculate Deposits (Rental Deposits)
      let depositsTotal = 0;
      if (Array.isArray(assets.deposits)) {
        for (const asset of assets.deposits) {
          if (!asset || typeof asset !== 'object') continue;
          const rawVal = Number(asset.value || 0);
          const assetCurr = (asset.currency || 'CZK').trim();
          const converted = this.convertCurrency(rawVal, assetCurr, currency, effectiveRates);
          depositsTotal += converted;
        }
      }

      // 5b. Calculate Real Estate Net Equity (allows negative equity when mortgageLeft > marketValue)
      let realEstateTotal = 0;
      if (Array.isArray(assets.realEstate)) {
        for (const asset of assets.realEstate) {
          if (!asset || typeof asset !== 'object') continue;
          const mv = asset.marketValue !== undefined && asset.marketValue !== null && asset.marketValue !== ''
            ? Number(asset.marketValue)
            : Number(asset.value || 0);
          const ml = Number(asset.mortgageLeft || 0);
          const netEquity = mv - ml;
          const assetCurr = (asset.currency || 'EUR').trim();
          const converted = this.convertCurrency(netEquity, assetCurr, currency, effectiveRates);
          realEstateTotal += converted;
        }
      }

      // 6. Grand Total Net Worth
      const grandTotal = liquidTotal + nonLiquidTotal + depositsTotal + realEstateTotal;

      // Percentages
      const percentages = {
        liquid: grandTotal > 0 ? (liquidTotal / grandTotal) * 100.0 : 0,
        nonLiquid: grandTotal > 0 ? (nonLiquidTotal / grandTotal) * 100.0 : 0,
        deposits: grandTotal > 0 ? (depositsTotal / grandTotal) * 100.0 : 0,
        realEstate: grandTotal > 0 ? (realEstateTotal / grandTotal) * 100.0 : 0,
        ibkrMain: grandTotal > 0 ? (ibkrMainTotal / grandTotal) * 100.0 : 0,
        ibkrSecondary: grandTotal > 0 ? (ibkrSecondaryTotal / grandTotal) * 100.0 : 0,
        ibkrCustom: grandTotal > 0 ? (ibkrCustomTotal / grandTotal) * 100.0 : 0
      };

      return {
        total: grandTotal,
        liquid: liquidTotal,
        nonLiquid: nonLiquidTotal,
        deposits: depositsTotal,
        realEstate: realEstateTotal,
        ibkrMain: ibkrMainTotal,
        ibkrSecondary: ibkrSecondaryTotal,
        ibkrCustom: ibkrCustomTotal,
        liquidNonIbkr: liquidNonIbkrTotal,
        currency,
        percentages
      };
    },

    /**
     * Format a currency number with tabular spacing and proper currency symbol.
     * @param {number} amount
     * @param {string} [currency='CZK']
     * @param {Object} [options] - { decimals: number, compact: boolean }
     * @returns {string} Formatted string
     */
    formatCurrency(amount, currency = 'CZK', options = {}) {
      if (
        amount === null ||
        amount === undefined ||
        typeof amount === 'boolean' ||
        (typeof amount === 'string' && amount.trim() === '')
      ) {
        return '—';
      }
      const num = Number(amount);
      if (!Number.isFinite(num)) return '—';

      const opts = (options && typeof options === 'object') ? options : {};
      const rawCurr = (typeof currency === 'string' ? currency : 'CZK').trim() || 'CZK';
      const curr = rawCurr.toUpperCase();
      const meta = CURRENCY_META_MAP[curr];
      const defaultDecimals = meta ? meta.decimals : (curr === 'CZK' ? 0 : 2);
      const rawDecimals = opts.decimals !== undefined ? Number(opts.decimals) : defaultDecimals;
      const decimals = Number.isFinite(rawDecimals) ? Math.max(0, Math.min(20, Math.trunc(rawDecimals))) : defaultDecimals;

      // Handle compact notation (e.g. 1.25M EUR)
      if (opts.compact) {
        const abs = Math.abs(num);
        const sign = num < 0 ? '-' : '';
        const displayCurr = rawCurr === 'GBp' ? 'p' : curr;
        if (abs >= 1e6) {
          return `${sign}${(abs / 1e6).toFixed(2)}M ${displayCurr}`;
        }
        if (abs >= 1e3) {
          return `${sign}${(abs / 1e3).toFixed(1)}k ${displayCurr}`;
        }
      }

      const fixedStr = Math.abs(num).toFixed(decimals);
      const isEffectivelyZero = Number(fixedStr) === 0;
      const [intPart, decPart] = fixedStr.split('.');

      // Add thin space / space thousands separators
      const formattedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
      const sign = (num < 0 && !isEffectivelyZero) ? '-' : '';
      const formattedAmount = decPart ? `${sign}${formattedInt},${decPart}` : `${sign}${formattedInt}`;

      if (rawCurr === 'GBp') {
        return `${formattedAmount} p`;
      } else if (curr === 'EUR') {
        return `${formattedAmount} €`;
      } else if (curr === 'USD') {
        return `$ ${formattedAmount}`;
      } else if (curr === 'GBP') {
        return `£ ${formattedAmount}`;
      } else if (curr === 'JPY' || curr === 'CNY') {
        return `¥ ${formattedAmount}`;
      } else if (curr === 'KRW') {
        return `₩ ${formattedAmount}`;
      } else if (curr === 'INR') {
        return `₹ ${formattedAmount}`;
      } else if (curr === 'CZK') {
        return `${formattedAmount} CZK`;
      }
      return `${formattedAmount} ${curr}`;
    }
  };

  // Export for browser and Node.js
  if (typeof window !== 'undefined') {
    window.PFD = window.PFD || {};
    window.PFD.Models = Models;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Models;
  }
})(typeof window !== 'undefined' ? window : globalThis);
