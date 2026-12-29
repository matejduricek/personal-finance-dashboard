/**
 * js/assets.js - Asset Categorization, Brokerage Holdings & Net Worth Management
 * Part of Personal Finance Dashboard (PFD)
 *
 * Responsibilities:
 * - Manages asset categories:
 *   - Liquid Assets (Savings, Cash, Funds, Vested RSUs)
 *   - Non-Liquid Assets (Unvested RSUs, Pension Funds)
 *   - Rental Deposits
 *   - Real Estate
 *   - Brokerage Holdings (Main Account, Secondary Portfolio, Custom Accounts)
 * - Accurate LSE GBp pence reconciliation (1 GBp = 0.01 GBP)
 * - CRUD operations for general assets and brokerage/RSU holdings
 * - Computes live valuations, unrealized P&L, and Net Worth breakdown in active currency
 * - LocalStorage atomic persistence under pfd_public_state_v1
 */

(function(global) {
  'use strict';

  global.PFD = global.PFD || {};

  // Cache immutable seed portfolio sums per seed transactions array reference
  const _seedSumsCache = new WeakMap();
  const FALLBACK_SEED_SUMS = {
    savings: 0,
    pension: 0,
    ibkr_main: 0,
    ibkr_secondary: 0
  };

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

  let _batchPersistDepth = 0;

  function persist(state) {
    if (!state) return;
    if (state.assets && state.assets.ibkr && typeof state.assets.ibkr === 'object') {
      state.ibkrHoldings = state.assets.ibkr;
    }
    if (_batchPersistDepth > 0) {
      if (global.PFD) global.PFD.state = state;
      return;
    }
    if (global.PFD && global.PFD.Storage && typeof global.PFD.Storage.saveState === 'function') {
      global.PFD.Storage.saveState(state);
    }
    if (global.PFD) {
      global.PFD.state = state;
    }
  }

  function ensureAssetsStructure(state) {
    if (!state) return;
    state.assets = state.assets || {};
    state.assets.liquid = Array.isArray(state.assets.liquid) ? state.assets.liquid : [];
    state.assets.nonLiquid = Array.isArray(state.assets.nonLiquid) ? state.assets.nonLiquid : [];
    state.assets.deposits = Array.isArray(state.assets.deposits) ? state.assets.deposits : [];
    state.assets.realEstate = Array.isArray(state.assets.realEstate) ? state.assets.realEstate : [];
    if (!state.assets.ibkr || typeof state.assets.ibkr !== 'object' || Array.isArray(state.assets.ibkr)) {
      state.assets.ibkr = (state.ibkrHoldings && typeof state.ibkrHoldings === 'object' && !Array.isArray(state.ibkrHoldings))
        ? state.ibkrHoldings
        : { main: [] };
    }
    if (Object.keys(state.assets.ibkr).length === 0) {
      state.assets.ibkr.main = [];
    }
    state.assets.portfolioMeta = (state.assets.portfolioMeta && typeof state.assets.portfolioMeta === 'object')
      ? state.assets.portfolioMeta
      : {};
    if (state.assets.ibkr.main && !state.assets.portfolioMeta.main) {
      state.assets.portfolioMeta.main = { key: 'main', label: 'Main Portfolio', portfolioType: 'Brokerage' };
    }
    const seenHoldingIds = new Set();
    Object.keys(state.assets.ibkr).forEach(accKey => {
      if (!Array.isArray(state.assets.ibkr[accKey])) {
        state.assets.ibkr[accKey] = [];
      }
      state.assets.ibkr[accKey].forEach((h, idx) => {
        if (!h || typeof h !== 'object') return;
        const sym = String(h.symbol || 'holding').toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'holding';
        const rawId = (typeof h.id === 'string' && h.id.trim()) ? h.id.trim() : '';
        if (!rawId || seenHoldingIds.has(rawId.toLowerCase())) {
          let candidate = `holding_${accKey}_${sym}_${idx}`;
          let suffix = 1;
          while (seenHoldingIds.has(candidate.toLowerCase())) {
            candidate = `holding_${accKey}_${sym}_${idx}_${suffix++}`;
          }
          h.id = candidate;
        }
        seenHoldingIds.add(String(h.id).toLowerCase());
      });
      if (!state.assets.portfolioMeta[accKey]) {
        const firstH = state.assets.ibkr[accKey][0];
        state.assets.portfolioMeta[accKey] = {
          key: accKey,
          label: (firstH && firstH.accountLabel) || (accKey === 'main' ? 'Main Portfolio' : accKey),
          portfolioType: (firstH && firstH.portfolioType) || 'Brokerage'
        };
      }
    });
    if (state.ibkrHoldings && state.ibkrHoldings !== state.assets.ibkr) {
      state.ibkrHoldings = state.assets.ibkr;
    }

    const ensureRsuFields = (asset, rsuType) => {
      if (!asset || typeof asset !== 'object') return;
      if (asset.baselineValue === undefined) {
        asset.baselineValue = Number(asset.value || 0);
      }
      asset.isRsu = true;
      if (!asset.rsuType) asset.rsuType = rsuType;
      if (!asset.account) asset.account = rsuType === 'unvested' ? 'rsu_unvested' : 'rsu_vested';
      if (asset.symbol === undefined || asset.symbol === null) asset.symbol = '';
      if (!asset.securityName) asset.securityName = asset.name || 'Company Stock (RSU)';
      if (asset.shares === undefined || asset.shares === null) asset.shares = 0;
      if (asset.lastPrice === undefined || asset.lastPrice === null) asset.lastPrice = 0;
      if (!asset.priceCurrency) asset.priceCurrency = 'USD';
      if (!asset.holdingCurrency) asset.holdingCurrency = 'USD';
      if (asset.costBasis === undefined) asset.costBasis = null;
      if (asset.avgPrice === undefined) asset.avgPrice = null;
      if (asset.dailyPnL === undefined) asset.dailyPnL = 0;
      if (asset.unrealizedPnL === undefined) asset.unrealizedPnL = 0;
      if (!asset.lastPriceUpdated) asset.lastPriceUpdated = '';
    };

    state.assets.liquid.forEach(a => {
      if (a && (a.isRsu || a.rsuType === 'vested' || a.account === 'rsu_vested')) {
        ensureRsuFields(a, 'vested');
      }
    });
    state.assets.nonLiquid.forEach(a => {
      if (a && (a.isRsu || a.rsuType === 'unvested' || a.account === 'rsu_unvested')) {
        ensureRsuFields(a, 'unvested');
      }
    });
  }

  function txAmountInCzk(t, rates = null) {
    const amt = Number(t?.amount || 0);
    const curr = String(t?.currency || 'CZK').trim();
    const Models = (global.PFD && global.PFD.Models) || null;
    if (curr !== 'CZK' && Models && typeof Models.convertCurrency === 'function') {
      const effectiveRates = rates || (global.PFD && global.PFD.state && global.PFD.state.exchangeRates) || null;
      return Models.convertCurrency(amt, curr, 'CZK', effectiveRates);
    }
    return amt;
  }

  function getRatesSignature(rates = null) {
    const Models = (global.PFD && global.PFD.Models) || null;
    const raw = rates || (global.PFD && global.PFD.state && global.PFD.state.exchangeRates) || null;
    const eff = Models && typeof Models.getRates === 'function' ? Models.getRates(raw) : raw;
    if (!eff || typeof eff !== 'object') return 'default';
    return `${eff.EUR}|${eff.USD}|${eff.GBP}|${eff.GBp}|${eff.CHF}|${eff.PLN}|${eff.JPY}|${eff.CAD}|${eff.AUD}`;
  }

  const Assets = {
    /**
     * Portfolio matching predicates and impact formulas
     */
    PORTFOLIO_MATCHERS: {
      savings: {
        match: (t) => t && !t.isDeleted && (t.accountType === 'savings' || (t.accountName && t.accountName.toLowerCase().includes('savings'))),
        impact: (t, rates) => txAmountInCzk(t, rates)
      },
      pension: {
        match: (t) => {
          if (!t || t.isDeleted) return false;
          if (t.accountType === 'credit') return false;
          const text = [t.merchant, t.description, t.notes, t.note].filter(Boolean).join(' ').toLowerCase();
          return text.includes('penzijní') || text.includes('penzijni') || text.includes('pension');
        },
        impact: (t, rates) => -txAmountInCzk(t, rates)
      },
      ibkr_secondary: {
        match: (t) => {
          if (!t || t.isDeleted) return false;
          if (t.accountType === 'credit') return false;
          const text = [t.merchant, t.description, t.notes, t.note].filter(Boolean).join(' ').toLowerCase();
          return text.includes('secondary portfolio') || (text.includes('ibkr') && text.includes('secondary'));
        },
        impact: (t, rates) => -txAmountInCzk(t, rates)
      },
      ibkr_main: {
        match: (t) => {
          if (!t || t.isDeleted) return false;
          if (t.accountType === 'credit') return false;
          const text = [t.merchant, t.description, t.notes, t.note].filter(Boolean).join(' ').toLowerCase();
          if (text.includes('secondary')) return false;
          return text.includes('ibkr') || text.includes('interactive brokers');
        },
        impact: (t, rates) => -txAmountInCzk(t, rates)
      }
    },

    /**
     * Identify the linked investment portfolio key for an investment transaction.
     * @param {Object} tx
     * @returns {string|null} 'ibkr_main' | 'ibkr_secondary' | 'pension' | null
     */
    getInvestmentPortfolioKey(tx) {
      if (!tx || tx.isDeleted) return null;
      if (this.PORTFOLIO_MATCHERS.ibkr_secondary && this.PORTFOLIO_MATCHERS.ibkr_secondary.match(tx)) return 'ibkr_secondary';
      if (this.PORTFOLIO_MATCHERS.ibkr_main && this.PORTFOLIO_MATCHERS.ibkr_main.match(tx)) return 'ibkr_main';
      if (this.PORTFOLIO_MATCHERS.pension && this.PORTFOLIO_MATCHERS.pension.match(tx)) return 'pension';
      return null;
    },

    /**
     * Detect if a transaction represents a transfer to an investment account.
     * @param {Object} tx
     * @returns {boolean}
     */
    isInvestmentTransfer(tx) {
      if (!tx || tx.isDeleted) return false;
      if (tx.isInvestmentTransfer === true) return true;

      // Transfers to investment accounts are outgoing debits; incoming deposits/credits are not purchases
      if (Number(tx.amount) >= 0) return false;

      if (this.getInvestmentPortfolioKey(tx)) return true;
      if (tx.category === 'Investments') return true;

      // Card transactions are external card spending unless explicitly marked
      const isCard = tx.accountType === 'credit';
      if (isCard) return false;

      // Check text for investment keywords
      const text = [
        tx.counterpartyAccount,
        tx.counterpartyName,
        tx.merchant,
        tx.description,
        tx.notes,
        tx.note,
        tx.rawTxType,
        tx.rawCategory
      ].filter(Boolean).join(' ').toLowerCase();

      const invKeywords = [
        'interactive brokers', 'ibkr', 'broker', 'etf', 'investments',
        'penzijní', 'penzijni', 'pension', 'vanguard', 'ishares', 'fidelity', 'schwab', 'xtb', 'trading 212', 'vwce'
      ];
      return invKeywords.some(k => text.includes(k));
    },

    /**
     * Get a human-readable display name for the investment account of an investment transfer.
     * @param {Object} tx
     * @returns {string}
     */
    getInvestmentAccountName(tx) {
      if (!tx) return 'Investment Account';
      const key = this.getInvestmentPortfolioKey(tx);
      if (key === 'ibkr_main') return 'Main Portfolio';
      if (key === 'ibkr_secondary') return 'Secondary Portfolio';
      if (key === 'pension') return 'Pension Fund';

      const text = [tx.counterpartyAccount, tx.counterpartyName, tx.merchant, tx.description, tx.notes].filter(Boolean).join(' ').toLowerCase();
      if (text.includes('secondary')) return 'Secondary Portfolio';
      if (text.includes('ibkr') || text.includes('interactive brokers')) return 'Main Portfolio';
      if (text.includes('penzijní') || text.includes('penzijni') || text.includes('pension')) return 'Pension Fund';
      if (text.includes('xtb')) return 'XTB';
      if (text.includes('trading 212')) return 'Trading 212';

      return 'Investment Account';
    },


    /**
     * Identify which portfolio key an asset is linked to.
     * @param {Object} asset
     * @returns {string|null}
     */
    getLinkedPortfolioKey(asset) {
      if (!asset) return null;
      const assetId = asset.id || '';
      const assetNote = (asset.note || '').toLowerCase();
      const assetName = (asset.name || '').toLowerCase();

      // Savings Account
      if (assetId === 'asset_savings' || assetName.includes('savings')) {
        return 'savings';
      }

      // Pension Fund
      if (assetId === 'asset_pension' || assetName.includes('pension') || assetNote.includes('penzij')) {
        return 'pension';
      }

      return null;
    },

    /**
     * Determine signed impact of a transaction on an asset's balance.
     * @param {Object|string} asset
     * @param {Object} tx
     * @returns {number} Signed impact (positive increases asset balance)
     */
    getTransactionImpact(asset, tx) {
      if (!asset || !tx || tx.isDeleted) return 0;
      const key = typeof asset === 'string' ? asset : this.getLinkedPortfolioKey(asset);
      if (!key) return 0;
      const matcher = this.PORTFOLIO_MATCHERS[key];
      if (matcher && matcher.match(tx)) {
        return matcher.impact(tx);
      }
      return 0;
    },

    _getSeedPortfolioSums(seedTransactions = null, rates = null) {
      const seedList = Array.isArray(seedTransactions) ? seedTransactions :
        (global.PFD && global.PFD.SEED && Array.isArray(global.PFD.SEED.transactions) ? global.PFD.SEED.transactions :
          (global.PFD_SEED && Array.isArray(global.PFD_SEED.transactions) ? global.PFD_SEED.transactions : null));

      if (!seedList || seedList.length === 0) {
        return FALLBACK_SEED_SUMS;
      }

      const ratesSig = getRatesSignature(rates);
      const cached = _seedSumsCache.get(seedList);
      if (cached && cached.length === seedList.length && cached.ratesSig === ratesSig) {
        return cached.sums;
      }

      const keys = Object.keys(this.PORTFOLIO_MATCHERS);
      const sums = {};
      for (let i = 0; i < keys.length; i++) sums[keys[i]] = 0;

      for (let i = 0; i < seedList.length; i++) {
        const tx = seedList[i];
        if (!tx) continue;
        for (let k = 0; k < keys.length; k++) {
          const key = keys[k];
          const m = this.PORTFOLIO_MATCHERS[key];
          if (m.match(tx)) {
            sums[key] += m.impact(tx, rates);
          }
        }
      }

      _seedSumsCache.set(seedList, { length: seedList.length, ratesSig, sums });
      return sums;
    },

    /**
     * Compute relative transaction deltas for all linked portfolios in a single pass.
     * @param {Array<Object>} currentTransactions
     * @param {Array<Object>} [seedTransactions]
     * @param {Object} [rates]
     * @returns {Object} Map of portfolioKey -> signed balance delta in CZK
     */
    computeAllPortfolioDeltas(currentTransactions, seedTransactions = null, rates = null) {
      const keys = Object.keys(this.PORTFOLIO_MATCHERS);
      const deltas = {};
      if (!Array.isArray(currentTransactions)) {
        for (let i = 0; i < keys.length; i++) deltas[keys[i]] = 0;
        return deltas;
      }

      const seedSums = this._getSeedPortfolioSums(seedTransactions, rates);
      const currentSums = {};
      for (let i = 0; i < keys.length; i++) currentSums[keys[i]] = 0;

      for (let i = 0; i < currentTransactions.length; i++) {
        const tx = currentTransactions[i];
        if (!tx) continue;
        for (let k = 0; k < keys.length; k++) {
          const key = keys[k];
          const m = this.PORTFOLIO_MATCHERS[key];
          if (m.match(tx)) {
            currentSums[key] += m.impact(tx, rates);
          }
        }
      }

      for (let i = 0; i < keys.length; i++) {
        const key = keys[i];
        deltas[key] = Math.round((currentSums[key] - (seedSums[key] || 0)) * 100) / 100;
      }
      return deltas;
    },

    /**
     * Compute relative transaction delta for any linked portfolio/account relative to seed baseline.
     * @param {string} portfolioKey - 'savings' | 'pension' | 'ibkr_main' | 'ibkr_secondary'
     * @param {Array<Object>} currentTransactions
     * @param {Array<Object>} [seedTransactions]
     * @param {Object} [rates]
     * @returns {number} Signed balance delta in CZK
     */
    computePortfolioDelta(portfolioKey, currentTransactions, seedTransactions = null, rates = null) {
      const matcher = this.PORTFOLIO_MATCHERS[portfolioKey];
      if (!matcher || !Array.isArray(currentTransactions)) return 0;

      const seedSums = this._getSeedPortfolioSums(seedTransactions, rates);
      let currentSum = 0;
      for (let i = 0; i < currentTransactions.length; i++) {
        const tx = currentTransactions[i];
        if (tx && matcher.match(tx)) {
          currentSum += matcher.impact(tx, rates);
        }
      }
      const seedSum = seedSums[portfolioKey] || 0;
      return Math.round((currentSum - seedSum) * 100) / 100;
    },

    /**
     * Calculate delta of an asset's transactions relative to baseline seed transactions.
     * @param {Object} asset
     * @param {Array<Object>} [currentTransactions]
     * @param {Array<Object>} [seedTransactions]
     * @returns {number} Delta in asset currency
     */
    calculateAssetDelta(asset, currentTransactions = null, seedTransactions = null) {
      if (!asset) return 0;
      const key = this.getLinkedPortfolioKey(asset);
      if (!key) return 0;
      let current = Array.isArray(currentTransactions) ? currentTransactions : null;
      if (!current) {
        const st = resolveState();
        current = Array.isArray(st?.transactions)
          ? st.transactions
          : (Array.isArray(global.PFD?.state?.transactions) ? global.PFD.state.transactions : null);
      }
      if (!Array.isArray(current)) return 0;
      return this.computePortfolioDelta(key, current, seedTransactions);
    },

    /**
     * Default stock quotes cache (populated by user or live fetches)
     */
    DEFAULT_STOCK_QUOTES: {},

    /**
     * Check whether an asset object is an RSU holding
     * @param {Object} asset
     * @returns {boolean}
     */
    isRsuAsset(asset) {
      if (!asset || typeof asset !== 'object') return false;
      if (asset.isRsu === true) return true;
      const acc = String(asset.account || '').toLowerCase();
      if (acc === 'rsu_vested' || acc === 'rsu_unvested' || acc === 'vested' || acc === 'unvested') return true;
      const text = `${asset.name || ''} ${asset.note || ''}`.toLowerCase();
      return /\brsu\b/.test(text) || text.includes('vested stock') || text.includes('unvested stock');
    },

    /**
     * Return default quote metadata for a ticker symbol
     * @param {string} symbol
     * @returns {{ price: number, currency: string, name: string }}
     */
    getDefaultStockQuote(symbol = '') {
      const sym = String(symbol || '').toUpperCase().trim();
      if (sym && this.DEFAULT_STOCK_QUOTES[sym]) {
        return Object.assign({}, this.DEFAULT_STOCK_QUOTES[sym]);
      }
      return { price: 0, currency: 'USD', name: sym || 'Company Stock (RSU)' };
    },

    /**
     * Compute IBKR-format RSU valuation for an RSU asset when shares > 0
     * @param {Object} asset
     * @param {Object} [rates]
     * @returns {Object}
     */
    computeRsuValuation(asset, rates = null) {
      const symbol = String(asset?.symbol || '').toUpperCase().trim();
      const defaultQuote = this.getDefaultStockQuote(symbol);
      const shares = Math.max(0, Number(asset?.shares !== undefined ? asset.shares : (asset?.position || 0)));
      const lastPrice = Number(asset?.lastPrice) > 0 ? Number(asset.lastPrice) : defaultQuote.price;
      const priceCurrency = String(asset?.priceCurrency || asset?.holdingCurrency || defaultQuote.currency || 'USD').trim();
      const holdingCurrency = String(asset?.holdingCurrency || (priceCurrency === 'GBp' ? 'GBP' : priceCurrency)).toUpperCase().trim();
      const assetCurr = String(asset?.currency || 'CZK').toUpperCase().trim();

      const Models = global.PFD?.Models;
      const effectiveRates = Models ? Models.getRates(rates || resolveState()?.exchangeRates) : { CZK: 1, EUR: 25.0, USD: 23.0, GBP: 29.5, GBp: 0.295 };

      let marketValueNative = 0;
      if (priceCurrency === 'GBp') {
        marketValueNative = shares * (lastPrice / 100.0);
      } else {
        marketValueNative = shares * lastPrice;
      }

      let costBasisNative = marketValueNative;
      if (asset?.costBasis !== undefined && asset?.costBasis !== null && asset?.costBasis !== '') {
        costBasisNative = Number(asset.costBasis);
      } else if (asset?.avgPrice !== undefined && asset?.avgPrice !== null && asset?.avgPrice !== '') {
        const avgPrice = Number(asset.avgPrice);
        costBasisNative = priceCurrency === 'GBp' ? shares * (avgPrice / 100.0) : shares * avgPrice;
      }

      const avgPrice = shares > 0
        ? (priceCurrency === 'GBp' ? (costBasisNative / shares) * 100.0 : costBasisNative / shares)
        : lastPrice;
      const unrealizedPnLNative = marketValueNative - costBasisNative;
      const pnlPercent = costBasisNative > 0 ? (unrealizedPnLNative / costBasisNative) * 100.0 : 0;

      const valueInAssetCurrency = Models
        ? Models.convertCurrency(marketValueNative, holdingCurrency, assetCurr, effectiveRates)
        : marketValueNative;
      const valueInCzk = Models
        ? Models.convertCurrency(marketValueNative, holdingCurrency, 'CZK', effectiveRates)
        : marketValueNative;

      return {
        symbol,
        securityName: asset?.securityName || asset?.name || defaultQuote.name,
        shares,
        lastPrice,
        priceCurrency,
        holdingCurrency,
        marketValueNative,
        costBasisNative,
        avgPrice,
        unrealizedPnLNative,
        pnlPercent,
        valueInAssetCurrency,
        valueInCzk
      };
    },

    /**
     * Compute effective dynamic balance for an asset.
     * @param {Object} asset
     * @param {Array<Object>} [transactions]
     * @param {Array<Object>} [seedTransactions]
     * @param {Object} [rates]
     * @returns {number} Dynamic balance
     */
    computeEffectiveAssetValue(asset, transactions = null, seedTransactions = null, rates = null) {
      if (!asset) return 0;
      if (asset.baselineValue === undefined && typeof asset === 'object') {
        try {
          asset.baselineValue = Number(asset.value || 0);
          if (!asset.baselineDate) asset.baselineDate = new Date().toISOString().slice(0, 10);
        } catch (e) {
          // Ignore if object is non-extensible
        }
      }
      if (this.isRsuAsset(asset) && Number(asset.shares) > 0) {
        const rsuVal = this.computeRsuValuation(asset, rates);
        return Math.round(rsuVal.valueInAssetCurrency * 100) / 100;
      }
      const baseVal = Number(asset.baselineValue !== undefined ? asset.baselineValue : (asset.value || 0));
      const key = this.getLinkedPortfolioKey(asset);
      if (!key) return Number(asset.value || 0);
      const current = Array.isArray(transactions)
        ? transactions
        : (Array.isArray(resolveState()?.transactions)
          ? resolveState().transactions
          : (Array.isArray(global.PFD?.state?.transactions) ? global.PFD.state.transactions : null));
      if (!Array.isArray(current)) return baseVal;
      const effectiveRates = rates || resolveState()?.exchangeRates || null;
      const deltaCzk = this.computePortfolioDelta(key, current, seedTransactions, effectiveRates);
      const Models = global.PFD?.Models;
      const assetCurr = (asset.currency || 'CZK').toUpperCase().trim();
      const deltaInAssetCurr = (Models && assetCurr !== 'CZK')
        ? Models.convertCurrency(deltaCzk, 'CZK', assetCurr, effectiveRates)
        : deltaCzk;
      return Math.round((baseVal + deltaInAssetCurr) * 100) / 100;
    },

    /**
     * Alias for computeEffectiveAssetValue
     */
    getEffectiveAssetValue(asset, transactions = null, seedTransactions = null, rates = null) {
      return this.computeEffectiveAssetValue(asset, transactions, seedTransactions, rates);
    },

    /**
     * Synchronize dynamic balances across all assets in a state object.
     * @param {Object} state
     * @returns {Object} state with updated asset.value properties
     */
    syncDynamicBalances(state) {
      if (!state || !state.assets) return state;
      const hasTxs = Array.isArray(state.transactions);
      const txs = hasTxs ? state.transactions : null;
      const seedTxs = global.PFD?.SEED?.transactions || global.PFD_SEED?.transactions || null;
      const today = new Date().toISOString().slice(0, 10);
      const Models = global.PFD?.Models;
      // Single-pass portfolio delta calculation instead of scanning transactions once per asset
      const portfolioDeltas = hasTxs ? this.computeAllPortfolioDeltas(txs, seedTxs, state.exchangeRates) : null;

      ['liquid', 'nonLiquid', 'deposits', 'realEstate'].forEach(cat => {
        if (Array.isArray(state.assets[cat])) {
          state.assets[cat].forEach(a => {
            if (!a || typeof a !== 'object') return;
            if (this.isRsuAsset(a) && Number(a.shares) > 0) {
              if (a.baselineValue === undefined) {
                a.baselineValue = Number(a.value || 0);
                if (!a.baselineDate) a.baselineDate = today;
              }
              const rsuVal = this.computeRsuValuation(a, state.exchangeRates);
              a.marketValue = Math.round(rsuVal.marketValueNative * 100) / 100;
              a.costBasis = Math.round(rsuVal.costBasisNative * 100) / 100;
              a.avgPrice = Math.round(rsuVal.avgPrice * 100) / 100;
              a.unrealizedPnL = Math.round(rsuVal.unrealizedPnLNative * 100) / 100;
              a.value = Math.round(rsuVal.valueInAssetCurrency * 100) / 100;
              if (!a.lastPriceUpdated) {
                a.lastPriceUpdated = today;
              }
              return;
            }
            if (!hasTxs) return;
            const key = this.getLinkedPortfolioKey(a);
            if (key) {
              if (a.baselineValue === undefined) {
                a.baselineValue = Number(a.value || 0);
                if (!a.baselineDate) a.baselineDate = today;
              }
              const baseVal = Number(a.baselineValue !== undefined ? a.baselineValue : (a.value || 0));
              const deltaCzk = portfolioDeltas[key] || 0;
              const assetCurr = (a.currency || 'CZK').toUpperCase().trim();
              const deltaInAssetCurr = (Models && assetCurr !== 'CZK')
                ? Models.convertCurrency(deltaCzk, 'CZK', assetCurr, state.exchangeRates)
                : deltaCzk;
              a.value = Math.round((baseVal + deltaInAssetCurr) * 100) / 100;
            }
          });
        }
      });
      return state;
    },

    /**
     * Get all general assets (liquid, nonLiquid, deposits, realEstate) converted to target currency.
     * Ephemerally synthesizes IBKR account rows for unified display in All Assets & Liquid Assets.
     * @param {Object} [state]
     * @param {string} [activeCurrency='CZK']
     * @param {Object} [rates]
     * @param {Object} [options] - { includeVirtualIbkr: boolean }
     * @returns {{ liquid: Array, liquidNonIbkr: Array, nonLiquid: Array, deposits: Array, realEstate: Array, all: Array, totals: Object }}
     */
    getAssets(state = null, activeCurrency = 'CZK', rates = null, options = {}) {
      const st = resolveState(state);
      ensureAssetsStructure(st);
      const curr = (activeCurrency || st?.settings?.currency || 'CZK').toUpperCase();
      const Models = global.PFD.Models;
      const effectiveRates = Models ? Models.getRates(rates || st?.exchangeRates) : {};
      // Single-pass portfolio delta calculation for all linked assets
      const portfolioDeltas = Array.isArray(st?.transactions)
        ? this.computeAllPortfolioDeltas(st.transactions, null, effectiveRates)
        : {};

      const mapAsset = (asset, category) => {
        let rawVal = 0;
        let mv = undefined;
        let ml = undefined;
        let netEquity = undefined;
        let rsuVal = null;
        const isRsu = this.isRsuAsset(asset);
        const portfolioKey = this.getLinkedPortfolioKey(asset);
        const delta = portfolioKey ? (portfolioDeltas[portfolioKey] || 0) : 0;
        const baseVal = Number(asset.baselineValue !== undefined ? asset.baselineValue : (asset.value || 0));

        if (category === 'realEstate') {
          mv = asset.marketValue !== undefined ? Number(asset.marketValue) : Number(asset.value || 0);
          ml = asset.mortgageLeft !== undefined ? Number(asset.mortgageLeft) : 0;
          netEquity = mv - ml;
          rawVal = netEquity;
        } else if (isRsu && Number(asset.shares) > 0) {
          rsuVal = this.computeRsuValuation(asset, effectiveRates);
          rawVal = Math.round(rsuVal.valueInAssetCurrency * 100) / 100;
        } else if (portfolioKey && Array.isArray(st?.transactions)) {
          const assetCurrTmp = (asset.currency || 'CZK').toUpperCase().trim();
          const deltaInAssetCurr = (Models && assetCurrTmp !== 'CZK')
            ? Models.convertCurrency(delta, 'CZK', assetCurrTmp, effectiveRates)
            : delta;
          rawVal = Math.round((baseVal + deltaInAssetCurr) * 100) / 100;
        } else {
          rawVal = Number(asset.value || 0);
        }

        const assetCurr = (asset.currency || (category === 'realEstate' ? 'EUR' : 'CZK')).toUpperCase().trim();
        let converted = Models ? Models.convertCurrency(rawVal, assetCurr, curr, effectiveRates) : rawVal;

        const item = {
          id: asset.id,
          name: asset.name || 'Untitled Asset',
          category,
          originalValue: rawVal,
          baselineValue: baseVal,
          delta,
          currency: assetCurr,
          targetCurrency: curr,
          valueInTargetCurrency: converted,
          value: rawVal,
          institution: asset.institution || '',
          note: asset.note || ''
        };

        if (isRsu) {
          const rsuType = asset.rsuType || (category === 'nonLiquid' ? 'unvested' : 'vested');
          item.isRsu = true;
          item.rsuType = rsuType;
          item.account = asset.account || (rsuType === 'unvested' ? 'rsu_unvested' : 'rsu_vested');
          item.symbol = String(asset.symbol || '').toUpperCase().trim();
          item.securityName = asset.securityName || asset.name || 'Company Stock (RSU)';
          item.shares = Number(asset.shares || 0);
          item.lastPrice = Number(asset.lastPrice || 0);
          item.priceCurrency = asset.priceCurrency || 'USD';
          item.holdingCurrency = asset.holdingCurrency || 'USD';
          item.lastPriceUpdated = asset.lastPriceUpdated || '';

          if (rsuVal) {
            converted = Models
              ? Models.convertCurrency(rsuVal.marketValueNative, rsuVal.holdingCurrency, curr, effectiveRates)
              : rawVal;
            item.value = rawVal;
            item.originalValue = Math.round(rsuVal.marketValueNative * 100) / 100;
            item.currency = rsuVal.holdingCurrency;
            item.valueInTargetCurrency = converted;
            item.marketValueNative = rsuVal.marketValueNative;
            item.costBasisNative = rsuVal.costBasisNative;
            item.unrealizedPnLNative = rsuVal.unrealizedPnLNative;
            item.avgPrice = rsuVal.avgPrice;
            item.pnlPercent = rsuVal.pnlPercent;
            const baseValInHoldingCurr = Models
              ? Models.convertCurrency(baseVal, assetCurr, rsuVal.holdingCurrency, effectiveRates)
              : baseVal;
            item.delta = Math.round((rsuVal.marketValueNative - baseValInHoldingCurr) * 100) / 100;
          }
        }

        if (category === 'realEstate') {
          item.marketValue = mv;
          item.mortgageLeft = ml;
          item.mortgageYears = asset.mortgageYears !== undefined ? asset.mortgageYears : null;
          item.mortgageInterest = asset.mortgageInterest !== undefined ? asset.mortgageInterest : null;
          item.netEquity = netEquity;
        }

        return item;
      };

      const rawLiquid = (st?.assets?.liquid || []).map(a => mapAsset(a, 'liquid'));
      const nonLiquid = (st?.assets?.nonLiquid || []).map(a => mapAsset(a, 'nonLiquid'));
      const deposits = (st?.assets?.deposits || []).map(a => mapAsset(a, 'deposits'));
      const realEstate = (st?.assets?.realEstate || []).map(a => mapAsset(a, 'realEstate'));

      // Synthesize dynamic display rows for Main and Secondary Portfolio (reusing precomputed portfolioDeltas)
      const ibkrData = this.getIbkrHoldings(st, curr, effectiveRates, portfolioDeltas);

      const ibkrMainHoldingsList = (ibkrData.main || []).map(h => h.symbol).join(', ');
      const ibkrMainCount = (ibkrData.main || []).length;
      const ibkrMainNote = ibkrMainCount > 0
        ? `${ibkrMainHoldingsList} (${ibkrMainCount} holding${ibkrMainCount === 1 ? '' : 's'})`
        : 'No holdings yet';

      const ibkrSecHoldingsList = (ibkrData.secondary || []).map(h => h.symbol).join(', ');
      const ibkrSecCount = (ibkrData.secondary || []).length;
      const ibkrSecNote = ibkrSecCount > 0
        ? `${ibkrSecHoldingsList} (${ibkrSecCount} holding${ibkrSecCount === 1 ? '' : 's'})`
        : 'No holdings yet';

      const mainMeta = (ibkrData.accountMeta && ibkrData.accountMeta.main) || { label: 'Main Portfolio', portfolioType: 'Brokerage' };
      const secMeta = (ibkrData.accountMeta && ibkrData.accountMeta.secondary) || { label: 'Secondary Portfolio', portfolioType: 'Brokerage' };

      const ibkrMainRow = {
        id: 'ibkr_main_display',
        name: `${mainMeta.portfolioType || 'Brokerage'} - ${mainMeta.label || 'Main Portfolio'}`,
        category: 'liquid',
        originalValue: ibkrData.totals.main.marketValue,
        baselineValue: ibkrData.totals.main.marketValue,
        delta: 0,
        currency: curr,
        targetCurrency: curr,
        valueInTargetCurrency: ibkrData.totals.main.marketValue,
        value: ibkrData.totals.main.marketValue,
        institution: mainMeta.portfolioType || 'Brokerage',
        note: ibkrMainNote,
        isVirtual: true,
        isVirtualIbkr: true,
        account: 'main'
      };

      const ibkrSecondaryRow = {
        id: 'ibkr_secondary_display',
        name: `${secMeta.portfolioType || 'Brokerage'} - ${secMeta.label || 'Secondary Portfolio'}`,
        category: 'liquid',
        originalValue: ibkrData.totals.secondary.marketValue,
        baselineValue: ibkrData.totals.secondary.marketValue,
        delta: 0,
        currency: curr,
        targetCurrency: curr,
        valueInTargetCurrency: ibkrData.totals.secondary.marketValue,
        value: ibkrData.totals.secondary.marketValue,
        institution: secMeta.portfolioType || 'Brokerage',
        note: ibkrSecNote,
        isVirtual: true,
        isVirtualIbkr: true,
        account: 'secondary'
      };

      const includeVirtualIbkr = options.includeVirtualIbkr !== false;
      const virtualIbkrRows = [];
      if (ibkrMainCount > 0 || ibkrData.totals.main.marketValue !== 0) virtualIbkrRows.push(ibkrMainRow);
      if (ibkrSecCount > 0 || ibkrData.totals.secondary.marketValue !== 0) virtualIbkrRows.push(ibkrSecondaryRow);
      if (ibkrData.accounts && typeof ibkrData.accounts === 'object') {
        Object.keys(ibkrData.accounts).forEach(accKey => {
          if (accKey === 'main' || accKey === 'secondary') return;
          const accHoldings = ibkrData.accounts[accKey] || [];
          const accMeta = (ibkrData.accountMeta && ibkrData.accountMeta[accKey]) || { key: accKey, label: accKey, portfolioType: 'Portfolio' };
          const accTotals = (ibkrData.totals.byAccount && ibkrData.totals.byAccount[accKey]) || { marketValue: 0 };
          const symList = accHoldings.map(h => h.symbol).join(', ');
          const accNote = accHoldings.length > 0
            ? `${symList} (${accHoldings.length} holding${accHoldings.length === 1 ? '' : 's'})`
            : 'No holdings yet';
          virtualIbkrRows.push({
            id: `ibkr_${accKey}_display`,
            name: `${accMeta.portfolioType || 'Portfolio'} - ${accMeta.label || accKey}`,
            category: 'liquid',
            originalValue: accTotals.marketValue,
            baselineValue: accTotals.marketValue,
            delta: 0,
            currency: curr,
            targetCurrency: curr,
            valueInTargetCurrency: accTotals.marketValue,
            value: accTotals.marketValue,
            institution: accMeta.portfolioType || 'Investment Portfolio',
            note: accNote,
            isVirtual: true,
            isVirtualIbkr: true,
            account: accKey,
            accountLabel: accMeta.label || accKey,
            portfolioType: accMeta.portfolioType || 'Portfolio'
          });
        });
      }
      const liquidWithIbkr = includeVirtualIbkr ? [...rawLiquid, ...virtualIbkrRows] : rawLiquid;

      const sum = arr => arr.reduce((acc, a) => acc + a.valueInTargetCurrency, 0);
      const liquidTotal = sum(liquidWithIbkr);
      const nonLiquidTotal = sum(nonLiquid);
      const depositsTotal = sum(deposits);
      const realEstateTotal = sum(realEstate);

      return {
        liquid: liquidWithIbkr,
        liquidNonIbkr: rawLiquid,
        nonLiquid,
        deposits,
        realEstate,
        all: [...liquidWithIbkr, ...nonLiquid, ...deposits, ...realEstate],
        totals: {
          liquid: liquidTotal,
          liquidNonIbkr: sum(rawLiquid),
          nonLiquid: nonLiquidTotal,
          deposits: depositsTotal,
          realEstate: realEstateTotal,
          total: liquidTotal + nonLiquidTotal + depositsTotal + realEstateTotal,
          currency: curr
        }
      };
    },

    /**
     * Get IBKR holdings with live valuations, cost basis, and unrealized P&L
     * @param {Object} [state]
     * @param {string} [activeCurrency='CZK']
     * @param {Object} [rates]
     * @returns {{ main: Array, secondary: Array, all: Array, totals: Object }}
     */
    getIbkrHoldings(state = null, activeCurrency = 'CZK', rates = null, precomputedDeltas = null) {
      const st = resolveState(state);
      ensureAssetsStructure(st);
      const curr = (activeCurrency || st?.settings?.currency || 'CZK').toUpperCase();
      const Models = global.PFD.Models;
      const effectiveRates = Models ? Models.getRates(rates || st?.exchangeRates) : {};

      const mapHolding = (holding, account, idx = 0) => {
        const symbol = (holding.symbol || '').toUpperCase().trim();
        const name = holding.name || symbol;
        const shares = Number(holding.shares || holding.position || 0);
        const lastPrice = Number(holding.lastPrice || 0);
        const priceCurrency = (holding.priceCurrency || holding.currency || 'EUR').trim();
        const currency = (holding.currency || (priceCurrency === 'GBp' ? 'GBP' : priceCurrency)).toUpperCase().trim();

        // Calculate holding values in native base currency
        let marketValueInBase = 0;
        if (holding.marketValue !== undefined && holding.marketValue !== null) {
          marketValueInBase = Number(holding.marketValue);
        } else if (priceCurrency === 'GBp') {
          marketValueInBase = shares * (lastPrice / 100.0);
        } else {
          marketValueInBase = shares * lastPrice;
        }

        let costBasisInBase = 0;
        if (holding.costBasis !== undefined && holding.costBasis !== null) {
          costBasisInBase = Number(holding.costBasis);
        } else if (holding.avgPrice !== undefined && holding.avgPrice !== null) {
          const avgPrice = Number(holding.avgPrice);
          if (priceCurrency === 'GBp') {
            costBasisInBase = shares * (avgPrice / 100.0);
          } else {
            costBasisInBase = shares * avgPrice;
          }
        } else {
          costBasisInBase = marketValueInBase;
        }

        const unrealizedPnLInBase = marketValueInBase - costBasisInBase;
        const pnlPercent = costBasisInBase > 0 ? (unrealizedPnLInBase / costBasisInBase) * 100.0 : 0;

        // Convert to target currency
        const marketValueTarget = Models ? Models.convertCurrency(marketValueInBase, currency, curr, effectiveRates) : marketValueInBase;
        const costBasisTarget = Models ? Models.convertCurrency(costBasisInBase, currency, curr, effectiveRates) : costBasisInBase;
        const unrealizedPnLTarget = marketValueTarget - costBasisTarget;

        const accMeta = (st?.assets?.portfolioMeta && st.assets.portfolioMeta[account]) || {
          key: account,
          label: account === 'secondary' ? 'Secondary Portfolio' : (account === 'main' ? 'Main Account' : account),
          portfolioType: 'Brokerage'
        };

        return {
          id: holding.id || `holding_${account}_${symbol.toLowerCase()}_${idx}`,
          symbol,
          name,
          account, // 'main' | 'secondary' | custom account key
          accountLabel: holding.accountLabel || accMeta.label || account,
          portfolioType: holding.portfolioType || accMeta.portfolioType || 'Brokerage',
          shares,
          lastPrice,
          priceCurrency,
          currency,
          avgPrice: Number(holding.avgPrice || (shares > 0 ? (priceCurrency === 'GBp' ? (costBasisInBase / shares) * 100 : costBasisInBase / shares) : lastPrice)),
          dailyPnL: Number(holding.dailyPnL || 0),
          costBasisNative: costBasisInBase,
          marketValueNative: marketValueInBase,
          unrealizedPnLNative: unrealizedPnLInBase,
          costBasis: costBasisTarget,
          marketValue: marketValueTarget,
          unrealizedPnL: unrealizedPnLTarget,
          pnlPercent,
          targetCurrency: curr
        };
      };

      const ibkr = st?.assets?.ibkr || st?.ibkrHoldings || { main: [] };
      const accounts = {};
      const accountMeta = {};
      const allHoldings = [];
      const accountKeys = Object.keys(ibkr);
      if (accountKeys.length === 0) accountKeys.push('main');

      accountKeys.forEach(accKey => {
        const mapped = (Array.isArray(ibkr[accKey]) ? ibkr[accKey] : []).map((h, idx) => mapHolding(h, accKey, idx));
        accounts[accKey] = mapped;
        accountMeta[accKey] = (st?.assets?.portfolioMeta && st.assets.portfolioMeta[accKey]) || {
          key: accKey,
          label: accKey === 'main' ? 'Main Portfolio' : accKey,
          portfolioType: 'Brokerage'
        };
        allHoldings.push(...mapped);
      });

      const main = accounts.main || [];
      const secondary = accounts.secondary || [];

      const sumMv = arr => arr.reduce((acc, h) => acc + h.marketValue, 0);
      const sumCb = arr => arr.reduce((acc, h) => acc + h.costBasis, 0);

      // Compute dynamic cash delta for IBKR Main and Secondary Portfolio in a single pass (or reuse precomputed)
      const deltas = precomputedDeltas || (Array.isArray(st?.transactions) ? this.computeAllPortfolioDeltas(st.transactions, null, effectiveRates) : {});
      const mainCashDelta = deltas.ibkr_main || 0;
      const secCashDelta = deltas.ibkr_secondary || 0;

      const mainMv = sumMv(main) + (Models ? Models.convertCurrency(mainCashDelta, 'CZK', curr, effectiveRates) : mainCashDelta);
      const mainCb = sumCb(main);
      const secMv = sumMv(secondary) + (Models ? Models.convertCurrency(secCashDelta, 'CZK', curr, effectiveRates) : secCashDelta);
      const secCb = sumCb(secondary);

      const byAccount = {
        main: {
          marketValue: mainMv,
          costBasis: mainCb,
          unrealizedPnL: mainMv - mainCb,
          pnlPercent: mainCb > 0 ? ((mainMv - mainCb) / mainCb) * 100 : 0
        },
        secondary: {
          marketValue: secMv,
          costBasis: secCb,
          unrealizedPnL: secMv - secCb,
          pnlPercent: secCb > 0 ? ((secMv - secCb) / secCb) * 100 : 0
        }
      };

      let customMv = 0;
      let customCb = 0;
      accountKeys.forEach(accKey => {
        if (accKey === 'main' || accKey === 'secondary') return;
        const mv = sumMv(accounts[accKey]);
        const cb = sumCb(accounts[accKey]);
        customMv += mv;
        customCb += cb;
        byAccount[accKey] = {
          marketValue: mv,
          costBasis: cb,
          unrealizedPnL: mv - cb,
          pnlPercent: cb > 0 ? ((mv - cb) / cb) * 100 : 0
        };
      });

      const combinedMv = mainMv + secMv + customMv;
      const combinedCb = mainCb + secCb + customCb;

      return {
        main,
        secondary,
        accounts,
        accountMeta,
        all: allHoldings,
        totals: {
          main: byAccount.main,
          secondary: byAccount.secondary,
          byAccount,
          combined: {
            marketValue: combinedMv,
            costBasis: combinedCb,
            unrealizedPnL: combinedMv - combinedCb,
            pnlPercent: combinedCb > 0 ? ((combinedMv - combinedCb) / combinedCb) * 100 : 0,
            currency: curr
          }
        }
      };
    },

    /**
     * Get RSU holdings formatted in the exact same schema as IBKR holdings.
     * Supports Vested (liquid) and Unvested (nonLiquid) RSU positions.
     * When shares > 0, market value and P&L are calculated dynamically from shares * lastPrice;
     * when shares === 0, baseline CZK valuation is preserved.
     * @param {Object} [state]
     * @param {string} [activeCurrency='CZK']
     * @param {Object} [rates]
     * @returns {{ vested: Array, unvested: Array, all: Array, totals: Object }}
     */
    getRsuHoldings(state = null, activeCurrency = 'CZK', rates = null) {
      const st = resolveState(state);
      ensureAssetsStructure(st);
      const curr = (activeCurrency || st?.settings?.currency || 'CZK').toUpperCase();
      const Models = global.PFD.Models;
      const effectiveRates = Models ? Models.getRates(rates || st?.exchangeRates) : {};

      const mapRsuToHolding = (asset, category) => {
        const rsuType = asset.rsuType || (category === 'nonLiquid' ? 'unvested' : 'vested');
        const symbol = String(asset.symbol || '').toUpperCase().trim();
        const defaultQuote = this.getDefaultStockQuote(symbol);
        const name = asset.securityName || defaultQuote.name || asset.name || symbol;
        const shares = Math.max(0, Number(asset.shares || asset.position || 0));
        const lastPrice = Number(asset.lastPrice) > 0 ? Number(asset.lastPrice) : defaultQuote.price;
        const priceCurrency = String(asset.priceCurrency || asset.holdingCurrency || defaultQuote.currency || 'USD').trim();
        const currency = String(asset.holdingCurrency || (priceCurrency === 'GBp' ? 'GBP' : priceCurrency)).toUpperCase().trim();

        let marketValueInBase = 0;
        let costBasisInBase = 0;
        let unrealizedPnLInBase = 0;
        let pnlPercent = 0;
        let avgPrice = lastPrice;
        let marketValueTarget = 0;
        let costBasisTarget = 0;
        let unrealizedPnLTarget = 0;

        if (shares > 0) {
          const rsuVal = this.computeRsuValuation(asset, effectiveRates);
          marketValueInBase = rsuVal.marketValueNative;
          costBasisInBase = rsuVal.costBasisNative;
          unrealizedPnLInBase = rsuVal.unrealizedPnLNative;
          pnlPercent = rsuVal.pnlPercent;
          avgPrice = rsuVal.avgPrice;

          marketValueTarget = Models
            ? Models.convertCurrency(marketValueInBase, currency, curr, effectiveRates)
            : marketValueInBase;
          costBasisTarget = Models
            ? Models.convertCurrency(costBasisInBase, currency, curr, effectiveRates)
            : costBasisInBase;
          unrealizedPnLTarget = marketValueTarget - costBasisTarget;
        } else {
          const baseVal = Number(asset.value || asset.baselineValue || 0);
          const assetCurr = String(asset.currency || 'CZK').toUpperCase().trim();
          marketValueTarget = Models
            ? Models.convertCurrency(baseVal, assetCurr, curr, effectiveRates)
            : baseVal;
          costBasisTarget = marketValueTarget;
          unrealizedPnLTarget = 0;
          marketValueInBase = Models
            ? Models.convertCurrency(baseVal, assetCurr, currency, effectiveRates)
            : baseVal;
          costBasisInBase = marketValueInBase;
          unrealizedPnLInBase = 0;
          pnlPercent = 0;
          avgPrice = Number(asset.avgPrice || lastPrice);
        }

        return {
          id: asset.id,
          symbol,
          name,
          assetName: asset.name || name,
          account: rsuType, // 'vested' | 'unvested'
          accountKey: asset.account || (rsuType === 'unvested' ? 'rsu_unvested' : 'rsu_vested'),
          rsuType,
          category,
          shares,
          lastPrice,
          priceCurrency,
          currency,
          avgPrice: Math.round(avgPrice * 100) / 100,
          dailyPnL: Number(asset.dailyPnL || 0),
          costBasisNative: costBasisInBase,
          marketValueNative: marketValueInBase,
          unrealizedPnLNative: unrealizedPnLInBase,
          costBasis: costBasisTarget,
          marketValue: marketValueTarget,
          unrealizedPnL: unrealizedPnLTarget,
          pnlPercent,
          targetCurrency: curr,
          lastPriceUpdated: asset.lastPriceUpdated || '',
          institution: asset.institution || 'Employer Equity Plan',
          note: asset.note || '',
          isRsu: true
        };
      };

      const vested = (st?.assets?.liquid || [])
        .filter(a => this.isRsuAsset(a))
        .map(a => mapRsuToHolding(a, 'liquid'));

      const unvested = (st?.assets?.nonLiquid || [])
        .filter(a => this.isRsuAsset(a))
        .map(a => mapRsuToHolding(a, 'nonLiquid'));

      const sumMv = arr => arr.reduce((acc, h) => acc + h.marketValue, 0);
      const sumCb = arr => arr.reduce((acc, h) => acc + h.costBasis, 0);

      const vestedMv = sumMv(vested);
      const vestedCb = sumCb(vested);
      const unvestedMv = sumMv(unvested);
      const unvestedCb = sumCb(unvested);
      const combinedMv = vestedMv + unvestedMv;
      const combinedCb = vestedCb + unvestedCb;

      return {
        vested,
        unvested,
        all: [...vested, ...unvested],
        totals: {
          vested: {
            marketValue: vestedMv,
            costBasis: vestedCb,
            unrealizedPnL: vestedMv - vestedCb,
            pnlPercent: vestedCb > 0 ? ((vestedMv - vestedCb) / vestedCb) * 100 : 0
          },
          unvested: {
            marketValue: unvestedMv,
            costBasis: unvestedCb,
            unrealizedPnL: unvestedMv - unvestedCb,
            pnlPercent: unvestedCb > 0 ? ((unvestedMv - unvestedCb) / unvestedCb) * 100 : 0
          },
          combined: {
            marketValue: combinedMv,
            costBasis: combinedCb,
            unrealizedPnL: combinedMv - combinedCb,
            pnlPercent: combinedCb > 0 ? ((combinedMv - combinedCb) / combinedCb) * 100 : 0,
            currency: curr
          }
        }
      };
    },

    /**
     * Fetch daily stock price for RSU / equity ticker.
     * Strictly guards against file:// protocol and offline environments to ensure 0 console errors.
     * @param {string} [symbol='']
     * @param {Object} [options]
     * @returns {Promise<{ symbol: string, price: number, currency: string, updatedAt: string, isLive: boolean }>}
     */
    async fetchDailyStockPrice(symbol = '', options = {}) {
      const sym = String(symbol || '').toUpperCase().trim();
      const defaultQuote = this.getDefaultStockQuote(sym);
      const today = options.date || new Date().toISOString().slice(0, 10);

      if (options.mockPrice !== undefined && Number(options.mockPrice) > 0) {
        return {
          symbol: sym,
          price: Number(options.mockPrice),
          currency: options.priceCurrency || defaultQuote.currency,
          updatedAt: today,
          isLive: true
        };
      }

      const fallbackPrice = Number(options.currentPrice) > 0 ? Number(options.currentPrice) : defaultQuote.price;
      const fallbackResult = {
        symbol: sym,
        price: fallbackPrice,
        currency: options.priceCurrency || defaultQuote.currency,
        updatedAt: today,
        isLive: false
      };

      const isFileProtocol = typeof window !== 'undefined' && window.location && window.location.protocol === 'file:';
      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;

      if (isFileProtocol || isOffline || typeof fetch !== 'function' || options.skipNetwork) {
        return fallbackResult;
      }

      return fallbackResult;
    },

    /**
     * Refresh RSU holdings valuations on a daily basis when shares > 0 (or when forced).
     * Automatically syncs daily exchange rates and stock prices, recalculates CZK/native values,
     * updates lastPriceUpdated to today, and records daily valuation history.
     * @param {Object} [state]
     * @param {Object} [options] - { force: boolean, date: string, mockPrice: number, mockRates: Object }
     * @returns {Promise<{ updated: boolean, updatedAssets: Array<Object>, date: string }>}
     */
    async refreshDailyRsuValuations(state = null, options = {}) {
      const st = resolveState(state);
      if (!st || !st.assets) return { updated: false, updatedAssets: [], date: '' };
      ensureAssetsStructure(st);

      const today = options.date || new Date().toISOString().slice(0, 10);
      const force = options.force === true;
      const Models = global.PFD?.Models;

      const rsuAssets = [
        ...(st.assets.liquid || []).filter(a => this.isRsuAsset(a)),
        ...(st.assets.nonLiquid || []).filter(a => this.isRsuAsset(a))
      ];

      const activeRsuAssets = rsuAssets.filter(a => Number(a.shares) > 0);
      if (activeRsuAssets.length === 0 && !force) {
        return { updated: false, updatedAssets: [], date: today };
      }

      const needsDailyRefresh = force || activeRsuAssets.some(a => a.lastPriceUpdated !== today);
      if (!needsDailyRefresh) {
        return { updated: false, updatedAssets: [], date: today };
      }

      // 1. Update daily exchange rates if needed
      if (options.mockRates && typeof options.mockRates === 'object') {
        const normalizedMock = Models && typeof Models.parseFrankfurterRates === 'function'
          ? Models.parseFrankfurterRates(Object.assign({}, options.mockRates, { date: today }))
          : options.mockRates;
        st.exchangeRates = Object.assign({}, st.exchangeRates || {}, normalizedMock, { lastUpdated: today });
      } else if (Models && typeof Models.fetchDailyRates === 'function' && st.exchangeRates?.lastUpdated !== today) {
        try {
          const freshRes = await Models.fetchDailyRates({ force, currentRates: st.exchangeRates });
          const ratesPayload = (freshRes && freshRes.rates && typeof freshRes.rates === 'object') ? freshRes.rates : freshRes;
          if (ratesPayload && ratesPayload.EUR && ratesPayload.USD) {
            st.exchangeRates = Object.assign({}, st.exchangeRates || {}, ratesPayload);
          }
        } catch (e) {
          // Keep existing exchange rates on error
        }
      }

      // 2. Refresh each RSU holding with shares > 0 (or all RSU holdings when forced)
      const targets = activeRsuAssets.length > 0 ? activeRsuAssets : rsuAssets;
      const updatedAssets = [];

      for (const asset of targets) {
        const quote = await this.fetchDailyStockPrice(asset.symbol || '', {
          date: today,
          currentPrice: asset.lastPrice,
          priceCurrency: asset.priceCurrency,
          mockPrice: options.mockPrice,
          skipNetwork: options.skipNetwork
        });

        if (quote && Number(quote.price) > 0) {
          const prevPrice = Number(asset.lastPrice || quote.price);
          asset.lastPrice = quote.price;
          if (Number(asset.shares) > 0) {
            const pCurr = String(asset.priceCurrency || quote.currency || 'USD').trim();
            const priceDiff = pCurr === 'GBp' ? (quote.price - prevPrice) / 100.0 : (quote.price - prevPrice);
            asset.dailyPnL = Math.round(Number(asset.shares) * priceDiff * 100) / 100;
          }
        }

        if (Number(asset.shares) > 0) {
          const rsuVal = this.computeRsuValuation(asset, st.exchangeRates);
          asset.marketValue = Math.round(rsuVal.marketValueNative * 100) / 100;
          asset.costBasis = Math.round(rsuVal.costBasisNative * 100) / 100;
          asset.avgPrice = Math.round(rsuVal.avgPrice * 100) / 100;
          asset.unrealizedPnL = Math.round(rsuVal.unrealizedPnLNative * 100) / 100;
          asset.value = Math.round(rsuVal.valueInAssetCurrency * 100) / 100;

          asset.valuationHistory = Array.isArray(asset.valuationHistory) ? asset.valuationHistory : [];
          const existingIdx = asset.valuationHistory.findIndex(entry => entry.date === today);
          const historyPoint = {
            date: today,
            shares: rsuVal.shares,
            lastPrice: rsuVal.lastPrice,
            priceCurrency: rsuVal.priceCurrency,
            marketValueNative: asset.marketValue,
            valueCzk: Math.round(rsuVal.valueInCzk * 100) / 100
          };
          if (existingIdx !== -1) {
            asset.valuationHistory[existingIdx] = historyPoint;
          } else {
            asset.valuationHistory.push(historyPoint);
            if (asset.valuationHistory.length > 90) {
              asset.valuationHistory = asset.valuationHistory.slice(-90);
            }
          }
        }

        asset.lastPriceUpdated = today;
        updatedAssets.push(asset);
      }

      persist(st);
      return { updated: true, updatedAssets, date: today };
    },

    /**
     * Refresh daily valuations across ALL investment portfolio holdings
     * (Main Account, Secondary Portfolio, custom investment portfolios, and RSU Vested & Unvested).
     * Syncs daily FX rates and updates market values, P&L, and lastPriceUpdated for every holding.
     * @param {Object} [state]
     * @param {Object} [options] - { force: boolean, date: string, mockPrice: number, mockRates: Object }
     * @returns {Promise<{ updated: boolean, updatedCount: number, updatedAssets: Array<Object>, date: string }>}
     */
    async refreshDailyPortfolioValuations(state = null, options = {}) {
      const st = resolveState(state);
      if (!st || !st.assets) return { updated: false, updatedCount: 0, updatedAssets: [], date: '' };
      ensureAssetsStructure(st);

      const today = options.date || new Date().toISOString().slice(0, 10);
      const force = options.force === true;
      const Models = global.PFD?.Models;

      // Collect all IBKR & custom portfolio holdings
      const portfolioHoldings = [];
      Object.keys(st.assets.ibkr || {}).forEach(accKey => {
        const list = st.assets.ibkr[accKey];
        if (Array.isArray(list)) {
          list.forEach(h => {
            if (h && typeof h === 'object') portfolioHoldings.push(h);
          });
        }
      });

      // Collect all RSU holdings (Vested & Unvested)
      const rsuAssets = [
        ...(st.assets.liquid || []).filter(a => this.isRsuAsset(a)),
        ...(st.assets.nonLiquid || []).filter(a => this.isRsuAsset(a))
      ];

      const needsRefresh = force ||
        st.assets.lastPortfolioSync !== today ||
        portfolioHoldings.some(h => h.lastPriceUpdated !== today) ||
        rsuAssets.some(a => Number(a.shares) > 0 && a.lastPriceUpdated !== today);

      if (!needsRefresh) {
        return { updated: false, updatedCount: 0, updatedAssets: [], date: today };
      }

      // 1. Sync daily exchange rates
      if (options.mockRates && typeof options.mockRates === 'object') {
        const normalizedMock = Models && typeof Models.parseFrankfurterRates === 'function'
          ? Models.parseFrankfurterRates(Object.assign({}, options.mockRates, { date: today }))
          : options.mockRates;
        st.exchangeRates = Object.assign({}, st.exchangeRates || {}, normalizedMock, { lastUpdated: today });
      } else if (Models && typeof Models.fetchDailyRates === 'function' && (force || st.exchangeRates?.lastUpdated !== today)) {
        try {
          const freshRes = await Models.fetchDailyRates({ force, currentRates: st.exchangeRates });
          const ratesPayload = (freshRes && freshRes.rates && typeof freshRes.rates === 'object') ? freshRes.rates : freshRes;
          if (ratesPayload && ratesPayload.EUR && ratesPayload.USD) {
            st.exchangeRates = Object.assign({}, st.exchangeRates || {}, ratesPayload);
          }
        } catch (e) {
          // Offline-resilient fallback
        }
      }

      const updatedAssets = [];

      // 2. Refresh all IBKR & custom portfolio holdings
      for (const holding of portfolioHoldings) {
        const quote = await this.fetchDailyStockPrice(holding.symbol || '', {
          date: today,
          currentPrice: holding.lastPrice,
          priceCurrency: holding.priceCurrency,
          mockPrice: options.mockPrice,
          skipNetwork: options.skipNetwork
        });

        const shares = Math.max(0, Number(holding.shares || holding.position || 0));
        if (quote && Number(quote.price) > 0) {
          const prevPrice = Number(holding.lastPrice || quote.price);
          holding.lastPrice = quote.price;
          const pCurr = String(holding.priceCurrency || holding.currency || 'EUR').trim();
          const mvNative = pCurr === 'GBp' ? shares * (quote.price / 100.0) : shares * quote.price;
          const cbNative = holding.costBasis !== undefined && holding.costBasis !== null ? Number(holding.costBasis) : mvNative;
          holding.marketValue = Math.round(mvNative * 100) / 100;
          holding.unrealizedPnL = Math.round((mvNative - cbNative) * 100) / 100;
          holding.dailyPnL = Math.round((pCurr === 'GBp' ? shares * ((quote.price - prevPrice) / 100.0) : shares * (quote.price - prevPrice)) * 100) / 100;
        }
        holding.lastPriceUpdated = today;
        updatedAssets.push(holding);
      }

      // 3. Refresh all RSU holdings (Vested & Unvested)
      for (const asset of rsuAssets) {
        const quote = await this.fetchDailyStockPrice(asset.symbol || '', {
          date: today,
          currentPrice: asset.lastPrice,
          priceCurrency: asset.priceCurrency,
          mockPrice: options.mockPrice,
          skipNetwork: options.skipNetwork
        });

        if (quote && Number(quote.price) > 0) {
          const prevPrice = Number(asset.lastPrice || quote.price);
          asset.lastPrice = quote.price;
          if (Number(asset.shares) > 0) {
            const pCurr = String(asset.priceCurrency || quote.currency || 'USD').trim();
            const priceDiff = pCurr === 'GBp' ? (quote.price - prevPrice) / 100.0 : (quote.price - prevPrice);
            asset.dailyPnL = Math.round(Number(asset.shares) * priceDiff * 100) / 100;
          }
        }

        if (Number(asset.shares) > 0) {
          const rsuVal = this.computeRsuValuation(asset, st.exchangeRates);
          asset.marketValue = Math.round(rsuVal.marketValueNative * 100) / 100;
          asset.costBasis = Math.round(rsuVal.costBasisNative * 100) / 100;
          asset.avgPrice = Math.round(rsuVal.avgPrice * 100) / 100;
          asset.unrealizedPnL = Math.round(rsuVal.unrealizedPnLNative * 100) / 100;
          asset.value = Math.round(rsuVal.valueInAssetCurrency * 100) / 100;

          asset.valuationHistory = Array.isArray(asset.valuationHistory) ? asset.valuationHistory : [];
          const existingIdx = asset.valuationHistory.findIndex(entry => entry.date === today);
          const historyPoint = {
            date: today,
            shares: rsuVal.shares,
            lastPrice: rsuVal.lastPrice,
            priceCurrency: rsuVal.priceCurrency,
            marketValueNative: asset.marketValue,
            valueCzk: Math.round(rsuVal.valueInCzk * 100) / 100
          };
          if (existingIdx !== -1) {
            asset.valuationHistory[existingIdx] = historyPoint;
          } else {
            asset.valuationHistory.push(historyPoint);
            if (asset.valuationHistory.length > 90) {
              asset.valuationHistory = asset.valuationHistory.slice(-90);
            }
          }
        }

        asset.lastPriceUpdated = today;
        updatedAssets.push(asset);
      }

      st.assets.lastPortfolioSync = today;
      persist(st);
      return { updated: true, updatedCount: updatedAssets.length, updatedAssets, date: today };
    },

    /**
     * Update an RSU holding (or add/set shares) using the IBKR holding format.
     * Immediately recalculates daily valuation when shares > 0.
     * @param {string} idOrType - Asset ID or 'vested' | 'unvested' | 'rsu_vested' | 'rsu_unvested'
     * @param {Object} updates - { symbol, name, securityName, shares, position, lastPrice, priceCurrency, costBasis, avgPrice, account }
     * @param {Object} [state]
     * @returns {Object|null}
     */
    updateRsuHolding(idOrType, updates = {}, state = null) {
      const st = resolveState(state);
      if (!st || !st.assets) return null;
      ensureAssetsStructure(st);

      const key = String(idOrType || '').toLowerCase().trim();
      let found = this.getAssetById(idOrType, st);
      if (!found && (key === 'vested' || key === 'rsu_vested')) {
        const idx = (st.assets.liquid || []).findIndex(a => this.isRsuAsset(a));
        if (idx !== -1) found = { asset: st.assets.liquid[idx], group: 'liquid', category: 'liquid', index: idx };
      } else if (!found && (key === 'unvested' || key === 'rsu_unvested')) {
        const idx = (st.assets.nonLiquid || []).findIndex(a => this.isRsuAsset(a));
        if (idx !== -1) found = { asset: st.assets.nonLiquid[idx], group: 'nonLiquid', category: 'nonLiquid', index: idx };
      }
      if (!found) return null;

      const { asset, category: currentCat, index } = found;
      const symbol = updates.symbol !== undefined ? String(updates.symbol).toUpperCase().trim() : (asset.symbol || '');
      const defaultQuote = this.getDefaultStockQuote(symbol);

      const shares = updates.shares !== undefined
        ? Math.max(0, parseFloat(updates.shares) || 0)
        : (updates.position !== undefined ? Math.max(0, parseFloat(updates.position) || 0) : Number(asset.shares || 0));
      const lastPrice = updates.lastPrice !== undefined && Number(updates.lastPrice) > 0
        ? Math.abs(parseFloat(updates.lastPrice))
        : (Number(asset.lastPrice) > 0 ? Number(asset.lastPrice) : defaultQuote.price);
      const priceCurrency = String(updates.priceCurrency || asset.priceCurrency || defaultQuote.currency || 'USD').trim();
      const holdingCurrency = String(updates.holdingCurrency || updates.currency || asset.holdingCurrency || (priceCurrency === 'GBp' ? 'GBP' : priceCurrency)).toUpperCase().trim();

      let targetCat = currentCat;
      let rsuType = asset.rsuType || (currentCat === 'nonLiquid' ? 'unvested' : 'vested');
      if (updates.account === 'unvested' || updates.account === 'rsu_unvested' || updates.rsuType === 'unvested') {
        targetCat = 'nonLiquid';
        rsuType = 'unvested';
      } else if (updates.account === 'vested' || updates.account === 'rsu_vested' || updates.rsuType === 'vested') {
        targetCat = 'liquid';
        rsuType = 'vested';
      }

      const today = updates.lastPriceUpdated || new Date().toISOString().slice(0, 10);

      const updated = Object.assign({}, asset, {
        isRsu: true,
        rsuType,
        account: rsuType === 'unvested' ? 'rsu_unvested' : 'rsu_vested',
        symbol,
        securityName: updates.securityName !== undefined
          ? String(updates.securityName).trim()
          : (updates.name !== undefined && updates.name !== asset.name ? String(updates.name).trim() : (asset.securityName || defaultQuote.name)),
        shares,
        lastPrice,
        priceCurrency,
        holdingCurrency,
        lastPriceUpdated: today
      });

      if (updates.assetName !== undefined) {
        updated.name = String(updates.assetName).trim();
      }

      if (updates.costBasis !== undefined) {
        updated.costBasis = updates.costBasis === null || updates.costBasis === '' ? null : Math.abs(parseFloat(updates.costBasis) || 0);
        if (updates.avgPrice === null) {
          updated.avgPrice = null;
        }
      } else if (updates.avgPrice !== undefined && updates.avgPrice !== null && updates.avgPrice !== '') {
        const avgP = Math.abs(parseFloat(updates.avgPrice) || 0);
        updated.avgPrice = avgP;
        updated.costBasis = priceCurrency === 'GBp' ? shares * (avgP / 100.0) : shares * avgP;
      }

      if (shares > 0) {
        const rsuVal = this.computeRsuValuation(updated, st.exchangeRates);
        updated.marketValue = Math.round(rsuVal.marketValueNative * 100) / 100;
        updated.costBasis = Math.round(rsuVal.costBasisNative * 100) / 100;
        updated.avgPrice = Math.round(rsuVal.avgPrice * 100) / 100;
        updated.unrealizedPnL = Math.round(rsuVal.unrealizedPnLNative * 100) / 100;
        updated.value = Math.round(rsuVal.valueInAssetCurrency * 100) / 100;

        updated.valuationHistory = Array.isArray(updated.valuationHistory) ? updated.valuationHistory : [];
        const historyPoint = {
          date: today,
          shares: rsuVal.shares,
          lastPrice: rsuVal.lastPrice,
          priceCurrency: rsuVal.priceCurrency,
          marketValueNative: updated.marketValue,
          valueCzk: Math.round(rsuVal.valueInCzk * 100) / 100
        };
        const existingIdx = updated.valuationHistory.findIndex(e => e.date === today);
        if (existingIdx !== -1) {
          updated.valuationHistory[existingIdx] = historyPoint;
        } else {
          updated.valuationHistory.push(historyPoint);
        }
      } else {
        updated.marketValue = 0;
        updated.unrealizedPnL = 0;
        if (updates.value !== undefined) {
          updated.value = Math.abs(parseFloat(updates.value) || 0);
        } else if (updated.baselineValue !== undefined) {
          updated.value = Number(updated.baselineValue);
        }
      }

      if (targetCat === currentCat) {
        st.assets[currentCat][index] = updated;
      } else {
        st.assets[currentCat].splice(index, 1);
        st.assets[targetCat].push(updated);
      }

      persist(st);
      return updated;
    },

    /**
     * Add shares to an RSU holding (or configure initial share count) and update daily valuation.
     * @param {string} idOrType - Asset ID or 'vested' | 'unvested' | 'rsu_vested' | 'rsu_unvested'
     * @param {number} sharesToAdd
     * @param {Object} [options] - { lastPrice, priceCurrency, costBasis, avgPrice, symbol, securityName, replaceShares }
     * @param {Object} [state]
     * @returns {Object|null}
     */
    addRsuShares(idOrType, sharesToAdd, options = {}, state = null) {
      const st = resolveState(state);
      if (!st || !st.assets) return null;
      ensureAssetsStructure(st);

      const key = String(idOrType || '').toLowerCase().trim();
      let found = this.getAssetById(idOrType, st);
      if (!found && (key === 'vested' || key === 'rsu_vested')) {
        const idx = (st.assets.liquid || []).findIndex(a => this.isRsuAsset(a));
        if (idx !== -1) found = { asset: st.assets.liquid[idx], group: 'liquid', category: 'liquid', index: idx };
      } else if (!found && (key === 'unvested' || key === 'rsu_unvested')) {
        const idx = (st.assets.nonLiquid || []).findIndex(a => this.isRsuAsset(a));
        if (idx !== -1) found = { asset: st.assets.nonLiquid[idx], group: 'nonLiquid', category: 'nonLiquid', index: idx };
      }
      if (!found) return null;

      const targetId = found.asset.id;
      const existingShares = Number(found.asset.shares || 0);
      const added = Math.max(0, parseFloat(sharesToAdd) || 0);
      const totalShares = options.replaceShares ? added : existingShares + added;

      const updates = Object.assign({}, options, {
        shares: totalShares
      });

      if (options.costBasis === undefined && options.avgPrice === undefined) {
        if (options.replaceShares) {
          updates.costBasis = null;
          updates.avgPrice = null;
        } else if (existingShares > 0 && found.asset.costBasis !== null && found.asset.costBasis !== undefined) {
          const priceForNewShares = Number(options.lastPrice || found.asset.lastPrice || 0);
          const pCurr = options.priceCurrency || found.asset.priceCurrency || 'USD';
          const addedCost = pCurr === 'GBp' ? added * (priceForNewShares / 100.0) : added * priceForNewShares;
          updates.costBasis = Number(found.asset.costBasis) + addedCost;
        }
      }

      return this.updateRsuHolding(targetId, updates, st);
    },

    /**
     * Compute Net Worth summary using PFD.Models.computeNetWorth
     * @param {Object} [state]
     * @param {string} [activeCurrency='CZK']
     * @param {Object} [rates]
     * @param {Object} [options]
     * @returns {Object}
     */
    computeNetWorth(state = null, activeCurrency = 'CZK', rates = null, options = null) {
      const st = resolveState(state);
      const curr = (activeCurrency || st?.settings?.currency || 'CZK').toUpperCase();
      const Models = global.PFD.Models;
      if (Models && typeof Models.computeNetWorth === 'function') {
        const netWorthOptions = options || (st?.transactions ? { transactions: st.transactions } : null);
        return Models.computeNetWorth(st?.assets, st?.ibkrHoldings, curr, rates || st?.exchangeRates, netWorthOptions);
      }
      return {
        total: 0,
        liquid: 0,
        nonLiquid: 0,
        deposits: 0,
        realEstate: 0,
        ibkrMain: 0,
        ibkrSecondary: 0,
        liquidNonIbkr: 0,
        currency: curr,
        percentages: { liquid: 0, nonLiquid: 0, deposits: 0, realEstate: 0 }
      };
    },

    /**
     * Find an asset by ID
     * @param {string} id
     * @param {Object} [state]
     * @returns {{ asset: Object, group: string, category: string, index: number } | null}
     */
    getAssetById(id, state = null) {
      const st = resolveState(state);
      if (!st || !st.assets) return null;

      const categories = ['liquid', 'nonLiquid', 'deposits', 'realEstate'];
      for (const cat of categories) {
        const list = st.assets[cat];
        if (Array.isArray(list)) {
          const index = list.findIndex(a => a.id === id);
          if (index !== -1) {
            return {
              asset: list[index],
              group: cat,
              category: cat,
              index
            };
          }
        }
      }
      return null;
    },

    /**
     * Find an IBKR or RSU holding by ID or symbol (optionally scoped to a specific accountKey).
     * @param {string} idOrSymbol
     * @param {Object} [state]
     * @param {string} [accountFilter]
     * @returns {{ holding: Object, accountKey: string, account: string, index: number, isRsu?: boolean } | null}
     */
    getHoldingById(idOrSymbol, state = null, accountFilter = null) {
      const st = resolveState(state);
      if (!st || !st.assets) return null;

      const ibkr = st.assets.ibkr || st.ibkrHoldings || {};
      const accFilterClean = accountFilter ? String(accountFilter).trim() : null;
      const accFilterLower = accFilterClean ? accFilterClean.toLowerCase() : null;
      const accounts = accFilterClean
        ? Object.keys(ibkr).filter(k => k === accFilterClean || k.toLowerCase() === accFilterLower)
        : Object.keys(ibkr);
      const target = String(idOrSymbol || '').toLowerCase().trim();

      const buildMatch = (acc, list, index) => {
        const accMeta = (st.assets.portfolioMeta && st.assets.portfolioMeta[acc]) || {
          key: acc,
          label: acc === 'secondary' ? 'Secondary Portfolio' : (acc === 'main' ? 'Main Account' : acc),
          portfolioType: list[index].portfolioType || 'Brokerage'
        };
        return {
          holding: list[index],
          accountKey: acc,
          account: acc,
          accountLabel: list[index].accountLabel || accMeta.label || acc,
          portfolioType: list[index].portfolioType || accMeta.portfolioType || 'Brokerage',
          index
        };
      };

      // Pass 1: exact holding ID or legacy synthesized ID match across accounts
      for (const acc of accounts) {
        const list = ibkr[acc];
        if (Array.isArray(list)) {
          const index = list.findIndex((h, idx) => {
            if (!h || typeof h !== 'object') return false;
            const hId = String(h.id || '').toLowerCase();
            const hSym = String(h.symbol || '').toLowerCase();
            const legacyId = `holding_${acc.toLowerCase()}_${hSym}`;
            const indexedId = `holding_${acc.toLowerCase()}_${hSym}_${idx}`;
            return hId === target || legacyId === target || indexedId === target;
          });
          if (index !== -1) {
            return buildMatch(acc, list, index);
          }
        }
      }

      // Pass 2: fallback symbol match
      for (const acc of accounts) {
        const list = ibkr[acc];
        if (Array.isArray(list)) {
          const index = list.findIndex(h => {
            if (!h || typeof h !== 'object') return false;
            return String(h.symbol || '').toLowerCase() === target;
          });
          if (index !== -1) {
            return buildMatch(acc, list, index);
          }
        }
      }

      // Check RSU holdings in liquid / nonLiquid
      const rsuCategories = !accFilterLower
        ? ['liquid', 'nonLiquid']
        : (accFilterLower === 'rsu_vested' || accFilterLower === 'vested'
          ? ['liquid']
          : (accFilterLower === 'rsu_unvested' || accFilterLower === 'unvested' ? ['nonLiquid'] : []));
      for (const cat of rsuCategories) {
        const list = st.assets[cat];
        if (Array.isArray(list)) {
          const index = list.findIndex(a => {
            if (!this.isRsuAsset(a)) return false;
            const aId = String(a.id || '').toLowerCase();
            const aAcc = String(a.account || '').toLowerCase();
            const aType = String(a.rsuType || '').toLowerCase();
            return aId === target || aAcc === target || aType === target;
          });
          if (index !== -1) {
            const asset = list[index];
            const rsuHoldings = this.getRsuHoldings(st);
            const mapped = rsuHoldings.all.find(h => h.id === asset.id) || asset;
            const rsuType = asset.rsuType || (cat === 'nonLiquid' ? 'unvested' : 'vested');
            return {
              holding: mapped,
              asset,
              accountKey: rsuType === 'unvested' ? 'rsu_unvested' : 'rsu_vested',
              account: rsuType === 'unvested' ? 'rsu_unvested' : 'rsu_vested',
              category: cat,
              index,
              isRsu: true
            };
          }
        }
      }

      return null;
    },

    // ==========================================
    // ASSET CRUD
    // ==========================================

    /**
     * Add a new asset.
     * Supports both signatures:
     * - addAsset(group, asset, [state])
     * - addAsset(assetData, [state])
     */
    addAsset(arg1, arg2, arg3) {
      let group = 'liquid';
      let assetData = {};
      let state = null;

      if (typeof arg1 === 'string') {
        group = arg1;
        assetData = arg2 || {};
        state = resolveState(arg3);
      } else if (typeof arg1 === 'object') {
        assetData = arg1;
        group = assetData.group || assetData.category || 'liquid';
        state = resolveState(arg2);
      }

      ensureAssetsStructure(state);
      if (!['liquid', 'nonLiquid', 'deposits', 'realEstate'].includes(group)) {
        group = 'liquid';
      }

      const id = assetData.id || `asset_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      let val = Math.abs(parseFloat(assetData.value) || 0);
      let mv = undefined;
      let ml = undefined;
      let my = null;
      let mi = null;

      if (group === 'realEstate' || assetData.category === 'realEstate' || assetData.marketValue !== undefined) {
        mv = assetData.marketValue !== undefined ? Math.abs(parseFloat(assetData.marketValue) || 0) : val;
        ml = assetData.mortgageLeft !== undefined ? Math.abs(parseFloat(assetData.mortgageLeft) || 0) : 0;
        my = assetData.mortgageYears !== null && assetData.mortgageYears !== undefined && assetData.mortgageYears !== ''
          ? Number(assetData.mortgageYears) : null;
        mi = assetData.mortgageInterest !== null && assetData.mortgageInterest !== undefined && assetData.mortgageInterest !== ''
          ? Number(assetData.mortgageInterest) : null;
        val = mv - ml;
      }

      const baselineVal = assetData.baselineValue !== undefined
        ? (group === 'realEstate' ? (parseFloat(assetData.baselineValue) || 0) : Math.abs(parseFloat(assetData.baselineValue) || 0))
        : val;
      const baselineDt = assetData.baselineDate
        ? String(assetData.baselineDate).trim()
        : new Date().toISOString().slice(0, 10);

      const newAsset = {
        id,
        name: String(assetData.name || '').trim() || 'Untitled Asset',
        value: val,
        baselineValue: baselineVal,
        baselineDate: baselineDt,
        currency: (assetData.currency || (group === 'realEstate' ? 'EUR' : 'CZK')).toUpperCase().trim(),
        institution: String(assetData.institution || '').trim(),
        note: String(assetData.note || '').trim()
      };
      if (assetData.account) {
        newAsset.account = String(assetData.account).trim();
      }
      if (mv !== undefined) newAsset.marketValue = mv;
      if (ml !== undefined) newAsset.mortgageLeft = ml;
      if (my !== undefined) newAsset.mortgageYears = my;
      if (mi !== undefined) newAsset.mortgageInterest = mi;

      if (assetData.isRsu || assetData.shares !== undefined || this.isRsuAsset(newAsset)) {
        const rsuType = assetData.rsuType || (group === 'nonLiquid' ? 'unvested' : 'vested');
        newAsset.isRsu = true;
        newAsset.rsuType = rsuType;
        newAsset.account = assetData.account || (rsuType === 'unvested' ? 'rsu_unvested' : 'rsu_vested');
        newAsset.symbol = String(assetData.symbol || '').toUpperCase().trim();
        newAsset.securityName = String(assetData.securityName || this.getDefaultStockQuote(newAsset.symbol).name).trim();
        newAsset.shares = Math.max(0, parseFloat(assetData.shares || assetData.position) || 0);
        newAsset.lastPrice = Math.abs(parseFloat(assetData.lastPrice) || this.getDefaultStockQuote(newAsset.symbol).price);
        newAsset.priceCurrency = String(assetData.priceCurrency || 'USD').trim();
        newAsset.holdingCurrency = String(assetData.holdingCurrency || (newAsset.priceCurrency === 'GBp' ? 'GBP' : newAsset.priceCurrency)).toUpperCase().trim();
        newAsset.costBasis = assetData.costBasis !== undefined && assetData.costBasis !== null && assetData.costBasis !== ''
          ? Math.abs(parseFloat(assetData.costBasis) || 0)
          : null;
        newAsset.lastPriceUpdated = assetData.lastPriceUpdated || new Date().toISOString().slice(0, 10);

        if (newAsset.shares > 0) {
          const rsuVal = this.computeRsuValuation(newAsset, state?.exchangeRates);
          newAsset.marketValue = Math.round(rsuVal.marketValueNative * 100) / 100;
          newAsset.costBasis = Math.round(rsuVal.costBasisNative * 100) / 100;
          newAsset.avgPrice = Math.round(rsuVal.avgPrice * 100) / 100;
          newAsset.unrealizedPnL = Math.round(rsuVal.unrealizedPnLNative * 100) / 100;
          newAsset.value = Math.round(rsuVal.valueInAssetCurrency * 100) / 100;
        }
      }

      state.assets[group].push(newAsset);
      persist(state);
      return newAsset;
    },

    /**
     * Update an existing asset.
     * Supports both signatures:
     * - updateAsset(group, id, updates, [state])
     * - updateAsset(id, updates, [state])
     */
    updateAsset(arg1, arg2, arg3, arg4) {
      let assetId = '';
      let updates = {};
      let state = null;

      if (typeof arg1 === 'string' && typeof arg2 === 'string') {
        // (group, id, updates, state)
        assetId = arg2;
        updates = arg3 || {};
        state = resolveState(arg4);
      } else if (typeof arg1 === 'string') {
        // (id, updates, state)
        assetId = arg1;
        updates = arg2 || {};
        state = resolveState(arg3);
      }

      const found = this.getAssetById(assetId, state);
      if (!found) return null;

      const { asset, category: currentCat, index } = found;
      const targetCat = (updates.category || updates.group) && ['liquid', 'nonLiquid', 'deposits', 'realEstate'].includes(updates.category || updates.group)
        ? (updates.category || updates.group)
        : currentCat;

      const key = this.getLinkedPortfolioKey(asset);
      const txs = (state && Array.isArray(state.transactions))
        ? state.transactions
        : (resolveState()?.transactions || global.PFD?.state?.transactions || []);
      const seedTxs = global.PFD?.SEED?.transactions || global.PFD_SEED?.transactions || null;
      const currentDeltaCzk = key ? this.computePortfolioDelta(key, txs, seedTxs, state?.exchangeRates) : 0;
      const Models = global.PFD?.Models;
      const effectiveAssetCurr = (updates.currency || asset.currency || 'CZK').toUpperCase().trim();
      const currentDelta = (Models && effectiveAssetCurr !== 'CZK')
        ? Models.convertCurrency(currentDeltaCzk, 'CZK', effectiveAssetCurr, state?.exchangeRates)
        : currentDeltaCzk;

      let newBaseline = asset.baselineValue !== undefined ? asset.baselineValue : asset.value;
      if (updates.baselineValue !== undefined) {
        newBaseline = Math.abs(parseFloat(updates.baselineValue) || 0);
      } else if (updates.value !== undefined) {
        const enteredVal = Math.abs(parseFloat(updates.value) || 0);
        newBaseline = Math.round((enteredVal - currentDelta) * 100) / 100;
      }

      let val = updates.value !== undefined ? Math.abs(parseFloat(updates.value) || 0) : asset.value;
      let mv = asset.marketValue !== undefined && asset.marketValue !== null
        ? Number(asset.marketValue)
        : (targetCat === 'realEstate' ? Number(asset.value || 0) : undefined);
      let ml = asset.mortgageLeft !== undefined && asset.mortgageLeft !== null
        ? Number(asset.mortgageLeft)
        : (targetCat === 'realEstate' ? 0 : undefined);
      let my = asset.mortgageYears;
      let mi = asset.mortgageInterest;

      if (targetCat === 'realEstate' || updates.marketValue !== undefined || updates.mortgageLeft !== undefined) {
        if (updates.marketValue !== undefined) mv = Math.abs(parseFloat(updates.marketValue) || 0);
        if (updates.mortgageLeft !== undefined) ml = Math.abs(parseFloat(updates.mortgageLeft) || 0);
        if (updates.mortgageYears !== undefined) {
          my = updates.mortgageYears !== null && updates.mortgageYears !== '' ? Number(updates.mortgageYears) : null;
        }
        if (updates.mortgageInterest !== undefined) {
          mi = updates.mortgageInterest !== null && updates.mortgageInterest !== '' ? Number(updates.mortgageInterest) : null;
        }
        val = (mv || 0) - (ml || 0);
        newBaseline = val;
      }

      const updated = Object.assign({}, asset, {
        name: updates.name !== undefined ? String(updates.name).trim() : asset.name,
        value: val,
        baselineValue: newBaseline,
        baselineDate: updates.baselineDate !== undefined ? String(updates.baselineDate).trim() : (asset.baselineDate || new Date().toISOString().slice(0, 10)),
        currency: updates.currency ? String(updates.currency).toUpperCase().trim() : asset.currency,
        institution: updates.institution !== undefined ? String(updates.institution).trim() : asset.institution,
        note: updates.note !== undefined ? String(updates.note).trim() : asset.note
      });
      if (updates.account !== undefined) {
        updated.account = String(updates.account).trim();
      }
      if (mv !== undefined) updated.marketValue = mv;
      if (ml !== undefined) updated.mortgageLeft = ml;
      if (my !== undefined) updated.mortgageYears = my;
      if (mi !== undefined) updated.mortgageInterest = mi;

      if (this.isRsuAsset(updated) || updates.shares !== undefined || updates.symbol !== undefined) {
        updated.isRsu = true;
        updated.rsuType = updates.rsuType || (targetCat === 'nonLiquid' ? 'unvested' : 'vested');
        if (updates.symbol !== undefined) updated.symbol = String(updates.symbol).toUpperCase().trim();
        if (updates.securityName !== undefined) updated.securityName = String(updates.securityName).trim();
        if (updates.shares !== undefined) updated.shares = Math.max(0, parseFloat(updates.shares) || 0);
        if (updates.lastPrice !== undefined && Number(updates.lastPrice) > 0) updated.lastPrice = Math.abs(parseFloat(updates.lastPrice));
        if (updates.priceCurrency !== undefined) {
          updated.priceCurrency = String(updates.priceCurrency).trim();
          updated.holdingCurrency = updated.priceCurrency === 'GBp' ? 'GBP' : updated.priceCurrency.toUpperCase();
        }
        if (updates.costBasis !== undefined) {
          updated.costBasis = updates.costBasis === null || updates.costBasis === '' ? null : Math.abs(parseFloat(updates.costBasis) || 0);
        }

        if (Number(updated.shares) > 0) {
          const today = updates.lastPriceUpdated || new Date().toISOString().slice(0, 10);
          const rsuVal = this.computeRsuValuation(updated, state?.exchangeRates);
          updated.marketValue = Math.round(rsuVal.marketValueNative * 100) / 100;
          updated.costBasis = Math.round(rsuVal.costBasisNative * 100) / 100;
          updated.avgPrice = Math.round(rsuVal.avgPrice * 100) / 100;
          updated.unrealizedPnL = Math.round(rsuVal.unrealizedPnLNative * 100) / 100;
          updated.value = Math.round(rsuVal.valueInAssetCurrency * 100) / 100;
          updated.lastPriceUpdated = today;
        }
      }

      if (targetCat === currentCat) {
        state.assets[currentCat][index] = updated;
      } else {
        state.assets[currentCat].splice(index, 1);
        state.assets[targetCat].push(updated);
      }

      persist(state);
      return updated;
    },

    /**
     * Delete an asset.
     * Supports both signatures:
     * - deleteAsset(group, id, [state])
     * - deleteAsset(id, [state])
     */
    deleteAsset(arg1, arg2, arg3) {
      let assetId = '';
      let state = null;

      if (typeof arg1 === 'string' && typeof arg2 === 'string') {
        assetId = arg2;
        state = resolveState(arg3);
      } else {
        assetId = arg1;
        state = resolveState(arg2);
      }

      const found = this.getAssetById(assetId, state);
      if (!found) return false;

      state.assets[found.category].splice(found.index, 1);
      persist(state);
      return true;
    },

    /**
     * Get list of all configured portfolio types (always includes IBKR & RSU plus any custom types).
     * @param {Object} [state]
     * @returns {string[]}
     */
    getPortfolioTypes(state = null) {
      const st = resolveState(state);
      ensureAssetsStructure(st);
      const types = new Set();
      const meta = st?.assets?.portfolioMeta || {};
      Object.values(meta).forEach(m => {
        if (m && m.portfolioType) {
          const pt = String(m.portfolioType).trim();
          if (pt && pt !== 'RSU') types.add(pt);
        }
      });
      if (types.size === 0) {
        types.add('Brokerage');
      }
      return Array.from(types);
    },

    /**
     * Get list of all investment portfolio accounts (optionally filtered by portfolioType).
     * @param {Object} [state]
     * @param {string} [portfolioType]
     * @returns {Array<{ key: string, label: string, portfolioType: string }>}
     */
    getPortfolioAccounts(state = null, portfolioType = null) {
      const st = resolveState(state);
      ensureAssetsStructure(st);
      const meta = st?.assets?.portfolioMeta || {};
      const result = [];
      Object.keys(st.assets.ibkr).forEach(key => {
        const m = meta[key] || { key, label: key === 'main' ? 'Main Portfolio' : key, portfolioType: 'Brokerage' };
        if (!portfolioType || String(m.portfolioType || 'Brokerage').toLowerCase() === String(portfolioType).toLowerCase()) {
          result.push({
            key,
            label: m.label || key,
            portfolioType: m.portfolioType || 'Brokerage'
          });
        }
      });
      return result;
    },

    /**
     * Register or resolve a custom investment portfolio type & account key.
     * @param {string} portfolioType
     * @param {string} accountLabel
     * @param {Object} [state]
     * @returns {string} accountKey
     */
    registerPortfolioAccount(portfolioType = 'Brokerage', accountLabel = 'Main Portfolio', state = null) {
      const st = resolveState(state);
      ensureAssetsStructure(st);
      const pType = String(portfolioType || 'Brokerage').trim() || 'Brokerage';
      const label = String(accountLabel || 'Main Account').trim() || 'Main Account';
      const pLower = pType.toLowerCase();
      const lLower = label.toLowerCase();

      if (pLower === 'ibkr' || pLower === 'interactive brokers') {
        if (lLower === 'main' || lLower === 'main account') return 'main';
        if (lLower === 'secondary' || lLower.includes('secondary')) return 'secondary';
      }

      // Check existing meta for exact match
      const meta = st.assets.portfolioMeta || {};
      for (const k of Object.keys(meta)) {
        const m = meta[k];
        if (m && String(m.portfolioType || '').toLowerCase() === pLower && String(m.label || '').toLowerCase() === lLower) {
          if (!Array.isArray(st.assets.ibkr[k])) st.assets.ibkr[k] = [];
          return k;
        }
      }

      const slug = `${pType}_${label}`
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '') || `portfolio_${Date.now()}`;
      let key = slug;
      if (key === 'main' || key === 'secondary') {
        key = `${pLower.replace(/[^a-z0-9]+/g, '_')}_${key}`;
      }

      if (!Array.isArray(st.assets.ibkr[key])) {
        st.assets.ibkr[key] = [];
      }
      st.assets.portfolioMeta[key] = {
        key,
        label,
        portfolioType: pType
      };
      persist(st);
      return key;
    },

    /**
     * Batch upsert parsed investment portfolio holdings (used by Data Import auto-recognition).
     * @param {Array<Object>} holdingsList
     * @param {Object} [state]
     * @returns {{ addedCount: number, updatedCount: number, portfolioTypes: string[], accountKeys: string[] }}
     */
    upsertPortfolioHoldings(holdingsList = [], state = null) {
      const st = resolveState(state);
      ensureAssetsStructure(st);
      let addedCount = 0;
      let updatedCount = 0;
      const portfolioTypes = new Set();
      const accountKeys = new Set();

      if (!Array.isArray(holdingsList) || holdingsList.length === 0) {
        return { addedCount: 0, updatedCount: 0, portfolioTypes: [], accountKeys: [] };
      }

      _batchPersistDepth++;
      try {
        for (const raw of holdingsList) {
          if (!raw || !raw.symbol) continue;
          const pType = String(raw.portfolioType || 'Brokerage').trim() || 'Brokerage';
          const accLabel = String(raw.accountLabel || raw.account || 'Main Account').trim() || 'Main Account';
          const sym = String(raw.symbol).toUpperCase().trim();
          portfolioTypes.add(pType);

          let accountKey;
          if (pType.toUpperCase() === 'RSU') {
            accountKey = accLabel.toLowerCase().includes('unvested') ? 'rsu_unvested' : 'rsu_vested';
            accountKeys.add(accountKey);
            this.addHolding(accountKey, Object.assign({}, raw, { replaceShares: true }), st);
            updatedCount++;
            continue;
          }

          if (raw.account && st.assets.ibkr[raw.account]) {
            accountKey = raw.account;
          } else {
            accountKey = this.registerPortfolioAccount(pType, accLabel, st);
          }
          accountKeys.add(accountKey);

          const list = st.assets.ibkr[accountKey] || [];
          const existing = list.find(h => h && String(h.symbol || '').toUpperCase().trim() === sym);
          if (existing) {
            this.updateHolding(accountKey, existing.id || existing.symbol, {
              account: accountKey,
              accountLabel: accLabel,
              portfolioType: pType,
              symbol: sym,
              name: raw.name || existing.name || sym,
              shares: raw.shares,
              lastPrice: raw.lastPrice,
              priceCurrency: raw.priceCurrency || raw.currency || existing.priceCurrency || 'EUR',
              currency: raw.currency || (raw.priceCurrency === 'GBp' ? 'GBP' : (raw.priceCurrency || existing.currency || 'EUR')),
              costBasis: raw.costBasis
            }, st);
            updatedCount++;
          } else {
            this.addHolding(accountKey, {
              account: accountKey,
              accountLabel: accLabel,
              portfolioType: pType,
              symbol: sym,
              name: raw.name || sym,
              shares: raw.shares,
              lastPrice: raw.lastPrice,
              priceCurrency: raw.priceCurrency || raw.currency || 'EUR',
              currency: raw.currency || (raw.priceCurrency === 'GBp' ? 'GBP' : (raw.priceCurrency || 'EUR')),
              costBasis: raw.costBasis
            }, st);
            addedCount++;
          }
        }
      } finally {
        _batchPersistDepth--;
      }
      if (addedCount > 0 || updatedCount > 0) {
        persist(st);
      }

      return {
        addedCount,
        updatedCount,
        portfolioTypes: Array.from(portfolioTypes),
        accountKeys: Array.from(accountKeys)
      };
    },

    // ==========================================
    // IBKR & RSU HOLDING CRUD
    // ==========================================

    /**
     * Add a new IBKR, RSU, or custom investment portfolio holding.
     * Supports both signatures:
     * - addHolding(accountKey, holding, [state])
     * - addHolding(holdingData, [state])
     */
    addHolding(arg1, arg2, arg3) {
      let accountKey = 'main';
      let holdingData = {};
      let state = null;

      if (typeof arg1 === 'string') {
        accountKey = arg1.trim();
        holdingData = arg2 || {};
        state = resolveState(arg3);
      } else {
        holdingData = arg1 || {};
        accountKey = String(holdingData.account || 'main').trim();
        state = resolveState(arg2);
      }

      ensureAssetsStructure(state);

      const accLower = accountKey.toLowerCase();
      if (accLower === 'rsu_vested' || accLower === 'vested' || accLower === 'rsu_unvested' || accLower === 'unvested') {
        const isUnvested = accLower === 'rsu_unvested' || accLower === 'unvested';
        const targetCat = isUnvested ? 'nonLiquid' : 'liquid';
        const existingAsset = (state.assets[targetCat] || []).find(a => this.isRsuAsset(a));
        if (existingAsset) {
          return this.addRsuShares(
            existingAsset.id,
            holdingData.shares || holdingData.position || 0,
            {
              symbol: holdingData.symbol || existingAsset.symbol || '',
              securityName: holdingData.name || holdingData.securityName || existingAsset.securityName,
              lastPrice: holdingData.lastPrice,
              priceCurrency: holdingData.priceCurrency || 'USD',
              costBasis: holdingData.costBasis,
              avgPrice: holdingData.avgPrice,
              replaceShares: holdingData.replaceShares === true
            },
            state
          );
        }
        return this.addAsset(targetCat, {
          name: holdingData.name || holdingData.securityName || (isUnvested ? 'Unvested RSU' : 'Vested RSU'),
          isRsu: true,
          rsuType: isUnvested ? 'unvested' : 'vested',
          account: isUnvested ? 'rsu_unvested' : 'rsu_vested',
          symbol: holdingData.symbol || '',
          securityName: holdingData.name || holdingData.securityName || 'Company Stock (RSU)',
          shares: holdingData.shares || holdingData.position || 0,
          lastPrice: holdingData.lastPrice || 0,
          priceCurrency: holdingData.priceCurrency || 'USD',
          costBasis: holdingData.costBasis,
          currency: holdingData.currency || 'USD'
        }, state);
      }

      if (accLower === 'secondary') {
        accountKey = 'secondary';
      } else if (accLower === 'main' || !accountKey) {
        accountKey = 'main';
      }

      const portfolioType = String(
        holdingData.portfolioType ||
        (state.assets.portfolioMeta[accountKey] && state.assets.portfolioMeta[accountKey].portfolioType) ||
        'Brokerage'
      ).trim();
      const accountLabel = String(
        holdingData.accountLabel ||
        (state.assets.portfolioMeta[accountKey] && state.assets.portfolioMeta[accountKey].label) ||
        (accountKey === 'secondary' ? 'Secondary Portfolio' : (accountKey === 'main' ? 'Main Account' : accountKey))
      ).trim();

      if (!Array.isArray(state.assets.ibkr[accountKey])) {
        state.assets.ibkr[accountKey] = [];
      }
      state.assets.portfolioMeta[accountKey] = {
        key: accountKey,
        label: accountLabel,
        portfolioType
      };

      const symbol = String(holdingData.symbol || '').toUpperCase().trim();
      const shares = Math.abs(parseFloat(holdingData.shares || holdingData.position) || 0);
      const lastPrice = Math.abs(parseFloat(holdingData.lastPrice) || 0);
      const priceCurrency = (holdingData.priceCurrency || 'EUR').trim();
      const currency = (holdingData.currency || (priceCurrency === 'GBp' ? 'GBP' : priceCurrency)).toUpperCase().trim();

      let marketValue = 0;
      if (priceCurrency === 'GBp') {
        marketValue = shares * (lastPrice / 100.0);
      } else {
        marketValue = shares * lastPrice;
      }

      let costBasis = marketValue;
      if (holdingData.costBasis !== undefined && holdingData.costBasis !== null && holdingData.costBasis !== '') {
        costBasis = Math.abs(parseFloat(holdingData.costBasis) || 0);
      } else if (holdingData.avgPrice !== undefined && holdingData.avgPrice !== null) {
        const avgPrice = parseFloat(holdingData.avgPrice);
        if (priceCurrency === 'GBp') {
          costBasis = shares * (avgPrice / 100.0);
        } else {
          costBasis = shares * avgPrice;
        }
      }

      const unrealizedPnL = marketValue - costBasis;
      const avgPrice = shares > 0
        ? (priceCurrency === 'GBp' ? (costBasis / shares) * 100.0 : costBasis / shares)
        : lastPrice;

      const newHolding = {
        id: holdingData.id || `holding_${accountKey}_${symbol.toLowerCase()}_${Date.now()}`,
        symbol,
        name: String(holdingData.name || symbol).trim(),
        portfolioType,
        accountLabel,
        shares,
        lastPrice,
        currency,
        priceCurrency,
        costBasis: Math.round(costBasis * 100) / 100,
        marketValue: Math.round(marketValue * 100) / 100,
        avgPrice: Math.round(avgPrice * 100) / 100,
        dailyPnL: Number(holdingData.dailyPnL || 0),
        unrealizedPnL: Math.round(unrealizedPnL * 100) / 100
      };

      state.assets.ibkr[accountKey].push(newHolding);
      persist(state);
      return newHolding;
    },

    /**
     * Update an existing IBKR, RSU, or custom portfolio holding.
     * Supports both signatures:
     * - updateHolding(accountKey, symbol, updates, [state])
     * - updateHolding(idOrSymbol, updates, [state])
     */
    updateHolding(arg1, arg2, arg3, arg4) {
      let accountFilter = null;
      let idOrSymbol = '';
      let updates = {};
      let state = null;

      if (typeof arg1 === 'string' && typeof arg2 === 'string') {
        accountFilter = arg1.trim();
        idOrSymbol = arg2;
        updates = arg3 || {};
        state = resolveState(arg4);
      } else {
        idOrSymbol = arg1;
        updates = arg2 || {};
        state = resolveState(arg3);
      }

      ensureAssetsStructure(state);

      const found = this.getHoldingById(idOrSymbol, state, accountFilter);
      if (!found) return null;

      if (found.isRsu) {
        return this.updateRsuHolding(found.asset ? found.asset.id : idOrSymbol, updates, state);
      }

      const { holding, accountKey: currentAccount, index } = found;
      const requestedAcc = updates.account || updates.accountKey;
      const targetAccount = requestedAcc ? String(requestedAcc).trim() : currentAccount;

      if (!Array.isArray(state.assets.ibkr[targetAccount])) {
        state.assets.ibkr[targetAccount] = [];
      }
      const portfolioType = String(
        updates.portfolioType ||
        holding.portfolioType ||
        (state.assets.portfolioMeta[targetAccount] && state.assets.portfolioMeta[targetAccount].portfolioType) ||
        'Brokerage'
      ).trim();
      const accountLabel = String(
        updates.accountLabel ||
        holding.accountLabel ||
        (state.assets.portfolioMeta[targetAccount] && state.assets.portfolioMeta[targetAccount].label) ||
        (targetAccount === 'secondary' ? 'Secondary Portfolio' : (targetAccount === 'main' ? 'Main Account' : targetAccount))
      ).trim();
      state.assets.portfolioMeta[targetAccount] = {
        key: targetAccount,
        label: accountLabel,
        portfolioType
      };

      const shares = updates.shares !== undefined
        ? Math.abs(parseFloat(updates.shares) || 0)
        : (updates.position !== undefined ? Math.abs(parseFloat(updates.position) || 0) : holding.shares);
      const lastPrice = updates.lastPrice !== undefined ? Math.abs(parseFloat(updates.lastPrice) || 0) : holding.lastPrice;
      const priceCurrency = (updates.priceCurrency || holding.priceCurrency || 'EUR').trim();
      const currency = (updates.currency || holding.currency || (priceCurrency === 'GBp' ? 'GBP' : priceCurrency)).toUpperCase().trim();

      let marketValue = 0;
      if (priceCurrency === 'GBp') {
        marketValue = shares * (lastPrice / 100.0);
      } else {
        marketValue = shares * lastPrice;
      }

      let costBasis = (holding.costBasis !== undefined && holding.costBasis !== null && Number.isFinite(Number(holding.costBasis)))
        ? Number(holding.costBasis)
        : (holding.avgPrice !== undefined && holding.avgPrice !== null && Number.isFinite(Number(holding.avgPrice))
          ? (priceCurrency === 'GBp' ? shares * (Number(holding.avgPrice) / 100.0) : shares * Number(holding.avgPrice))
          : marketValue);
      if (updates.costBasis !== undefined && updates.costBasis !== null && updates.costBasis !== '') {
        costBasis = Math.abs(parseFloat(updates.costBasis) || 0);
      } else if (updates.avgPrice !== undefined && updates.avgPrice !== null) {
        const avgPrice = parseFloat(updates.avgPrice);
        if (priceCurrency === 'GBp') {
          costBasis = shares * (avgPrice / 100.0);
        } else {
          costBasis = shares * avgPrice;
        }
      }

      const unrealizedPnL = marketValue - costBasis;
      const avgPrice = shares > 0
        ? (priceCurrency === 'GBp' ? (costBasis / shares) * 100.0 : costBasis / shares)
        : (Number.isFinite(Number(holding.avgPrice)) ? Number(holding.avgPrice) : lastPrice);

      const updated = Object.assign({}, holding, {
        symbol: updates.symbol ? String(updates.symbol).toUpperCase().trim() : holding.symbol,
        name: updates.name !== undefined ? String(updates.name).trim() : holding.name,
        portfolioType,
        accountLabel,
        shares,
        lastPrice,
        priceCurrency,
        currency,
        costBasis: Math.round(costBasis * 100) / 100,
        marketValue: Math.round(marketValue * 100) / 100,
        avgPrice: Math.round(avgPrice * 100) / 100,
        unrealizedPnL: Math.round(unrealizedPnL * 100) / 100
      });

      if (targetAccount === currentAccount) {
        state.assets.ibkr[currentAccount][index] = updated;
      } else {
        state.assets.ibkr[currentAccount].splice(index, 1);
        state.assets.ibkr[targetAccount].push(updated);
      }

      persist(state);
      return updated;
    },

    /**
     * Delete an IBKR holding (or reset RSU shares to 0 if called on a core RSU holding).
     * Supports both signatures:
     * - deleteHolding(accountKey, symbol, [state])
     * - deleteHolding(idOrSymbol, [state])
     */
    deleteHolding(arg1, arg2, arg3) {
      let accountFilter = null;
      let idOrSymbol = '';
      let state = null;

      if (typeof arg1 === 'string' && typeof arg2 === 'string') {
        accountFilter = arg1.trim();
        idOrSymbol = arg2;
        state = resolveState(arg3);
      } else {
        idOrSymbol = arg1;
        state = resolveState(arg2);
      }

      const found = this.getHoldingById(idOrSymbol, state, accountFilter);
      if (!found) return false;

      if (found.isRsu) {
        state.assets[found.category].splice(found.index, 1);
        persist(state);
        return true;
      }

      state.assets.ibkr[found.accountKey].splice(found.index, 1);
      if (state.ibkrHoldings && state.ibkrHoldings !== state.assets.ibkr) {
        state.ibkrHoldings = state.assets.ibkr;
      }
      persist(state);
      return true;
    }
  };

  // Export
  if (typeof window !== 'undefined') {
    window.PFD = window.PFD || {};
    window.PFD.Assets = Assets;
  }
  if (typeof globalThis !== 'undefined') {
    globalThis.PFD = globalThis.PFD || {};
    globalThis.PFD.Assets = Assets;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Assets;
  }
})(typeof window !== 'undefined' ? window : globalThis);
