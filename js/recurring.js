/**
 * js/recurring.js - Recurring Monthly Expenses & Smart Suggestions Engine
 * Part of Personal Finance Dashboard (PFD)
 *
 * Responsibilities:
 * - Registers on window.PFD.Recurring (and module.exports / globalThis)
 * - Computes monthly recurring budget and discretionary spending allowance
 * - Executes the Smart Suggestion Engine against imported transactions:
 *   - Paused subscriptions leak detector (checks renewal cadence lookback window)
 *   - Candidate detector: repeated unbudgeted merchants (Spotify, Netflix, YouTube, Apple, Google One, Amazon Prime, etc.)
 * - Suggestion Actions: Accept, Edit, Dismiss
 * - Full manual CRUD: Add recurring item, edit, delete, toggle active/inactive
 */

(function(global) {
  'use strict';

  // Generic default constants
  const DEFAULT_TAKE_HOME = 0;
  const DEFAULT_REFERENCE_DATE = new Date().toISOString().slice(0, 10);

  const CADENCE_LOOKBACK_DAYS = {
    'monthly': 35,
    'quarterly': 100,
    'bi-annually': 195,
    'annually': 380
  };

  const VALID_CADENCES = ['monthly', 'quarterly', 'bi-annually', 'annually'];
  const VALID_GROUPS = ['fixed', 'investment', 'variable', 'subscription'];

  const SUBSCRIPTION_KEYWORDS = {
    'sub_spotify': 'spotify',
    'sub_netflix': 'netflix',
    'sub_youtube': 'youtube',
    'sub_disney': 'disney',
    'sub_apple': 'apple',
    'sub_icloud': 'icloud',
    'sub_google_one': 'google one',
    'sub_amazon_prime': 'amazon prime'
  };

  function getDynamicReferenceDate(transactions = []) {
    let maxDate = '';
    if (Array.isArray(transactions)) {
      for (let i = 0; i < transactions.length; i++) {
        const entry = transactions[i];
        const t = entry && (entry.tx || entry);
        if (!t || t.isDeleted) continue;
        const d = t && typeof t.date === 'string' ? t.date.slice(0, 10) : '';
        if (/^\d{4}-\d{2}-\d{2}$/.test(d) && d > maxDate) {
          maxDate = d;
        }
      }
    }
    return maxDate || new Date().toISOString().slice(0, 10);
  }

  const Recurring = {
    DEFAULT_TAKE_HOME,
    DEFAULT_REFERENCE_DATE,
    CADENCE_LOOKBACK_DAYS,
    VALID_CADENCES,
    VALID_GROUPS,

    /**
     * Return the number of months covered by a renewal cadence (cadence takes priority).
     * @param {string} cadence
     * @returns {number}
     */
    getCadenceDivisor(cadence) {
      const c = String(cadence || 'monthly').toLowerCase().trim();
      if (c === 'annually' || c === 'annual' || c === 'yearly') return 12;
      if (c === 'bi-annually' || c === 'semi-annually' || c === 'semiannually') return 6;
      if (c === 'quarterly') return 3;
      return 1;
    },

    /**
     * Compute the normalized monthly equivalent amount for a recurring item
     * in its own currency, based on its renewal cadence.
     * @param {Object} item
     * @returns {number}
     */
    getMonthlyAmount(item) {
      if (!item || typeof item !== 'object') return 0;
      const rawAmount = typeof item.amount === 'number' ? item.amount : parseFloat(item.amount) || 0;
      const divisor = this.getCadenceDivisor(item.cadence);
      return rawAmount / divisor;
    },

    /**
     * Evaluate whether a subscription is active, paused with active charges (leak),
     * or successfully cancelled based on its renewal cadence lookback window.
     * @param {Object} item - Recurring subscription item
     * @param {Array} transactions - Transaction history
     * @param {string} [referenceDate] - Reference date (YYYY-MM-DD, defaults to latest transaction date)
     * @returns {Object} `{ status: 'active'|'cancelled'|'paused_leak', cancelled: boolean, isLeak: boolean, latestChargeDate: string|null, daysElapsed: number|null, windowDays: number, cadence: string, matchingCharges: Array }`
     */
    evaluateSubscriptionStatus(item, transactions = [], referenceDate = null) {
      const effectiveRefDate = (typeof referenceDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(referenceDate))
        ? referenceDate
        : getDynamicReferenceDate(transactions);
      if (!item || typeof item !== 'object') {
        return {
          status: 'cancelled',
          cancelled: true,
          isLeak: false,
          latestChargeDate: null,
          daysElapsed: null,
          windowDays: 35,
          cadence: 'monthly',
          matchingCharges: []
        };
      }

      const cadence = VALID_CADENCES.includes(item.cadence) ? item.cadence : 'monthly';
      const windowDays = CADENCE_LOOKBACK_DAYS[cadence] || 35;
      const isPaused = item.active === false || Number(item.amount || 0) === 0;

      // Determine search keyword
      const rawName = String(item.name || '').toLowerCase();
      let keyword = SUBSCRIPTION_KEYWORDS[item.id] || '';
      if (!keyword) {
        if (rawName.includes('spotify')) keyword = 'spotify';
        else if (rawName.includes('netflix')) keyword = 'netflix';
        else if (rawName.includes('youtube')) keyword = 'youtube';
        else if (rawName.includes('disney')) keyword = 'disney';
        else if (rawName.includes('apple')) keyword = 'apple';
        else if (rawName.includes('icloud')) keyword = 'icloud';
        else if (rawName.includes('google one')) keyword = 'google one';
        else if (rawName.includes('amazon prime')) keyword = 'amazon prime';
        else keyword = rawName.split('(')[0].trim();
      }

      const txList = Array.isArray(transactions) ? transactions : [];
      const matchingCharges = [];
      if (keyword) {
        for (let i = 0; i < txList.length; i++) {
          const entry = txList[i];
          if (!entry) continue;
          // Support pre-indexed { tx, text } entries or raw transaction objects
          const t = entry.tx || entry;
          if (!t || t.isDeleted || Number(t.amount) >= 0 || t.isInternal) continue;
          const text = entry.text !== undefined
            ? entry.text
            : `${t.description || ''} ${t.merchant || ''} ${t.notes || ''}`.toLowerCase();
          if (text.includes(keyword)) {
            matchingCharges.push(t);
          }
        }
        if (matchingCharges.length > 1) {
          matchingCharges.sort((a, b) => {
            const da = a.date || '';
            const db = b.date || '';
            return db > da ? 1 : (db < da ? -1 : 0);
          });
        }
      }

      const latestTx = matchingCharges.length > 0 ? matchingCharges[0] : null;
      const latestChargeDate = latestTx ? latestTx.date : null;

      let daysElapsed = null;
      if (latestChargeDate) {
        const refMs = new Date(`${effectiveRefDate}T12:00:00Z`).getTime();
        const txMs = new Date(`${latestChargeDate}T12:00:00Z`).getTime();
        if (!isNaN(refMs) && !isNaN(txMs)) {
          daysElapsed = Math.round((refMs - txMs) / (1000 * 60 * 60 * 24));
        }
      }

      if (!isPaused) {
        return {
          status: 'active',
          cancelled: false,
          isLeak: false,
          latestChargeDate,
          daysElapsed,
          windowDays,
          cadence,
          matchingCharges
        };
      }

      // Subscription is paused / 0 CZK: check if charge occurred within the last billing cycle window
      const withinWindow = daysElapsed !== null && daysElapsed >= 0 && daysElapsed <= windowDays;
      if (withinWindow) {
        return {
          status: 'paused_leak',
          cancelled: false,
          isLeak: true,
          latestChargeDate,
          daysElapsed,
          windowDays,
          cadence,
          matchingCharges
        };
      }

      // No charge in the last billing cycle -> Successfully Cancelled
      return {
        status: 'cancelled',
        cancelled: true,
        isLeak: false,
        latestChargeDate,
        daysElapsed,
        windowDays,
        cadence,
        matchingCharges
      };
    },

    /**
     * Compute monthly averages for Variable Expenses (Groceries, Housing non-rent, Transportation)
     * directly from CSV transaction history.
     * @param {Array} transactions
     * @returns {{ groceries: number, housing: number, transportation: number, total: number }}
     */
    computeVariableAveragesFromCSV(transactions = []) {
      const txList = Array.isArray(transactions) ? transactions : [];
      if (txList.length === 0) {
        return { groceries: 0, housing: 0, transportation: 0, total: 0 };
      }

      let groceriesSum = 0;
      const groceriesMonths = new Set();
      let transportSum = 0;
      const transportMonths = new Set();
      let housingSum = 0;
      const housingMonths = new Set();

      const Models = (global.PFD && global.PFD.Models) || null;
      const rates = (global.PFD && global.PFD.state && global.PFD.state.exchangeRates) || null;

      for (const tx of txList) {
        if (!tx || tx.isDeleted || tx.isInternal || Number(tx.amount) >= 0) continue;
        const rawAbs = Math.abs(Number(tx.amount) || 0);
        const txCurr = tx.currency || 'CZK';
        const absAmt = (txCurr !== 'CZK' && Models && typeof Models.convertCurrency === 'function')
          ? Models.convertCurrency(rawAbs, txCurr, 'CZK', rates)
          : rawAbs;
        const ym = typeof tx.date === 'string' && tx.date.length >= 7 ? tx.date.slice(0, 7) : null;
        const cat = String(tx.category || '').toLowerCase();
        const text = `${tx.description || ''} ${tx.merchant || ''} ${tx.notes || ''}`.toLowerCase();

        if (cat === 'groceries') {
          groceriesSum += absAmt;
          if (ym) groceriesMonths.add(ym);
        } else if (cat === 'transport & mobility' || cat === 'transportation') {
          transportSum += absAmt;
          if (ym) transportMonths.add(ym);
        } else if (cat === 'housing') {
          // Exclude Rent standing orders
          const isRentOrder = text.includes('rent') || text.includes('nájem') || text.includes('najem');
          if (!isRentOrder) {
            housingSum += absAmt;
            if (ym) housingMonths.add(ym);
          }
        }
      }

      const groceries = groceriesMonths.size > 0 ? Math.round(groceriesSum / groceriesMonths.size) : 0;
      const housing = housingMonths.size > 0 ? Math.round(housingSum / housingMonths.size) : 0;
      const transportation = transportMonths.size > 0 ? Math.round(transportSum / transportMonths.size) : 0;

      return {
        groceries,
        housing,
        transportation,
        total: groceries + housing + transportation
      };
    },

    /**
     * Compute salary statistics from transactions categorized as 'Salary' over a rolling window (default 6 months).
     * @param {Array} transactions
     * @param {Object} [rates]
     * @param {number} [rollingMonths=6]
     * @returns {{ averageMonthlySalary: number, totalSalary: number, monthsCount: number, txCount: number }}
     */
    computeSalaryStats(transactions = [], rates = null, rollingMonths = 6) {
      const txList = Array.isArray(transactions) ? transactions : [];
      const Models = (global.PFD && global.PFD.Models) || null;
      const monthlyTotals = new Map();
      let undatedTotal = 0;
      let undatedCount = 0;

      for (const tx of txList) {
        if (!tx || tx.isDeleted || tx.isInternal) continue;
        const amt = Number(tx.amount);
        if (!(amt > 0)) continue;
        if (String(tx.category || '').trim().toLowerCase() !== 'salary') continue;

        let amtCzk = amt;
        const curr = tx.currency || 'CZK';
        if (curr !== 'CZK' && Models && typeof Models.convertCurrency === 'function') {
          amtCzk = Models.convertCurrency(amt, curr, 'CZK', rates);
        }

        if (typeof tx.date === 'string' && /^\d{4}-(0[1-9]|1[0-2])/.test(tx.date)) {
          const ym = tx.date.slice(0, 7);
          const entry = monthlyTotals.get(ym) || { total: 0, count: 0 };
          entry.total += amtCzk;
          entry.count += 1;
          monthlyTotals.set(ym, entry);
        } else {
          undatedTotal += amtCzk;
          undatedCount += 1;
        }
      }

      if (monthlyTotals.size === 0) {
        const monthsCount = undatedCount;
        const averageMonthlySalary = monthsCount > 0 ? Math.round((undatedTotal / monthsCount) * 100) / 100 : 0;
        return {
          averageMonthlySalary,
          totalSalary: Math.round(undatedTotal * 100) / 100,
          monthsCount,
          txCount: undatedCount
        };
      }

      const maxWindow = typeof rollingMonths === 'number' && rollingMonths > 0 ? Math.floor(rollingMonths) : 6;
      const sortedMonths = Array.from(monthlyTotals.keys()).sort((a, b) => b.localeCompare(a));
      const [latestYear, latestMonth] = sortedMonths[0].split('-').map(Number);
      const latestMonthIdx = latestYear * 12 + (latestMonth - 1);
      const windowMonths = sortedMonths.filter(ym => {
        const [y, m] = ym.split('-').map(Number);
        const idx = y * 12 + (m - 1);
        return (latestMonthIdx - idx) < maxWindow;
      });

      let totalSalary = 0;
      let txCount = 0;
      for (const ym of windowMonths) {
        const entry = monthlyTotals.get(ym);
        totalSalary += entry.total;
        txCount += entry.count;
      }

      const monthsCount = windowMonths.length;
      const averageMonthlySalary = monthsCount > 0 ? Math.round((totalSalary / monthsCount) * 100) / 100 : 0;

      return {
        averageMonthlySalary,
        totalSalary: Math.round(totalSalary * 100) / 100,
        monthsCount,
        txCount
      };
    },

    /**
     * Compute average monthly salary in CZK from transactions categorized as 'Salary'.
     * @param {Array} transactions
     * @param {Object} [rates]
     * @returns {number}
     */
    computeAverageSalary(transactions = [], rates = null) {
      return this.computeSalaryStats(transactions, rates).averageMonthlySalary;
    },

    /**
     * Calculate monthly budget and Discretionary Budget breakdown.
     * Formula:
     *   Discretionary Budget = (Salary + Active Family Contributions) - Fixed Expenses - Investments - Variable Expenses
     *   Discretionary (After Subs) = Discretionary Budget - Subscriptions
     * @param {Array|Object} recurringState - Array of recurring items or state object with .recurring and .transactions
     * @param {string|boolean} [currencyOrUnused='CZK'] - Target currency ('CZK' or 'EUR') or legacy unused flag
     * @param {string|Object} [activeCurrencyOrRates='CZK'] - Target currency or exchange rates dictionary
     * @param {Object} [ratesArg] - Exchange rates dictionary
     * @returns {Object} Budget breakdown object
     */
    calculateBudget(recurringState, currencyOrUnused, activeCurrencyOrRates, ratesArg) {
      let activeCurrency = 'CZK';
      let rates = ratesArg;
      if (typeof currencyOrUnused === 'string') {
        activeCurrency = currencyOrUnused;
        rates = activeCurrencyOrRates;
      } else if (typeof activeCurrencyOrRates === 'string') {
        activeCurrency = activeCurrencyOrRates;
      } else if (activeCurrencyOrRates && typeof activeCurrencyOrRates === 'object') {
        rates = activeCurrencyOrRates;
      }
      activeCurrency = String(activeCurrency || 'CZK').trim().toUpperCase() || 'CZK';
      if (!rates && recurringState && !Array.isArray(recurringState) && recurringState.exchangeRates) {
        rates = recurringState.exchangeRates;
      }

      // 1. Resolve items array and base take-home pay
      let items = [];
      let baseTakeHome = DEFAULT_TAKE_HOME;
      let salaryMonthsCount = 0;
      let salaryTxCount = 0;

      if (Array.isArray(recurringState)) {
        items = recurringState;
      } else if (recurringState && typeof recurringState === 'object') {
        items = Array.isArray(recurringState.recurring) ? recurringState.recurring : [];
        if (recurringState.budgetBaseline) {
          if (typeof recurringState.budgetBaseline.takeHomePay === 'number') {
            baseTakeHome = recurringState.budgetBaseline.takeHomePay;
          }
        }
        if (Array.isArray(recurringState.transactions)) {
          const salaryStats = this.computeSalaryStats(recurringState.transactions, rates);
          salaryMonthsCount = salaryStats.monthsCount;
          salaryTxCount = salaryStats.txCount;
          if (recurringState.useDynamicSalary !== false && salaryStats.monthsCount > 0) {
            baseTakeHome = salaryStats.averageMonthlySalary;
          }
        }
      }

      const familyList = (recurringState && typeof recurringState === 'object' && Array.isArray(recurringState.familyContributions))
        ? recurringState.familyContributions
        : [];
      const activeFamilyList = familyList.filter(c => c && c.active !== false);
      const familyContribTotal = activeFamilyList.reduce((sum, c) => sum + Math.max(0, Number(c.amount) || 0), 0);

      // 2. Compute total inflow (salary + active family member contributions)
      const takeHome = baseTakeHome + familyContribTotal;

      // 3. Compute group sums (active items only, normalized to CZK base before target currency conversion)
      const Models = (global.PFD && global.PFD.Models) || null;
      let fixedTotal = 0;
      let investmentsTotal = 0;
      let variableTotal = 0;
      let subsTotal = 0;

      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (!item || item.active === false) continue;
        // Cadence takes priority: derive monthly equivalent from cadence-period amount
        const monthlyRawAmount = this.getMonthlyAmount(item);
        const itemCurr = String(item.currency || 'CZK').trim().toUpperCase();
        const amount = (itemCurr !== 'CZK' && Models && typeof Models.convertCurrency === 'function')
          ? Models.convertCurrency(monthlyRawAmount, itemCurr, 'CZK', rates)
          : monthlyRawAmount;

        if (item.group === 'fixed') {
          fixedTotal += amount;
        } else if (item.group === 'investment') {
          investmentsTotal += amount;
        } else if (item.group === 'variable') {
          variableTotal += amount;
        } else if (item.group === 'subscription') {
          subsTotal += amount;
        }
      }

      // 4. Discretionary Budget formulas
      const totalCommitments = fixedTotal + investmentsTotal + variableTotal + subsTotal;
      const discretionaryBudget = takeHome - fixedTotal - investmentsTotal - variableTotal;
      const discretionaryAfterSubs = discretionaryBudget - subsTotal;

      // 5. Currency conversion if target is not CZK
      const shouldConvert = activeCurrency && activeCurrency !== 'CZK' && Models && typeof Models.convertCurrency === 'function';

      const convert = (val) => {
        if (!shouldConvert) return val;
        return Models.convertCurrency(val, 'CZK', activeCurrency, rates);
      };

      const roundedSalary = Math.round(convert(baseTakeHome) * 100) / 100;
      const roundedFamilyTotal = Math.round(convert(familyContribTotal) * 100) / 100;
      const roundedTakeHome = Math.round(convert(takeHome) * 100) / 100;
      const roundedDiscretionary = Math.round(convert(discretionaryBudget) * 100) / 100;
      const roundedDiscretionaryAfterSubs = Math.round(convert(discretionaryAfterSubs) * 100) / 100;

      return {
        salary: roundedSalary,
        salaryMonthsCount,
        salaryTxCount,
        familyContributionsTotal: roundedFamilyTotal,
        activeFamilyCount: activeFamilyList.length,
        totalFamilyCount: familyList.length,
        takeHome: roundedTakeHome,
        fixedTotal: Math.round(convert(fixedTotal) * 100) / 100,
        investmentsTotal: Math.round(convert(investmentsTotal) * 100) / 100,
        variableTotal: Math.round(convert(variableTotal) * 100) / 100,
        subsTotal: Math.round(convert(subsTotal) * 100) / 100,
        totalCommitments: Math.round(convert(totalCommitments) * 100) / 100,
        discretionaryBudget: roundedDiscretionary,
        discretionaryAfterSubs: roundedDiscretionaryAfterSubs,
        // Backward-compatible aliases
        guiltFreeBeforeSubs: roundedDiscretionary,
        guiltFreeAfterSubs: roundedDiscretionaryAfterSubs,
        currency: activeCurrency || 'CZK'
      };
    },

    /**
     * Smart Suggestion Engine
     * Evaluates transaction history against current recurring budget to surface:
     * - Active charges for subscriptions marked as paused (0) in budget ONLY if billed within their last cadence window
     * - Unbudgeted recurring candidates (Spotify, Netflix, YouTube, Apple, iCloud, Google One, Amazon Prime, Disney+)
     *
     * @param {Array} transactions - Full transactions array
     * @param {Array|Object} recurringState - Recurring items or application state
     * @param {Array|string} [dismissedOrRefDate] - Optional dismissed IDs array or referenceDate string
     * @returns {Array<Object>} List of actionable suggestions
     */
    generateSuggestions(transactions, recurringState, dismissedOrRefDate = null) {
      if (!Array.isArray(transactions) || transactions.length === 0) {
        return [];
      }

      let items = [];
      let dismissedIds = [];
      let referenceDate = null;

      if (Array.isArray(dismissedOrRefDate)) {
        dismissedIds = dismissedOrRefDate;
      } else if (typeof dismissedOrRefDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dismissedOrRefDate)) {
        referenceDate = dismissedOrRefDate;
      }
      if (!referenceDate) {
        referenceDate = getDynamicReferenceDate(transactions);
      }

      if (Array.isArray(recurringState)) {
        items = recurringState;
      } else if (recurringState && typeof recurringState === 'object') {
        items = Array.isArray(recurringState.recurring) ? recurringState.recurring : [];
        if (recurringState.settings && Array.isArray(recurringState.settings.dismissedSuggestionIds)) {
          dismissedIds = recurringState.settings.dismissedSuggestionIds;
        }
      }

      const suggestions = [];

      // Helper: O(1) lookup if suggestion is already dismissed
      const dismissedSet = new Set(dismissedIds);
      const isDismissed = (id) => dismissedSet.has(id);

      // Single-pass pre-index of debit transactions with pre-lowercased text
      const nonInternalDebits = [];
      for (let i = 0; i < transactions.length; i++) {
        const t = transactions[i];
        if (!t || t.isDeleted || t.amount >= 0 || t.isInternal) continue;
        nonInternalDebits.push({
          tx: t,
          text: `${t.description || ''} ${t.merchant || ''} ${t.notes || ''}`.toLowerCase(),
          descMerch: `${t.description || ''} ${t.merchant || ''}`.toLowerCase()
        });
      }

      // Helper: find latest matching transaction in O(N) without sorting
      const findLatestMatch = (list, predicate) => {
        let latest = null;
        let count = 0;
        for (let i = 0; i < list.length; i++) {
          const entry = list[i];
          if (predicate(entry)) {
            count++;
            const d = entry.tx.date || '';
            if (!latest || d > (latest.date || '')) {
              latest = entry.tx;
            }
          }
        }
        return { latest, count };
      };

      // =========================================================================
      // 1. PAUSED SUBSCRIPTIONS WITH ACTIVE CHARGES IN LAST BILLING CYCLE
      // =========================================================================
      for (let i = 0; i < items.length; i++) {
        const existing = items[i];
        if (!existing || existing.group !== 'subscription') continue;
        if (!(existing.active === false || Number(existing.amount || 0) === 0)) continue;

        const slug = String(existing.id || existing.name || i).toLowerCase().replace(/[^a-z0-9]+/g, '_');
        const sugId = `sug_${slug}_active`;
        if (isDismissed(sugId)) continue;

        const evalStatus = this.evaluateSubscriptionStatus(existing, nonInternalDebits, referenceDate);
        if (evalStatus.isLeak && evalStatus.matchingCharges.length > 0) {
          const charges = evalStatus.matchingCharges;
          const targetCurr = existing.currency || 'CZK';
          const Models = (global.PFD && global.PFD.Models) || null;
          const rates = (recurringState && !Array.isArray(recurringState) && recurringState.exchangeRates) ||
            (global.PFD && global.PFD.state && global.PFD.state.exchangeRates) || null;
          const avg = charges.reduce((s, t) => {
            const raw = Math.abs(Number(t.amount) || 0);
            const tCurr = t.currency || 'CZK';
            const converted = (tCurr !== targetCurr && Models && typeof Models.convertCurrency === 'function')
              ? Models.convertCurrency(raw, tCurr, targetCurr, rates)
              : raw;
            return s + converted;
          }, 0) / charges.length;
          const suggestedAmount = Math.round(avg * 100) / 100;

          suggestions.push({
            id: sugId,
            type: 'paused_active',
            badge: 'Paused with Charges',
            badgeType: 'purple',
            title: `Activate ${existing.name}`,
            merchant: existing.name,
            targetItemId: existing.id,
            group: 'subscription',
            currentAmount: existing.amount,
            suggestedAmount,
            difference: suggestedAmount,
            currency: existing.currency || 'CZK',
            action: 'activate',
            latestChargeDate: evalStatus.latestChargeDate,
            daysElapsed: evalStatus.daysElapsed,
            cadence: evalStatus.cadence,
            reason: `${existing.name} is marked as paused, but was charged on ${evalStatus.latestChargeDate} (${evalStatus.daysElapsed} days ago, within ${evalStatus.cadence} ${evalStatus.windowDays}d cycle).`
          });
        }
      }

      // =========================================================================
      // 2. NEW CANDIDATE DETECTOR (Generic Popular Subscriptions)
      // =========================================================================
      const candidateDefs = [
        {
          id: 'sug_candidate_spotify',
          match: 'spotify',
          title: 'Add Spotify to Subscriptions',
          merchant: 'Spotify',
          group: 'subscription',
          paidFrom: 'credit',
          reason: 'Recurring music streaming charges detected for Spotify.'
        },
        {
          id: 'sug_candidate_netflix',
          match: 'netflix',
          title: 'Add Netflix to Subscriptions',
          merchant: 'Netflix',
          group: 'subscription',
          paidFrom: 'credit',
          reason: 'Recurring streaming charges detected for Netflix.'
        },
        {
          id: 'sug_candidate_youtube',
          match: 'youtube',
          title: 'Add YouTube to Subscriptions',
          merchant: 'YouTube',
          group: 'subscription',
          paidFrom: 'credit',
          reason: 'Recurring charges detected for YouTube.'
        },
        {
          id: 'sug_candidate_apple',
          match: 'apple.com/bill',
          title: 'Add Apple Services to Subscriptions',
          merchant: 'Apple',
          group: 'subscription',
          paidFrom: 'credit',
          reason: 'Recurring subscription charges detected for Apple.'
        },
        {
          id: 'sug_candidate_google_one',
          match: 'google one',
          title: 'Add Google One to Subscriptions',
          merchant: 'Google One',
          group: 'subscription',
          paidFrom: 'credit',
          reason: 'Recurring cloud storage charges detected for Google One.'
        },
        {
          id: 'sug_candidate_amazon_prime',
          match: 'amazon prime',
          title: 'Add Amazon Prime to Subscriptions',
          merchant: 'Amazon Prime',
          group: 'subscription',
          paidFrom: 'credit',
          reason: 'Recurring membership charges detected for Amazon Prime.'
        },
        {
          id: 'sug_candidate_disney',
          match: 'disney',
          title: 'Add Disney+ to Subscriptions',
          merchant: 'Disney+',
          group: 'subscription',
          paidFrom: 'credit',
          reason: 'Recurring streaming charges detected for Disney+.'
        },
        {
          id: 'sug_candidate_icloud',
          match: 'icloud',
          title: 'Add iCloud to Subscriptions',
          merchant: 'iCloud',
          group: 'subscription',
          paidFrom: 'credit',
          reason: 'Recurring cloud storage charges detected for iCloud.'
        }
      ];

      for (let i = 0; i < candidateDefs.length; i++) {
        const cDef = candidateDefs[i];
        if (isDismissed(cDef.id)) continue;

        // Skip if already tracked in recurring budget
        const merchantLower = String(cDef.merchant || '').toLowerCase();
        const alreadyTracked = items.some(r => {
          if (!r) return false;
          const nameLower = String(r.name || '').toLowerCase();
          if (!nameLower) return false;
          return nameLower.includes(cDef.match) || (merchantLower && nameLower.includes(merchantLower));
        });
        if (alreadyTracked) continue;

        // Look for matching debit transactions (O(N) without sorting)
        const { latest: latestCandidate, count: candidateCount } = findLatestMatch(
          nonInternalDebits,
          ({ descMerch }) => descMerch.includes(cDef.match)
        );

        if (latestCandidate && candidateCount > 0) {
          const latestAmount = Math.abs(latestCandidate.amount);
          const candidateCurrency = (latestCandidate.currency || 'EUR').toUpperCase();
          suggestions.push({
            id: cDef.id,
            type: 'new_candidate',
            badge: 'New Candidate',
            badgeType: 'primary',
            title: cDef.title,
            merchant: cDef.merchant,
            targetItemId: null,
            group: cDef.group,
            paidFrom: cDef.paidFrom,
            currentAmount: 0,
            suggestedAmount: latestAmount,
            difference: latestAmount,
            currency: candidateCurrency,
            action: 'add',
            reason: `${cDef.reason} (${candidateCount} transaction(s) found, latest: ${latestAmount} ${candidateCurrency}).`
          });
        }
      }

      return suggestions;
    },

    // Alias for PROJECT.md contract compatibility
    generateSmartSuggestions(transactions, recurringState, dismissedOrRefDate = null) {
      return this.generateSuggestions(transactions, recurringState, dismissedOrRefDate);
    },

    /**
     * Accept a smart suggestion:
     * - Updates existing recurring item or adds new item
     * - Marks suggestion as handled/dismissed
     * - Saves state to LocalStorage
     * @param {Object|string} suggestion - Suggestion object or suggestion ID
     * @param {Object} state - Full application state
     * @returns {Object} Updated state
     */
    acceptSuggestion(suggestion, state) {
      if (!state) return null;

      let sug = suggestion;
      if (typeof suggestion === 'string') {
        const all = this.generateSuggestions(state.transactions || [], state);
        sug = all.find(s => s.id === suggestion);
      }
      if (!sug) return state;

      // 1. Perform recurring modification
      if (!Array.isArray(state.recurring)) {
        state.recurring = [];
      }
      if (sug.action === 'update' || sug.action === 'activate') {
        const item = state.recurring.find(r => r && r.id === sug.targetItemId);
        if (item) {
          const prevAmt = item.amount;
          const itemCurr = String(item.currency || 'CZK').trim().toUpperCase();
          const sugCurr = String(sug.currency || itemCurr).trim().toUpperCase();
          const Models = (global.PFD && global.PFD.Models) || null;
          let resolvedAmount = sug.suggestedAmount;
          if (sugCurr !== itemCurr && Models && typeof Models.convertCurrency === 'function') {
            resolvedAmount = Math.round(Models.convertCurrency(Number(sug.suggestedAmount) || 0, sugCurr, itemCurr, state.exchangeRates) * 100) / 100;
          }
          item.amount = resolvedAmount;
          item.active = true;
          item.aiCsvDerived = true;
          item.aiCsvAction = 'adjusted';
          item.aiCsvExplanation = sug.reason || `Adjusted from ${prevAmt} to ${resolvedAmount} ${itemCurr} based on recurring CSV transaction analysis.`;
          if (sug.notes) item.notes = sug.notes;
        }
      } else if (sug.action === 'add') {
        const newItem = {
          id: 'rec_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
          name: sug.merchant || sug.title,
          group: sug.group || 'subscription',
          amount: sug.suggestedAmount,
          currency: sug.currency || 'CZK',
          paidFrom: sug.paidFrom || 'credit',
          cadence: sug.cadence || 'monthly',
          active: true,
          aiCsvDerived: true,
          aiCsvAction: 'added',
          aiCsvExplanation: sug.reason || `Detected as a recurring merchant in imported CSV transactions (${sug.suggestedAmount} ${sug.currency || 'CZK'}/mo).`,
          notes: 'Added from smart suggestion'
        };
        state.recurring.push(newItem);
      }

      // 2. Mark suggestion as dismissed so it disappears from suggestions panel
      this.dismissSuggestion(sug.id, state);

      return state;
    },

    /**
     * Dismiss a smart suggestion
     * @param {string} suggestionId
     * @param {Object} state
     * @returns {Object} Updated state
     */
    dismissSuggestion(suggestionId, state) {
      if (!state) return null;

      state.settings = state.settings || {};
      state.settings.dismissedSuggestionIds = state.settings.dismissedSuggestionIds || [];

      if (!state.settings.dismissedSuggestionIds.includes(suggestionId)) {
        state.settings.dismissedSuggestionIds.push(suggestionId);
      }

      if (global.PFD && global.PFD.Storage && typeof global.PFD.Storage.saveState === 'function') {
        global.PFD.Storage.saveState(state);
      }

      return state;
    },

    /**
     * Add a new recurring item
     * @param {Object} item - { name, group, amount, currency, paidFrom, cadence, active, notes }
     * @param {Object} state - Application state
     * @returns {Object} New recurring item
     */
    addRecurringItem(item, state) {
      if (!state || !Array.isArray(state.recurring)) return null;

      const newItem = {
        id: item.id || ('rec_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5)),
        name: String(item.name || '').trim() || 'Untitled Expense',
        group: VALID_GROUPS.includes(item.group) ? item.group : 'subscription',
        amount: Math.abs(parseFloat(item.amount) || 0),
        currency: item.currency || 'CZK',
        paidFrom: item.paidFrom || 'credit',
        cadence: VALID_CADENCES.includes(item.cadence) ? item.cadence : 'monthly',
        active: item.active !== false,
        notes: String(item.notes || '').trim()
      };
      if (item.aiCsvDerived) {
        newItem.aiCsvDerived = true;
        newItem.aiCsvAction = item.aiCsvAction || 'added';
        newItem.aiCsvExplanation = item.aiCsvExplanation || 'Added automatically from CSV analysis.';
      }

      state.recurring.push(newItem);

      if (global.PFD && global.PFD.Storage && typeof global.PFD.Storage.saveState === 'function') {
        global.PFD.Storage.saveState(state);
      }

      return newItem;
    },

    /**
     * Update an existing recurring item
     * @param {string} itemId
     * @param {Object} itemData
     * @param {Object} state
     * @returns {Object|null} Updated recurring item
     */
    updateRecurringItem(itemId, itemData, state) {
      if (!state || !Array.isArray(state.recurring)) return null;

      const idx = state.recurring.findIndex(r => r.id === itemId);
      if (idx === -1) return null;

      const current = state.recurring[idx];
      const updated = Object.assign({}, current, {
        name: itemData.name !== undefined ? String(itemData.name).trim() : current.name,
        group: itemData.group !== undefined && VALID_GROUPS.includes(itemData.group) ? itemData.group : current.group,
        amount: itemData.amount !== undefined ? Math.abs(parseFloat(itemData.amount) || 0) : current.amount,
        currency: itemData.currency !== undefined ? itemData.currency : (current.currency || 'CZK'),
        paidFrom: itemData.paidFrom !== undefined ? itemData.paidFrom : current.paidFrom,
        cadence: itemData.cadence !== undefined && VALID_CADENCES.includes(itemData.cadence) ? itemData.cadence : (current.cadence || 'monthly'),
        active: itemData.active !== undefined ? !!itemData.active : current.active,
        notes: itemData.notes !== undefined ? String(itemData.notes).trim() : current.notes,
        isEdited: true
      });
      if (itemData.aiCsvDerived !== undefined) updated.aiCsvDerived = !!itemData.aiCsvDerived;
      if (itemData.aiCsvAction !== undefined) updated.aiCsvAction = String(itemData.aiCsvAction);
      if (itemData.aiCsvExplanation !== undefined) updated.aiCsvExplanation = String(itemData.aiCsvExplanation);

      state.recurring[idx] = updated;

      if (global.PFD && global.PFD.Storage && typeof global.PFD.Storage.saveState === 'function') {
        global.PFD.Storage.saveState(state);
      }

      return updated;
    },

    /**
     * Automatically derive and synchronize recurring budget items (Fixed, Variable,
     * Investments, Subscriptions) from imported CSV transactions.
     * - Never overwrites user-created or manually edited (`isEdited`) recurring items.
     * - Avoids duplicating items already tracked manually in the same group.
     * - Respects `state.settings.dismissedAutoRecurringIds` when a user deletes an auto item.
     * @param {Object} state - Full application state
     * @returns {boolean} True if state.recurring was modified
     */
    syncFromTransactions(state) {
      if (!state || typeof state !== 'object' || !Array.isArray(state.transactions)) {
        return false;
      }
      state.recurring = Array.isArray(state.recurring) ? state.recurring : [];
      const activeOutflows = state.transactions.filter(
        t => t && !t.isDeleted && !t.isInternal && Number(t.amount) < 0 && String(t.category || '').trim() !== 'Internal Transfer'
      );

      const dismissedAuto = new Set(
        Array.isArray(state.settings && state.settings.dismissedAutoRecurringIds)
          ? state.settings.dismissedAutoRecurringIds
          : []
      );

      const Models = (global.PFD && global.PFD.Models) || null;
      const rates = state.exchangeRates || (global.PFD && global.PFD.state && global.PFD.state.exchangeRates) || null;
      const defaultCurr = String((state.settings && state.settings.currency) || 'EUR').trim().toUpperCase();

      const stripAccents = (str) => String(str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
      const slugify = (str) => stripAccents(str).replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 48);

      const toCzk = (amt, curr) => {
        const c = String(curr || 'CZK').trim().toUpperCase();
        if (c === 'CZK' || !Models || typeof Models.convertCurrency !== 'function') return amt;
        return Models.convertCurrency(amt, c, 'CZK', rates);
      };
      const fromCzk = (amtCzk, curr) => {
        const c = String(curr || 'CZK').trim().toUpperCase();
        if (c === 'CZK' || !Models || typeof Models.convertCurrency !== 'function') return amtCzk;
        return Models.convertCurrency(amtCzk, 'CZK', c, rates);
      };

      const cleanMerchantLabel = (tx) => {
        const raw = String(tx.merchant || tx.counterpartyName || tx.description || '').trim();
        if (!raw) return 'Recurring Expense';
        let label = raw.replace(/^(sumup|gopay|comgate|paypal|sq|zettle|stripe|barion)\s*[\*\-:]+\s*/i, '').trim();
        if (label.length > 42) label = label.slice(0, 42).trim();
        return label || raw;
      };

      const normalizeStem = (str) => {
        let s = stripAccents(str);
        s = s.replace(/^(sumup|gopay|comgate|paypal|sq|zettle|stripe|barion)\s*[\*\-:]+\s*/i, '');
        s = s.replace(/\b(s\.?\s*r\.?\s*o\.?|a\.?\s*s\.?|gmbh|ltd|llc|inc|corp|plc|cz|sk|eu|uk|us|de)\b/g, ' ');
        s = s.replace(/[#*_/\\|,.;:()\[\]{}]+/g, ' ');
        s = s.replace(/\b\d+[a-z0-9\-]*\b/g, ' ');
        s = s.replace(/\b(praha|prague|brno|ostrava|plzen|bratislava|wien|vienna|berlin|london)\b/g, ' ');
        return s.replace(/\s+/g, ' ').trim();
      };

      const inferCadence = (dates) => {
        const uniq = Array.from(new Set(dates.filter(d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)))).sort();
        if (uniq.length < 2) return { cadence: 'monthly', divisor: 1 };
        const gaps = [];
        for (let i = 1; i < uniq.length; i++) {
          const ms = new Date(`${uniq[i]}T12:00:00Z`).getTime() - new Date(`${uniq[i - 1]}T12:00:00Z`).getTime();
          const days = Math.round(ms / (1000 * 60 * 60 * 24));
          if (days > 5) gaps.push(days);
        }
        if (gaps.length === 0) return { cadence: 'monthly', divisor: 1 };
        gaps.sort((a, b) => a - b);
        const median = gaps[Math.floor(gaps.length / 2)];
        if (median >= 300) return { cadence: 'annually', divisor: 12 };
        if (median >= 150) return { cadence: 'bi-annually', divisor: 6 };
        if (median >= 70) return { cadence: 'quarterly', divisor: 3 };
        return { cadence: 'monthly', divisor: 1 };
      };

      const dominantCurrency = (txs) => {
        const counts = Object.create(null);
        let best = defaultCurr;
        let bestCnt = 0;
        for (const t of txs) {
          const c = String(t.currency || defaultCurr).trim().toUpperCase();
          counts[c] = (counts[c] || 0) + 1;
          if (counts[c] > bestCnt) {
            bestCnt = counts[c];
            best = c;
          }
        }
        return best;
      };

      const isManualItem = (r) => r && (!r.aiCsvDerived || r.isEdited === true);
      const manualItems = state.recurring.filter(isManualItem);

      const isCoveredByManual = (group, displayName, monthlyCzk, roleTokens = []) => {
        const cName = stripAccents(displayName);
        for (const m of manualItems) {
          if (m.group !== group) continue;
          const mName = stripAccents(m.name);
          if (mName && cName && (mName.includes(cName) || cName.includes(mName))) return true;
          if (roleTokens.length > 0 && roleTokens.some(tok => mName.includes(tok))) return true;
          if (monthlyCzk > 0) {
            const mMonthly = Math.abs(this.getMonthlyAmount(m));
            const mCzk = toCzk(mMonthly, m.currency || 'CZK');
            if (mCzk > 0 && Math.abs(mCzk - monthlyCzk) / Math.max(mCzk, monthlyCzk) <= 0.05) {
              return true;
            }
          }
        }
        return false;
      };

      const allMonths = new Set();
      for (const t of activeOutflows) {
        if (typeof t.date === 'string' && t.date.length >= 7) allMonths.add(t.date.slice(0, 7));
      }
      const totalMonths = Math.max(1, allMonths.size || 1);
      const refDate = getDynamicReferenceDate(state.transactions);
      const refMs = new Date(`${refDate}T12:00:00Z`).getTime();

      const existingByIdPre = new Map(state.recurring.filter(r => r && r.id).map(r => [r.id, r]));
      const getExcludedSet = (itemId) => {
        const ex = existingByIdPre.get(itemId);
        return new Set(Array.isArray(ex && ex.excludedTxIds) ? ex.excludedTxIds.map(String) : []);
      };

      const desiredItems = [];
      const absorbedFixedTxIds = new Set();

      // -----------------------------------------------------------------------
      // 1. FIXED EXPENSES (Rent/Mortgage, Utilities/Telecom, Insurance, Standing Orders)
      // -----------------------------------------------------------------------
      const fixedGroups = new Map();
      const nonFixedCategories = new Set(['investments', 'groceries', 'dining & cafes', 'food delivery', 'shopping', 'subscriptions', 'transfers', 'deposit', 'other']);

      for (const tx of activeOutflows) {
        const cat = stripAccents(tx.category);
        const text = stripAccents(`${tx.merchant || ''} ${tx.description || ''} ${tx.notes || ''} ${tx.rawTxType || ''}`);
        const isHousingOrUtil = cat === 'housing' || cat === 'utilities';
        const isInsurance = cat === 'taxes & bank fees' && /(pojist|insurance|allianz|kooperativa|generali|uniqa|axa|pillow)/.test(text);
        const isStandingOrder = tx.accountType !== 'credit' && !nonFixedCategories.has(cat) &&
          /(trvaly prikaz|inkaso|sipo|standing order|direct debit)/.test(text);

        if (!isHousingOrUtil && !isInsurance && !isStandingOrder) continue;

        const cpAcc = stripAccents(tx.counterpartyAccount);
        const stem = normalizeStem(tx.merchant || tx.counterpartyName || tx.description);
        const key = cpAcc || stem || slugify(tx.description || tx.merchant || 'fixed');
        if (!key) continue;

        if (!fixedGroups.has(key)) fixedGroups.set(key, []);
        fixedGroups.get(key).push(tx);
      }

      for (const [key, groupTxs] of fixedGroups.entries()) {
        const months = new Set(groupTxs.map(t => (typeof t.date === 'string' && t.date.length >= 7 ? t.date.slice(0, 7) : '')).filter(Boolean));
        const combinedText = stripAccents(groupTxs.map(t => `${t.merchant || ''} ${t.description || ''} ${t.notes || ''}`).join(' '));
        const isRentOrMortgage = /(^|[^a-z0-9])(rent|najem|najemne|pronajem|mortgage|hypotek|svj|fond oprav)($|[^a-z0-9])/.test(combinedText);
        const isSingleMonthDataset = totalMonths <= 1;

        if (!(isRentOrMortgage || months.size >= 2 || isSingleMonthDataset)) continue;

        const label = cleanMerchantLabel(groupTxs[0]);
        const id = `auto_fixed_${slugify(label || key) || slugify(key)}`;
        if (dismissedAuto.has(id)) continue;

        const excludedSet = getExcludedSet(id);
        const includedTxs = groupTxs.filter(t => !excludedSet.has(String(t.id)));
        const calcTxs = includedTxs;
        const calcMonths = new Set(calcTxs.map(t => (typeof t.date === 'string' && t.date.length >= 7 ? t.date.slice(0, 7) : '')).filter(Boolean));
        const { cadence, divisor } = inferCadence((calcTxs.length > 0 ? calcTxs : groupTxs).map(t => t.date));
        const curr = dominantCurrency(calcTxs.length > 0 ? calcTxs : groupTxs);
        const totalCzk = calcTxs.reduce((s, t) => s + toCzk(Math.abs(Number(t.amount) || 0), t.currency || 'CZK'), 0);
        const perChargeCzk = calcTxs.length > 0 ? (totalCzk / calcTxs.length) : 0;
        const monthlyCzk = calcTxs.length > 0
          ? (divisor > 1 ? (perChargeCzk / divisor) : (totalCzk / Math.max(1, calcMonths.size || 1)))
          : 0;
        const cadenceAmt = Math.round(fromCzk(divisor > 1 ? perChargeCzk : monthlyCzk, curr) * 100) / 100;
        if (!(cadenceAmt > 0) && excludedSet.size === 0) continue;

        const roleTokens = isRentOrMortgage ? ['rent', 'najem', 'housing', 'mortgage', 'hypotek'] : [];
        if (isCoveredByManual('fixed', label, monthlyCzk, roleTokens)) {
          groupTxs.forEach(t => { if (t.id) absorbedFixedTxIds.add(t.id); });
          continue;
        }

        groupTxs.forEach(t => { if (t.id) absorbedFixedTxIds.add(t.id); });
        desiredItems.push({
          id,
          name: label,
          group: 'fixed',
          amount: cadenceAmt,
          currency: curr,
          paidFrom: groupTxs[0].accountType === 'credit' ? 'credit' : 'main',
          cadence,
          active: true,
          aiCsvDerived: true,
          aiCsvAction: 'added',
          aiCsvExplanation: `Auto-detected ${cadence} fixed expense from ${calcTxs.length} of ${groupTxs.length} CSV transaction(s) across ${Math.max(1, calcMonths.size)} month(s).`,
          sourceTxIds: groupTxs.map(t => t.id).filter(Boolean),
          excludedTxIds: Array.from(excludedSet),
          notes: 'Auto-detected from CSV'
        });
      }

      // -----------------------------------------------------------------------
      // 2. VARIABLE EXPENSES (Groceries, Transport & Mobility, Non-fixed Housing)
      // -----------------------------------------------------------------------
      const varBuckets = {
        var_groceries: { name: 'Groceries', txs: [], roleTokens: ['grocer', 'potravin', 'supermarket'] },
        var_transportation: { name: 'Transport & Mobility', txs: [], roleTokens: ['transport', 'transit', 'doprav'] },
        var_housing: { name: 'Housing & Utilities (Variable)', txs: [], roleTokens: ['housing', 'utilities', 'bydlen'] }
      };

      for (const tx of activeOutflows) {
        const cat = stripAccents(tx.category);
        if (cat === 'groceries') {
          varBuckets.var_groceries.txs.push(tx);
        } else if (cat === 'transport & mobility' || cat === 'transportation') {
          varBuckets.var_transportation.txs.push(tx);
        } else if ((cat === 'housing' || cat === 'utilities') && !absorbedFixedTxIds.has(tx.id)) {
          const text = stripAccents(`${tx.description || ''} ${tx.merchant || ''} ${tx.notes || ''}`);
          if (!/(^|[^a-z0-9])(rent|najem|najemne|mortgage|hypotek)($|[^a-z0-9])/.test(text)) {
            varBuckets.var_housing.txs.push(tx);
          }
        }
      }

      for (const [varId, bucket] of Object.entries(varBuckets)) {
        if (bucket.txs.length === 0 || dismissedAuto.has(varId)) continue;
        const excludedSet = getExcludedSet(varId);
        const calcTxs = bucket.txs.filter(t => !excludedSet.has(String(t.id)));
        const months = new Set(calcTxs.map(t => (typeof t.date === 'string' && t.date.length >= 7 ? t.date.slice(0, 7) : '')).filter(Boolean));
        const curr = dominantCurrency(calcTxs.length > 0 ? calcTxs : bucket.txs);
        const sumCzk = calcTxs.reduce((s, t) => s + toCzk(Math.abs(Number(t.amount) || 0), t.currency || 'CZK'), 0);
        const avgCzk = calcTxs.length > 0 ? (sumCzk / Math.max(1, months.size || 1)) : 0;
        const avgAmt = Math.round(fromCzk(avgCzk, curr) * 100) / 100;
        if (!(avgAmt > 0) && excludedSet.size === 0) continue;
        if (isCoveredByManual('variable', bucket.name, avgCzk, bucket.roleTokens)) continue;

        desiredItems.push({
          id: varId,
          name: bucket.name,
          group: 'variable',
          amount: avgAmt,
          currency: curr,
          paidFrom: bucket.txs[0].accountType === 'credit' ? 'credit' : 'main',
          cadence: 'monthly',
          active: true,
          aiCsvDerived: true,
          aiCsvAction: 'added',
          aiCsvExplanation: `Average monthly ${bucket.name} spend across ${Math.max(1, months.size)} active month(s) (${calcTxs.length} of ${bucket.txs.length} CSV debit(s)).`,
          sourceTxIds: bucket.txs.map(t => t.id).filter(Boolean),
          excludedTxIds: Array.from(excludedSet),
          notes: 'Auto-calculated from CSV'
        });
      }

      // -----------------------------------------------------------------------
      // 3. MONTHLY INVESTMENTS (Brokerages, ETFs, Pension Transfers)
      // -----------------------------------------------------------------------
      const invGroups = new Map();
      for (const tx of activeOutflows) {
        const isInv = stripAccents(tx.category) === 'investments' || tx.isInvestmentTransfer === true;
        if (!isInv) continue;
        const cpAcc = stripAccents(tx.counterpartyAccount);
        const stem = normalizeStem(tx.merchant || tx.counterpartyName || tx.description);
        const key = cpAcc || stem || 'investments';
        if (!invGroups.has(key)) invGroups.set(key, []);
        invGroups.get(key).push(tx);
      }

      for (const [key, groupTxs] of invGroups.entries()) {
        const label = cleanMerchantLabel(groupTxs[0]);
        const id = `auto_inv_${slugify(label || key) || slugify(key)}`;
        if (dismissedAuto.has(id)) continue;

        const excludedSet = getExcludedSet(id);
        const calcTxs = groupTxs.filter(t => !excludedSet.has(String(t.id)));
        const months = new Set(calcTxs.map(t => (typeof t.date === 'string' && t.date.length >= 7 ? t.date.slice(0, 7) : '')).filter(Boolean));
        const curr = dominantCurrency(calcTxs.length > 0 ? calcTxs : groupTxs);
        const sumCzk = calcTxs.reduce((s, t) => s + toCzk(Math.abs(Number(t.amount) || 0), t.currency || 'CZK'), 0);
        const denom = (months.size >= 2 || totalMonths <= 2) ? Math.max(1, months.size || 1) : totalMonths;
        const avgCzk = calcTxs.length > 0 ? (sumCzk / denom) : 0;
        const avgAmt = Math.round(fromCzk(avgCzk, curr) * 100) / 100;
        if (!(avgAmt > 0) && excludedSet.size === 0) continue;
        if (isCoveredByManual('investment', label, avgCzk, ['monthly investing'])) continue;

        desiredItems.push({
          id,
          name: label,
          group: 'investment',
          amount: avgAmt,
          currency: curr,
          paidFrom: groupTxs[0].accountType === 'credit' ? 'credit' : 'main',
          cadence: 'monthly',
          active: true,
          aiCsvDerived: true,
          aiCsvAction: 'added',
          aiCsvExplanation: `Average monthly investment transfer from ${calcTxs.length} of ${groupTxs.length} CSV transaction(s) across ${Math.max(1, months.size)} month(s).`,
          sourceTxIds: groupTxs.map(t => t.id).filter(Boolean),
          excludedTxIds: Array.from(excludedSet),
          notes: 'Auto-detected from CSV'
        });
      }

      // -----------------------------------------------------------------------
      // 4. ACTIVE SUBSCRIPTIONS (Categorized as 'Subscriptions')
      // -----------------------------------------------------------------------
      const subGroups = new Map();
      for (const tx of activeOutflows) {
        if (stripAccents(tx.category) !== 'subscriptions') continue;
        const stem = normalizeStem(tx.merchant || tx.counterpartyName || tx.description);
        const key = stem || slugify(tx.merchant || tx.description || 'subscription');
        if (!key) continue;
        if (!subGroups.has(key)) subGroups.set(key, []);
        subGroups.get(key).push(tx);
      }

      for (const [key, groupTxs] of subGroups.entries()) {
        const sortedDescAll = groupTxs.slice().sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
        const latestAll = sortedDescAll[0];
        const label = cleanMerchantLabel(latestAll);
        const id = `auto_sub_${slugify(label || key) || slugify(key)}`;
        if (dismissedAuto.has(id)) continue;

        const excludedSet = getExcludedSet(id);
        const calcTxs = sortedDescAll.filter(t => !excludedSet.has(String(t.id)));
        const latest = calcTxs[0] || latestAll;
        const { cadence, divisor } = inferCadence((calcTxs.length > 0 ? calcTxs : groupTxs).map(t => t.date));
        const curr = String(latest.currency || dominantCurrency(calcTxs.length > 0 ? calcTxs : groupTxs)).trim().toUpperCase();
        const latestAmt = calcTxs.length > 0
          ? Math.round(Math.abs(Number(latest.amount) || 0) * 100) / 100
          : 0;
        const monthlyAmt = latestAmt / divisor;
        if (!(latestAmt > 0) && excludedSet.size === 0) continue;

        const monthlyCzk = toCzk(monthlyAmt, curr);
        if (isCoveredByManual('subscription', label, monthlyCzk)) continue;

        // Mark active if billed within 1.5x cadence lookback window (or if single-month import)
        let isActive = calcTxs.length > 0;
        if (isActive && latest.date && /^\d{4}-\d{2}-\d{2}$/.test(latest.date) && !isNaN(refMs)) {
          const txMs = new Date(`${latest.date}T12:00:00Z`).getTime();
          const daysElapsed = Math.round((refMs - txMs) / (1000 * 60 * 60 * 24));
          const windowDays = Math.round((CADENCE_LOOKBACK_DAYS[cadence] || 35) * 1.5);
          if (daysElapsed > windowDays) isActive = false;
        }

        desiredItems.push({
          id,
          name: label,
          group: 'subscription',
          amount: latestAmt,
          currency: curr,
          paidFrom: latest.accountType === 'credit' ? 'credit' : 'main',
          cadence,
          active: isActive,
          aiCsvDerived: true,
          aiCsvAction: 'added',
          aiCsvExplanation: `Auto-detected ${cadence} subscription from ${calcTxs.length} of ${groupTxs.length} CSV charge(s) (latest: ${latest.date || 'n/a'}).`,
          sourceTxIds: sortedDescAll.map(t => t.id).filter(Boolean),
          excludedTxIds: Array.from(excludedSet),
          notes: 'Auto-detected from CSV'
        });
      }

      // -----------------------------------------------------------------------
      // 5. MERGE desired auto items into state.recurring without touching manual/edited items
      // -----------------------------------------------------------------------
      const desiredById = new Map(desiredItems.map(item => [item.id, item]));
      const existingById = new Map(state.recurring.filter(r => r && r.id).map(r => [r.id, r]));
      let mutated = false;

      // Remove stale unedited auto-items that no longer exist in current transactions
      const nextRecurring = [];
      for (const item of state.recurring) {
        if (!item) continue;
        const isManagedAuto = item.aiCsvDerived === true && !item.isEdited &&
          typeof item.id === 'string' && (item.id.startsWith('auto_') || item.id.startsWith('var_'));
        if (isManagedAuto) {
          const updated = desiredById.get(item.id);
          if (!updated) {
            mutated = true;
            continue;
          }
          if (
            item.amount !== updated.amount ||
            item.currency !== updated.currency ||
            item.active !== updated.active ||
            item.cadence !== updated.cadence ||
            item.aiCsvExplanation !== updated.aiCsvExplanation ||
            JSON.stringify(item.sourceTxIds || []) !== JSON.stringify(updated.sourceTxIds || [])
          ) {
            Object.assign(item, updated);
            mutated = true;
          }
          nextRecurring.push(item);
        } else {
          // Even for manually edited AI items, refresh sourceTxIds if available so breakdown modal stays accurate
          const updated = desiredById.get(item.id);
          if (updated && updated.sourceTxIds && JSON.stringify(item.sourceTxIds || []) !== JSON.stringify(updated.sourceTxIds)) {
            item.sourceTxIds = updated.sourceTxIds;
            mutated = true;
          }
          nextRecurring.push(item);
        }
      }

      // Append newly detected auto items
      for (const item of desiredItems) {
        if (!existingById.has(item.id)) {
          nextRecurring.push(item);
          mutated = true;
        }
      }

      if (mutated) {
        state.recurring = nextRecurring;
      }
      return mutated;
    },

    /**
     * Resolve all contributing CSV transactions for an AI/CSV-derived recurring item,
     * along with whether each transaction is currently included (not in `item.excludedTxIds`).
     * @param {Object|string} itemOrId
     * @param {Object} state
     * @returns {{ item: Object, entries: Array<{ tx: Object, included: boolean }>, methodLabel: string, cadence: string, currency: string } | null}
     */
    getContributingTransactions(itemOrId, state) {
      if (!state || typeof state !== 'object') return null;
      const items = Array.isArray(state.recurring) ? state.recurring : [];
      const item = typeof itemOrId === 'string'
        ? items.find(r => r && r.id === itemOrId)
        : itemOrId;
      if (!item) return null;

      const txList = Array.isArray(state.transactions)
        ? state.transactions.filter(t => t && !t.isDeleted && !t.isInternal && Number(t.amount) < 0)
        : [];
      const txById = new Map(txList.map(t => [String(t.id), t]));
      const excludedSet = new Set(Array.isArray(item.excludedTxIds) ? item.excludedTxIds.map(String) : []);

      let matchedTxs = [];
      if (Array.isArray(item.sourceTxIds) && item.sourceTxIds.length > 0) {
        for (const tid of item.sourceTxIds) {
          const found = txById.get(String(tid));
          if (found) matchedTxs.push(found);
        }
      }

      // Fallback matching for legacy states before sourceTxIds was persisted
      if (matchedTxs.length === 0) {
        const stripAccents = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
        if (item.id === 'var_groceries') {
          matchedTxs = txList.filter(t => stripAccents(t.category) === 'groceries');
        } else if (item.id === 'var_transportation') {
          matchedTxs = txList.filter(t => {
            const c = stripAccents(t.category);
            return c === 'transport & mobility' || c === 'transportation';
          });
        } else if (item.id === 'var_housing') {
          matchedTxs = txList.filter(t => {
            const c = stripAccents(t.category);
            if (c !== 'housing' && c !== 'utilities') return false;
            const txt = stripAccents(`${t.description || ''} ${t.merchant || ''} ${t.notes || ''}`);
            return !/(^|[^a-z0-9])(rent|najem|najemne|mortgage|hypotek)($|[^a-z0-9])/.test(txt);
          });
        } else {
          const nameNeedle = stripAccents(item.name).split('(')[0].trim();
          if (nameNeedle.length >= 2) {
            matchedTxs = txList.filter(t => {
              const txt = stripAccents(`${t.merchant || ''} ${t.counterpartyName || ''} ${t.description || ''}`);
              return txt.includes(nameNeedle);
            });
          }
        }
      }

      // Deduplicate & sort newest first
      const seen = new Set();
      const uniqueTxs = [];
      for (const t of matchedTxs) {
        const sid = String(t.id);
        if (!seen.has(sid)) {
          seen.add(sid);
          uniqueTxs.push(t);
        }
      }
      uniqueTxs.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));

      const methodByGroup = {
        variable: 'Monthly average across active months of included transactions',
        investment: 'Average monthly investment transfer across active months',
        fixed: item.cadence && item.cadence !== 'monthly'
          ? `Average charge per ${item.cadence} cycle (monthly budget = amount ÷ ${this.getCadenceDivisor(item.cadence)})`
          : 'Average monthly fixed charge across active months',
        subscription: item.cadence && item.cadence !== 'monthly'
          ? `Latest included ${item.cadence} charge (monthly budget = amount ÷ ${this.getCadenceDivisor(item.cadence)})`
          : 'Latest included subscription charge'
      };

      return {
        item,
        entries: uniqueTxs.map(tx => ({ tx, included: !excludedSet.has(String(tx.id)) })),
        methodLabel: methodByGroup[item.group] || 'Calculated from included CSV transactions',
        cadence: item.cadence || 'monthly',
        currency: String(item.currency || (state.settings && state.settings.currency) || 'EUR').trim().toUpperCase()
      };
    },

    /**
     * Compute what a recurring item's amount & monthly equivalent would be given a
     * subset of included transactions (used for live modal preview & saving).
     * @param {Object} item
     * @param {Array<Object>} includedTxs
     * @param {Object} state
     * @returns {{ amount: number, monthlyAmount: number, monthsCount: number, currency: string }}
     */
    computeAmountFromTransactions(item, includedTxs, state) {
      const currency = String((item && item.currency) || (state && state.settings && state.settings.currency) || 'EUR').trim().toUpperCase();
      const list = Array.isArray(includedTxs) ? includedTxs : [];
      const divisor = this.getCadenceDivisor(item && item.cadence);
      if (list.length === 0) {
        return { amount: 0, monthlyAmount: 0, monthsCount: 0, currency };
      }

      const Models = (global.PFD && global.PFD.Models) || null;
      const rates = (state && state.exchangeRates) || (global.PFD && global.PFD.state && global.PFD.state.exchangeRates) || null;
      const toItemCurr = (amt, fromCurr) => {
        const fc = String(fromCurr || 'CZK').trim().toUpperCase();
        if (fc === currency || !Models || typeof Models.convertCurrency !== 'function') return amt;
        return Models.convertCurrency(amt, fc, currency, rates);
      };

      const months = new Set(list.map(t => (typeof t.date === 'string' && t.date.length >= 7 ? t.date.slice(0, 7) : '')).filter(Boolean));
      const monthsCount = Math.max(1, months.size || 1);
      const group = (item && item.group) || 'variable';

      let rawAmount = 0;
      if (group === 'subscription') {
        const sortedDesc = list.slice().sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
        const latest = sortedDesc[0];
        rawAmount = toItemCurr(Math.abs(Number(latest.amount) || 0), latest.currency || 'CZK');
      } else if (group === 'fixed' && divisor > 1) {
        const sum = list.reduce((s, t) => s + toItemCurr(Math.abs(Number(t.amount) || 0), t.currency || 'CZK'), 0);
        rawAmount = sum / list.length;
      } else {
        const sum = list.reduce((s, t) => s + toItemCurr(Math.abs(Number(t.amount) || 0), t.currency || 'CZK'), 0);
        rawAmount = sum / monthsCount;
      }

      const amount = Math.round(rawAmount * 100) / 100;
      const monthlyAmount = Math.round((amount / divisor) * 100) / 100;
      return { amount, monthlyAmount, monthsCount, currency };
    },

    /**
     * Save user's unchecked exclusions for an AI-derived recurring item and immediately
     * recalculate its amount from the remaining checked transactions.
     * @param {string} itemId
     * @param {Array<string>} excludedTxIds
     * @param {Object} state
     * @returns {{ item: Object, includedCount: number, totalCount: number, amount: number, monthlyAmount: number } | null}
     */
    recalculateFromSelectedTransactions(itemId, excludedTxIds, state) {
      if (!itemId || !state || !Array.isArray(state.recurring)) return null;
      const item = state.recurring.find(r => r && r.id === itemId);
      if (!item) return null;

      const cleanExcluded = Array.from(new Set((Array.isArray(excludedTxIds) ? excludedTxIds : []).map(String)));
      item.excludedTxIds = cleanExcluded;

      const breakdown = this.getContributingTransactions(item, state);
      if (!breakdown) return null;

      const includedTxs = breakdown.entries.filter(e => e.included).map(e => e.tx);
      const calc = this.computeAmountFromTransactions(item, includedTxs, state);

      item.amount = calc.amount;
      item.sourceTxIds = breakdown.entries.map(e => e.tx.id).filter(Boolean);
      item.aiCsvDerived = true;
      item.aiCsvAction = 'adjusted';
      item.aiCsvExplanation = `Calculated from ${includedTxs.length} of ${breakdown.entries.length} CSV transaction(s) (${cleanExcluded.length} excluded by user).`;

      if (global.PFD && global.PFD.Storage && typeof global.PFD.Storage.saveState === 'function') {
        global.PFD.Storage.saveState(state);
      }

      return {
        item,
        includedCount: includedTxs.length,
        totalCount: breakdown.entries.length,
        amount: calc.amount,
        monthlyAmount: calc.monthlyAmount
      };
    },

    /**
     * Delete a recurring item
     * @param {string} itemId
     * @param {Object} state
     * @returns {boolean} Success
     */
    deleteRecurringItem(itemId, state) {
      if (!state || !Array.isArray(state.recurring)) return false;

      const target = state.recurring.find(r => r && r.id === itemId);
      const initialLen = state.recurring.length;
      state.recurring = state.recurring.filter(r => r.id !== itemId);

      if (state.recurring.length !== initialLen) {
        if (target && (target.aiCsvDerived || (typeof itemId === 'string' && (itemId.startsWith('auto_') || itemId.startsWith('var_'))))) {
          state.settings = state.settings || {};
          state.settings.dismissedAutoRecurringIds = Array.isArray(state.settings.dismissedAutoRecurringIds)
            ? state.settings.dismissedAutoRecurringIds
            : [];
          if (!state.settings.dismissedAutoRecurringIds.includes(itemId)) {
            state.settings.dismissedAutoRecurringIds.push(itemId);
          }
        }
        if (global.PFD && global.PFD.Storage && typeof global.PFD.Storage.saveState === 'function') {
          global.PFD.Storage.saveState(state);
        }
        return true;
      }
      return false;
    },

    /**
     * Get list of family member contributions
     * @param {Object} state
     * @returns {Array<{ id: string, name: string, amount: number, active: boolean }>}
     */
    getFamilyContributions(state) {
      if (!state || typeof state !== 'object') return [];
      if (!Array.isArray(state.familyContributions)) {
        state.familyContributions = [];
      }
      return state.familyContributions;
    },

    /**
     * Add a new family member contribution (stored in CZK)
     * @param {{ name: string, amount: number, active?: boolean }} data
     * @param {Object} state
     * @returns {Object|null}
     */
    addFamilyContribution(data, state) {
      if (!state || typeof state !== 'object') return null;
      if (!Array.isArray(state.familyContributions)) {
        state.familyContributions = [];
      }
      const name = String(data?.name || '').trim();
      if (!name) return null;
      const amount = Math.max(0, Math.round((parseFloat(data?.amount) || 0) * 100) / 100);
      const item = {
        id: data?.id || `fam_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name,
        amount,
        active: data?.active !== false
      };
      state.familyContributions.push(item);
      if (global.PFD && global.PFD.Storage && typeof global.PFD.Storage.saveState === 'function') {
        global.PFD.Storage.saveState(state);
      }
      return item;
    },

    /**
     * Update an existing family member contribution
     * @param {string} id
     * @param {{ name?: string, amount?: number, active?: boolean }} updates
     * @param {Object} state
     * @returns {Object|null}
     */
    updateFamilyContribution(id, updates, state) {
      if (!state || !Array.isArray(state.familyContributions)) return null;
      const item = state.familyContributions.find(c => c && c.id === id);
      if (!item) return null;
      if (updates.name !== undefined) {
        const cleanName = String(updates.name).trim();
        if (cleanName) item.name = cleanName;
      }
      if (updates.amount !== undefined) {
        const parsed = parseFloat(updates.amount);
        if (!isNaN(parsed) && parsed >= 0) {
          item.amount = Math.round(parsed * 100) / 100;
        }
      }
      if (updates.active !== undefined) {
        item.active = !!updates.active;
      }
      if (global.PFD && global.PFD.Storage && typeof global.PFD.Storage.saveState === 'function') {
        global.PFD.Storage.saveState(state);
      }
      return item;
    },

    /**
     * Delete a family member contribution
     * @param {string} id
     * @param {Object} state
     * @returns {boolean}
     */
    deleteFamilyContribution(id, state) {
      if (!state || !Array.isArray(state.familyContributions)) return false;
      const before = state.familyContributions.length;
      state.familyContributions = state.familyContributions.filter(c => c && c.id !== id);
      if (state.familyContributions.length !== before) {
        if (global.PFD && global.PFD.Storage && typeof global.PFD.Storage.saveState === 'function') {
          global.PFD.Storage.saveState(state);
        }
        return true;
      }
      return false;
    },

    /**
     * Return AI Advisor CSV-analysis provenance & computation explanation for a recurring item.
     * @param {Object} item
     * @param {Array} [transactions]
     * @returns {{ isAuto: boolean, title: string, detail: string } | null}
     */
    getCsvAnalysisMeta(item, transactions = []) {
      if (!item || typeof item !== 'object') return null;
      const txList = Array.isArray(transactions) ? transactions : [];
      const notesLower = String(item.notes || '').toLowerCase();

      if (item.aiCsvDerived) {
        const title = item.aiCsvAction === 'added'
          ? 'AI Advisor · Added from CSV Analysis'
          : 'AI Advisor · Adjusted from CSV Analysis';
        return {
          isAuto: true,
          title,
          detail: item.aiCsvExplanation || 'Automatically detected and calculated from imported bank & credit card CSV transactions.'
        };
      }

      if (item.id === 'var_groceries') {
        let count = 0;
        const months = new Set();
        for (const t of txList) {
          if (!t || t.isDeleted || t.isInternal || Number(t.amount) >= 0) continue;
          if (String(t.category || '').toLowerCase() === 'groceries') {
            count++;
            if (typeof t.date === 'string' && t.date.length >= 7) months.add(t.date.slice(0, 7));
          }
        }
        return {
          isAuto: true,
          title: 'AI Advisor · CSV Variable Average',
          detail: `Computed as total non-internal Groceries debits divided by active months (${count} CSV debits across ${months.size || 1} month${months.size === 1 ? '' : 's'}).`
        };
      }

      if (item.id === 'var_housing') {
        let count = 0;
        const months = new Set();
        for (const t of txList) {
          if (!t || t.isDeleted || t.isInternal || Number(t.amount) >= 0) continue;
          if (String(t.category || '').toLowerCase() === 'housing') {
            const txt = `${t.description || ''} ${t.merchant || ''} ${t.notes || ''}`.toLowerCase();
            if (!txt.includes('rent') && !txt.includes('nájem') && !txt.includes('najem')) {
              count++;
              if (typeof t.date === 'string' && t.date.length >= 7) months.add(t.date.slice(0, 7));
            }
          }
        }
        return {
          isAuto: true,
          title: 'AI Advisor · CSV Variable Average',
          detail: `Computed as total non-internal Housing debits excluding Rent standing orders, divided by active months (${count} CSV debits across ${months.size || 1} month${months.size === 1 ? '' : 's'}).`
        };
      }

      if (item.id === 'var_transportation') {
        let count = 0;
        const months = new Set();
        for (const t of txList) {
          if (!t || t.isDeleted || t.isInternal || Number(t.amount) >= 0) continue;
          const cat = String(t.category || '').toLowerCase();
          if (cat === 'transport & mobility' || cat === 'transportation') {
            count++;
            if (typeof t.date === 'string' && t.date.length >= 7) months.add(t.date.slice(0, 7));
          }
        }
        return {
          isAuto: true,
          title: 'AI Advisor · CSV Variable Average',
          detail: `Computed as total non-internal Transport & Mobility debits divided by active months (${count} CSV debits across ${months.size || 1} month${months.size === 1 ? '' : 's'}).`
        };
      }

      if (notesLower.includes('smart suggestion') || notesLower.includes('from csv')) {
        return {
          isAuto: true,
          title: 'AI Advisor · Derived from CSV Analysis',
          detail: item.notes || 'Calculated automatically from imported CSV transaction history.'
        };
      }

      return null;
    },

    /**
     * Toggle active status of a recurring item
     * @param {string} itemId
     * @param {Object} state
     * @returns {boolean|null} New active status
     */
    toggleRecurringActive(itemId, state) {
      if (!state || !Array.isArray(state.recurring)) return null;

      const item = state.recurring.find(r => r.id === itemId);
      if (!item) return null;

      item.active = !item.active;
      item.isEdited = true;

      if (global.PFD && global.PFD.Storage && typeof global.PFD.Storage.saveState === 'function') {
        global.PFD.Storage.saveState(state);
      }

      return item.active;
    }
  };

  // Register on window and global namespace
  if (typeof window !== 'undefined') {
    window.PFD = window.PFD || {};
    window.PFD.Recurring = Recurring;
  }
  if (typeof globalThis !== 'undefined') {
    globalThis.PFD = globalThis.PFD || {};
    globalThis.PFD.Recurring = Recurring;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Recurring;
  }
})(typeof window !== 'undefined' ? window : globalThis);
