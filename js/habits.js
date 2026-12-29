/**
 * js/habits.js - Spending Habits & Financial Health Evaluation Engine (Milestone 5 / Requirement R4)
 *
 * Responsibilities:
 * - Evaluates user's financial health across 4 quantitative pillars (0–100 total score, A–F letter grade):
 *   1. S1: Savings & Investment Rate (0–30 pts) - Monthly recurring investments vs monthly take-home inflow
 *   2. S2: Emergency Buffer Adequacy (0–25 pts) - Liquid savings balance vs 3–6x monthly fixed expenses target
 *   3. S3: Budget Discipline & Guilt-Free Spend Control (0–25 pts) - Actual monthly discretionary credit card spend vs guilt-free allowance
 *   4. S4: Discretionary Efficiency & Subscription Leakage (0–20 pts) - Deductions for zombie/paused subscriptions with active charges, unacknowledged price hikes, and food delivery / dining concentration
 * - Computes detailed category breakdown from actual transactions (Food Delivery, Groceries, Dining & Cafes, Shopping, Subscriptions)
 * - Generates concrete, data-backed, quantified improvement recommendations in the active currency (CZK or EUR)
 *
 * Exposes `window.PFD.Habits`.
 */

(function(global) {
  'use strict';

  global.PFD = global.PFD || {};

  function round2(val) {
    return Math.round((Number(val) + Number.EPSILON) * 100) / 100;
  }

  function clamp(val, min, max) {
    const num = Number(val);
    if (!Number.isFinite(num)) return min;
    return Math.max(min, Math.min(max, num));
  }

  /**
   * Computes the number of distinct months spanned by credit card / external expense transactions.
   */
  function getActiveMonthsCount(transactions) {
    const months = new Set();
    if (Array.isArray(transactions)) {
      for (const tx of transactions) {
        if (!tx || tx.isInternal || tx.isDeleted) continue;
        if (typeof tx.date === 'string' && tx.date.length >= 7) {
          months.add(tx.date.slice(0, 7));
        }
      }
    }
    return Math.max(1, months.size || 1);
  }

  const NON_SPENDING_CATEGORIES = new Set([
    'internal transfer',
    'investments',
    'deposit',
    'salary',
    'interest',
    'transfers'
  ]);

  /**
   * Analyzes credit card and checking external spending by category & merchant.
   */
  function analyzeDiscretionaryBreakdown(transactions, rates) {
    const Models = global.PFD.Models;
    const txList = Array.isArray(transactions) ? transactions : [];

    // Find distinct months specifically in credit card or overall external debits
    const ccMonths = new Set();
    const allMonths = new Set();

    let totalCCSpendCZK = 0;
    let deliveryTotalCZK = 0;
    let deliveryCount = 0;
    let deliveryPeakMonthCZK = 0;
    const deliveryByMonth = {};

    let groceriesTotalCZK = 0;
    let onlineGroceriesTotalCZK = 0;
    let diningTotalCZK = 0;
    let shoppingTotalCZK = 0;
    let subscriptionsTxTotalCZK = 0;

    const categoryTotalsCZK = Object.create(null);
    const categoryCounts = Object.create(null);
    const categoryDisplayNames = Object.create(null);

    for (const tx of txList) {
      if (!tx || tx.isInternal || tx.isDeleted) continue;
      const amt = Number(tx.amount) || 0;
      if (amt >= 0) continue; // Only analyze outflows/expenses

      const absCZK = Models
        ? Math.abs(Models.convertCurrency(amt, tx.currency || 'CZK', 'CZK', rates))
        : Math.abs(amt);

      const ym = typeof tx.date === 'string' && tx.date.length >= 7 ? tx.date.slice(0, 7) : 'unknown';
      if (ym !== 'unknown') allMonths.add(ym);

      const isCC = tx.accountType === 'credit' ||
        (tx.accountName && tx.accountName.toLowerCase().includes('credit'));

      if (isCC) {
        totalCCSpendCZK += absCZK;
        if (ym !== 'unknown') ccMonths.add(ym);
      }

      const hay = `${tx.merchant || ''} ${tx.description || ''} ${tx.notes || ''}`.toLowerCase();
      const rawCat = String(tx.category || '').trim();
      const cat = rawCat.toLowerCase();
      const isUncategorized = !cat || cat === 'other';

      let effectiveKey = cat || 'other';
      let effectiveDisplay = rawCat || 'Other';

      // Respect explicit user/parser categories first; only use keyword fallbacks for uncategorized ('Other') rows
      if (
        cat === 'food delivery' ||
        (isUncategorized && (
          hay.includes('food delivery') ||
          hay.includes('uber eats') ||
          hay.includes('ubereats') ||
          hay.includes('wolt') ||
          hay.includes('foodora') ||
          hay.includes('bolt food') ||
          hay.includes('doordash') ||
          hay.includes('deliveroo') ||
          hay.includes('grubhub') ||
          hay.includes('just eat')
        ))
      ) {
        effectiveKey = 'food delivery';
        effectiveDisplay = 'Food Delivery';
        deliveryTotalCZK += absCZK;
        deliveryCount += 1;
        if (ym !== 'unknown') {
          deliveryByMonth[ym] = (deliveryByMonth[ym] || 0) + absCZK;
          if (deliveryByMonth[ym] > deliveryPeakMonthCZK) {
            deliveryPeakMonthCZK = deliveryByMonth[ym];
          }
        }
      } else if (
        cat === 'groceries' ||
        (isUncategorized && (
          hay.includes('supermarket') ||
          hay.includes('grocery') ||
          hay.includes('groceries')
        ))
      ) {
        effectiveKey = 'groceries';
        effectiveDisplay = 'Groceries';
        groceriesTotalCZK += absCZK;
        if (
          hay.includes('online grocery') ||
          hay.includes('grocery delivery') ||
          hay.includes('instacart') ||
          hay.includes('rohlik') ||
          hay.includes('rohlík') ||
          hay.includes('kosik') ||
          hay.includes('košík')
        ) {
          onlineGroceriesTotalCZK += absCZK;
        }
      } else if (cat === 'dining & cafes' || cat.includes('dining')) {
        effectiveKey = 'dining & cafes';
        effectiveDisplay = 'Dining & Cafes';
        diningTotalCZK += absCZK;
      } else if (cat === 'shopping') {
        effectiveKey = 'shopping';
        effectiveDisplay = 'Shopping';
        shoppingTotalCZK += absCZK;
      } else if (cat === 'subscriptions') {
        effectiveKey = 'subscriptions';
        effectiveDisplay = 'Subscriptions';
        subscriptionsTxTotalCZK += absCZK;
      }

      if (!NON_SPENDING_CATEGORIES.has(effectiveKey)) {
        categoryTotalsCZK[effectiveKey] = (categoryTotalsCZK[effectiveKey] || 0) + absCZK;
        categoryCounts[effectiveKey] = (categoryCounts[effectiveKey] || 0) + 1;
        if (!categoryDisplayNames[effectiveKey]) {
          categoryDisplayNames[effectiveKey] = effectiveDisplay;
        }
      }
    }

    const ccMonthCount = Math.max(1, ccMonths.size || 1);
    const overallMonthCount = Math.max(1, allMonths.size || 1);

    const avgMonthlyCCSpendCZK = totalCCSpendCZK / ccMonthCount;
    const avgMonthlyDeliveryCZK = deliveryTotalCZK / overallMonthCount;
    const avgMonthlyGroceriesCZK = groceriesTotalCZK / overallMonthCount;
    const avgMonthlyOnlineGroceriesCZK = onlineGroceriesTotalCZK / overallMonthCount;
    const avgMonthlyDiningCZK = diningTotalCZK / overallMonthCount;
    const avgMonthlyShoppingCZK = shoppingTotalCZK / overallMonthCount;

    return {
      ccMonthCount,
      overallMonthCount,
      totalCCSpendCZK: round2(totalCCSpendCZK),
      avgMonthlyCCSpendCZK: round2(avgMonthlyCCSpendCZK),
      deliveryTotalCZK: round2(deliveryTotalCZK),
      deliveryCount,
      deliveryPeakMonthCZK: round2(deliveryPeakMonthCZK),
      avgMonthlyDeliveryCZK: round2(avgMonthlyDeliveryCZK),
      groceriesTotalCZK: round2(groceriesTotalCZK),
      avgMonthlyGroceriesCZK: round2(avgMonthlyGroceriesCZK),
      onlineGroceriesTotalCZK: round2(onlineGroceriesTotalCZK),
      avgMonthlyOnlineGroceriesCZK: round2(avgMonthlyOnlineGroceriesCZK),
      diningTotalCZK: round2(diningTotalCZK),
      avgMonthlyDiningCZK: round2(avgMonthlyDiningCZK),
      shoppingTotalCZK: round2(shoppingTotalCZK),
      avgMonthlyShoppingCZK: round2(avgMonthlyShoppingCZK),
      subscriptionsTxTotalCZK: round2(subscriptionsTxTotalCZK),
      categoryTotalsCZK,
      categoryCounts,
      categoryDisplayNames
    };
  }

  /**
   * Main evaluation function per PROJECT.md contract:
   * PFD.Habits.evaluateHealth(transactions, budgetOrRecurring, emergencyBufferAmount, options)
   */
  function evaluateHealth(transactions, budgetOrState, emergencyBufferAmount, options = {}) {
    const Models = global.PFD.Models;
    const Recurring = global.PFD.Recurring;

    // Normalize inputs whether called with (transactions, budget, buffer) or full state
    const rates = options.rates ||
      (budgetOrState && budgetOrState.exchangeRates) ||
      (global.PFD.state && global.PFD.state.exchangeRates) ||
      { 'EUR': 25.0, 'USD': 23.0, 'GBP': 29.5 };

    const activeCurrency = options.currency ||
      (budgetOrState && budgetOrState.settings && budgetOrState.settings.currency) ||
      (global.PFD.state && global.PFD.state.settings && global.PFD.state.settings.currency) ||
      'CZK';

    let recurringItems = [];
    let budgetCZK = null;

    if (Array.isArray(budgetOrState)) {
      recurringItems = budgetOrState;
    } else if (budgetOrState && Array.isArray(budgetOrState.recurring)) {
      recurringItems = budgetOrState.recurring;
    } else if (budgetOrState && typeof budgetOrState.takeHome === 'number') {
      // Already a computed budget object
      budgetCZK = budgetOrState;
      recurringItems = (global.PFD.state && global.PFD.state.recurring) || [];
    } else if (global.PFD.state && Array.isArray(global.PFD.state.recurring)) {
      recurringItems = global.PFD.state.recurring;
    }

    if (!budgetCZK) {
      if (Recurring && typeof Recurring.calculateBudget === 'function') {
        const stateForBudget = (budgetOrState && typeof budgetOrState === 'object' && !Array.isArray(budgetOrState))
          ? Object.assign({}, budgetOrState, {
              recurring: recurringItems,
              transactions: Array.isArray(transactions) ? transactions : budgetOrState.transactions
            })
          : {
              recurring: recurringItems,
              transactions: Array.isArray(transactions) ? transactions : undefined,
              budgetBaseline: global.PFD.state && global.PFD.state.budgetBaseline,
              settings: global.PFD.state && global.PFD.state.settings
            };
        budgetCZK = Recurring.calculateBudget(stateForBudget, 'CZK', rates);
      } else {
        budgetCZK = {
          takeHome: 0,
          fixedTotal: 0,
          investmentsTotal: 0,
          variableTotal: 0,
          subsTotal: 0,
          discretionaryBudget: 0,
          discretionaryAfterSubs: 0,
          guiltFreeBeforeSubs: 0,
          guiltFreeAfterSubs: 0
        };
      }
    }

    // Resolve Emergency Buffer in CZK (from Savings account asset if not explicitly passed)
    let bufferCZK = Number(emergencyBufferAmount);
    if (emergencyBufferAmount === undefined || emergencyBufferAmount === null || !Number.isFinite(bufferCZK) || bufferCZK < 0) {
      const explicitAssets = (budgetOrState && budgetOrState.assets) || null;
      const rawAssets = explicitAssets || (global.PFD.state && global.PFD.state.assets) || null;
      const isSavingsAsset = a =>
        a && (a.id === 'asset_savings' || a.id === 'liq_savings' || (a.name && a.name.toLowerCase().includes('savings')));
      let savingsAsset = null;
      if (Array.isArray(rawAssets)) {
        savingsAsset = rawAssets.find(isSavingsAsset);
      } else if (rawAssets && typeof rawAssets === 'object') {
        savingsAsset = (Array.isArray(rawAssets.liquid) && rawAssets.liquid.find(isSavingsAsset)) ||
          (Array.isArray(rawAssets.nonLiquid) && rawAssets.nonLiquid.find(isSavingsAsset)) ||
          (Array.isArray(rawAssets.deposits) && rawAssets.deposits.find(isSavingsAsset)) ||
          null;
      }
      if (savingsAsset) {
        const rawVal = savingsAsset.value ?? savingsAsset.originalValue ?? 0;
        bufferCZK = Models
          ? Models.convertCurrency(rawVal, savingsAsset.currency || 'CZK', 'CZK', rates)
          : Number(rawVal) || 0;
      } else {
        bufferCZK = 0;
      }
    }

    // ---------------------------------------------------------
    // PILLAR 1: Savings & Investment Rate (Max 30 points)
    // ---------------------------------------------------------
    const takeHomeCZK = Math.max(0, Number(budgetCZK.takeHome || 0));
    const invTotalCZK = Math.max(0, Number(budgetCZK.investmentsTotal || 0));
    const invRate = takeHomeCZK > 0 ? invTotalCZK / takeHomeCZK : 0;

    let s1 = 0;
    if (invRate >= 0.25) {
      s1 = 30;
    } else if (invRate >= 0.20) {
      s1 = 25 + ((invRate - 0.20) / 0.05) * 5;
    } else if (invRate >= 0.15) {
      s1 = 20 + ((invRate - 0.15) / 0.05) * 5;
    } else if (invRate >= 0.10) {
      s1 = 12 + ((invRate - 0.10) / 0.05) * 8;
    } else {
      s1 = Math.max(0, (invRate / 0.10) * 12);
    }
    s1 = round2(clamp(s1, 0, 30));

    // ---------------------------------------------------------
    // PILLAR 2: Emergency Buffer Health (Max 25 points)
    // Target: 3 to 6 months of Fixed Expenses
    // ---------------------------------------------------------
    const fixedTotalCZK = Math.max(0, Number(budgetCZK.fixedTotal || 0));
    const bufferMinCZK = fixedTotalCZK * 3;
    const bufferMaxCZK = fixedTotalCZK * 6;
    const bufferMonths = fixedTotalCZK > 0 ? bufferCZK / fixedTotalCZK : 0;

    let s2 = 0;
    if (bufferMonths >= 6.0) {
      s2 = 25;
    } else if (bufferMonths >= 3.0) {
      s2 = 18 + ((bufferMonths - 3.0) / 3.0) * 7;
    } else if (bufferMonths >= 1.5) {
      s2 = 10 + ((bufferMonths - 1.5) / 1.5) * 8;
    } else {
      s2 = Math.max(0, (bufferMonths / 1.5) * 10);
    }
    s2 = round2(clamp(s2, 0, 25));

    // ---------------------------------------------------------
    // PILLAR 3: Budget Discipline & Discretionary Budget Control (Max 25 points)
    // ---------------------------------------------------------
    const breakdown = analyzeDiscretionaryBreakdown(transactions, rates);

    // Budgeted variable expenses (Groceries, Housing, Transportation) and budgeted subscriptions are already accounted for in budget
    const rawVarBudget = budgetCZK.variableTotal !== undefined ? Number(budgetCZK.variableTotal) : 0;
    const variableBudgetCZK = Number.isFinite(rawVarBudget) ? rawVarBudget : 0;
    const rawSubsBudget = Number(budgetCZK.subsTotal || 0);
    const subsBudgetCZK = Number.isFinite(rawSubsBudget) ? rawSubsBudget : 0;

    const actualDiscretionaryMonthlyCZK = Math.max(
      0,
      breakdown.avgMonthlyCCSpendCZK - variableBudgetCZK - subsBudgetCZK
    );
    const rawDiscretionaryAllowance = budgetCZK.discretionaryAfterSubs !== undefined
      ? Number(budgetCZK.discretionaryAfterSubs)
      : (budgetCZK.guiltFreeAfterSubs !== undefined
          ? Number(budgetCZK.guiltFreeAfterSubs)
          : (takeHomeCZK - fixedTotalCZK - invTotalCZK - variableBudgetCZK - subsBudgetCZK));
    const discretionaryAllowanceCZK = Number.isFinite(rawDiscretionaryAllowance) ? rawDiscretionaryAllowance : 0;

    let discRatio = 1.0;
    let s3 = 0;
    if (discretionaryAllowanceCZK <= 0) {
      discRatio = 9.99;
      s3 = 0;
    } else {
      discRatio = actualDiscretionaryMonthlyCZK / discretionaryAllowanceCZK;
      if (discRatio <= 1.0) {
        s3 = 25;
      } else if (discRatio <= 1.25) {
        s3 = 25 - ((discRatio - 1.0) / 0.25) * 5;
      } else if (discRatio <= 1.50) {
        s3 = 20 - ((discRatio - 1.25) / 0.25) * 5;
      } else if (discRatio <= 2.50) {
        s3 = 15 - ((discRatio - 1.50) / 1.0) * 7;
      } else {
        s3 = Math.max(4, 8 - (discRatio - 2.50) * 1.5);
      }
    }
    s3 = round2(clamp(s3, 0, 25));

    // ---------------------------------------------------------
    // PILLAR 4: Discretionary Efficiency & Subscription Leakage (Max 20 points)
    // ---------------------------------------------------------
    let suggestions = [];
    if (Recurring && typeof Recurring.generateSmartSuggestions === 'function') {
      const dismissed = (budgetOrState && budgetOrState.settings && budgetOrState.settings.dismissedSuggestionIds) ||
                        (budgetOrState && budgetOrState.dismissedSuggestions) ||
                        (global.PFD.state && global.PFD.state.settings && global.PFD.state.settings.dismissedSuggestionIds) ||
                        (global.PFD.state && global.PFD.state.dismissedSuggestions) || [];
      suggestions = Recurring.generateSmartSuggestions(transactions || [], recurringItems, dismissed);
    }

    const pausedLeaks = suggestions.filter(s => s.type === 'paused_active');
    const discrepancies = suggestions.filter(s => s.type === 'discrepancy');
    const newCandidates = suggestions.filter(s => s.type === 'new_candidate');

    let s4 = 20;
    // Deduct up to 6 pts for zombie/paused subscriptions still billing in last cycle
    s4 -= Math.min(6, pausedLeaks.length * 1.2);
    // Deduct up to 3 pts for unacknowledged price hikes
    s4 -= Math.min(3, discrepancies.length * 0.75);
    // Deduct up to 3 pts if food delivery spend is elevated (> ~80 EUR / 2,000 CZK eq. per month)
    if (breakdown.avgMonthlyDeliveryCZK > 2000) {
      const deliveryPenalty = Math.min(3, ((breakdown.avgMonthlyDeliveryCZK - 1500) / 1500) * 2);
      s4 -= Math.max(0, deliveryPenalty);
    }
    s4 = round2(clamp(s4, 4, 20));

    // ---------------------------------------------------------
    // OVERALL SCORE & LETTER GRADE
    // ---------------------------------------------------------
    const overallScore = Math.round(clamp(s1 + s2 + s3 + s4, 0, 100));
    let letterGrade = 'B';
    let gradeLabel = 'Strong Financial Health';
    let gradeColor = 'var(--success)';

    if (overallScore >= 88) {
      letterGrade = 'A';
      gradeLabel = 'Optimal Financial Health';
      gradeColor = 'var(--success)';
    } else if (overallScore >= 80) {
      letterGrade = 'B+';
      gradeLabel = 'Strong Financial Posture';
      gradeColor = 'var(--success)';
    } else if (overallScore >= 72) {
      letterGrade = 'B';
      gradeLabel = 'Solid Foundation, Minor Leaks';
      gradeColor = 'var(--primary)';
    } else if (overallScore >= 64) {
      letterGrade = 'C+';
      gradeLabel = 'High Savings Offset by Card Spend';
      gradeColor = 'var(--warning)';
    } else if (overallScore >= 55) {
      letterGrade = 'C';
      gradeLabel = 'Discretionary Rebalancing Needed';
      gradeColor = 'var(--warning)';
    } else {
      letterGrade = 'D';
      gradeLabel = 'Budget Alignment Needed';
      gradeColor = 'var(--danger)';
    }

    // Helper to convert CZK amounts to active display currency
    const toActive = (czkVal) => {
      if (!Models) return round2(czkVal);
      return round2(Models.convertCurrency(czkVal, 'CZK', activeCurrency, rates));
    };
    const fmt = (czkVal) => {
      const converted = toActive(czkVal);
      return Models ? Models.formatCurrency(converted, activeCurrency) : `${converted.toFixed(0)} ${activeCurrency}`;
    };

    // ---------------------------------------------------------
    // QUANTIFIED IMPROVEMENT RECOMMENDATIONS
    // ---------------------------------------------------------
    const recommendations = [];

    // 1. Paused / Zombie Subscriptions Leakage (Only genuinely active billing leaks within cadence window; cancelled subs excluded)
    const leakServices = pausedLeaks;
    const toCZKVal = (amt, curr) => {
      const n = Number(amt) || 0;
      const c = curr || 'CZK';
      if (c === 'CZK' || !Models) return n;
      return Models.convertCurrency(n, c, 'CZK', rates);
    };
    const monthlyLeakSumCZK = round2(
      leakServices.reduce((acc, item) => acc + toCZKVal(item.suggestedAmount, item.currency), 0)
    );
    if (monthlyLeakSumCZK > 0) {
      const topNames = leakServices.slice(0, 4).map(s => (s.merchant || s.title || '').replace(/^Activate\s+/i, '').replace(/\s+Subscription$/i, '')).join(', ');
      recommendations.push({
        id: 'rec_zombie_subs',
        priority: 'high',
        category: 'Subscription Hygiene',
        title: `Cancel or Re-Budget ${leakServices.length} Paused Subscription${leakServices.length === 1 ? '' : 's'} Still Billing`,
        impactMonthly: toActive(monthlyLeakSumCZK),
        impactAnnual: toActive(monthlyLeakSumCZK * 12),
        impactFormatted: `Save ${fmt(monthlyLeakSumCZK)}/mo (${fmt(monthlyLeakSumCZK * 12)}/yr)`,
        scoreBoost: '+6 pts',
        description: `Services marked as paused in your budget (${topNames}) were still billed within their last renewal cycle. Cancelling or re-budgeting recovers ${fmt(monthlyLeakSumCZK)} every month.`
      });
    }

    // 2. Food Delivery Optimization
    if (breakdown.avgMonthlyDeliveryCZK > 1500) {
      const targetDeliveryCZK = 1500;
      const deliverySavingsCZK = Math.max(500, breakdown.avgMonthlyDeliveryCZK - targetDeliveryCZK);
      recommendations.push({
        id: 'rec_food_delivery',
        priority: 'medium',
        category: 'Food Delivery & Dining',
        title: `Cap Food Delivery Spending (${breakdown.deliveryCount} Orders Detected)`,
        impactMonthly: toActive(deliverySavingsCZK),
        impactAnnual: toActive(deliverySavingsCZK * 12),
        impactFormatted: `Save ${fmt(deliverySavingsCZK)}/mo (${fmt(deliverySavingsCZK * 12)}/yr)`,
        scoreBoost: '+4 pts',
        description: `You placed ${breakdown.deliveryCount} food delivery orders totaling ${fmt(breakdown.deliveryTotalCZK)} (~${fmt(breakdown.avgMonthlyDeliveryCZK)}/mo, peaking at ${fmt(breakdown.deliveryPeakMonthCZK)} in a single month). Capping delivery at ${fmt(targetDeliveryCZK)}/mo saves ${fmt(deliverySavingsCZK * 12)}/year.`
      });
    }

    // 3. Emergency Buffer Surplus Deployment
    if (fixedTotalCZK > 0 && bufferCZK > bufferMaxCZK) {
      const surplusCZK = round2(bufferCZK - bufferMaxCZK);
      const annualYieldCZK = round2(surplusCZK * 0.07);
      recommendations.push({
        id: 'rec_buffer_surplus',
        priority: 'opportunity',
        category: 'Capital Efficiency',
        title: 'Deploy Excess Emergency Buffer into Index ETFs',
        impactMonthly: toActive(annualYieldCZK / 12),
        impactAnnual: toActive(annualYieldCZK),
        impactFormatted: `+${fmt(annualYieldCZK)}/yr projected 7% return`,
        scoreBoost: 'Wealth Accelerator',
        description: `Your savings account holds ${fmt(bufferCZK)} (${bufferMonths.toFixed(1)} months of fixed costs), exceeding your 6-month upper buffer target (${fmt(bufferMaxCZK)}) by ${fmt(surplusCZK)}. Investing this surplus into broad index ETFs at 7% p.a. generates ~${fmt(annualYieldCZK)}/yr.`
      });
    }

    // 4. Budget Alignment - Only shown when a recurring price discrepancy is still unresolved
    const topDiscrepancy = discrepancies[0] || null;
    if (topDiscrepancy) {
      const varianceCZK = Math.abs(toCZKVal(topDiscrepancy.difference, topDiscrepancy.currency));
      const discSuggestedCZK = toCZKVal(topDiscrepancy.suggestedAmount || 0, topDiscrepancy.currency);
      const discCurrentCZK = toCZKVal(topDiscrepancy.currentAmount || 0, topDiscrepancy.currency);
      recommendations.push({
        id: 'rec_budget_alignment',
        priority: 'high',
        category: 'Budget Accuracy',
        title: `Reconcile ${topDiscrepancy.title || 'Recurring Expense'} & Discretionary Budget`,
        impactMonthly: toActive(varianceCZK),
        impactAnnual: toActive(varianceCZK * 12),
        impactFormatted: `${fmt(varianceCZK)}/mo variance tracked`,
        scoreBoost: '+5 pts',
        description: `Detected a recurring price discrepancy (${fmt(discSuggestedCZK)}/mo actual vs ${fmt(discCurrentCZK)}/mo budgeted), and discretionary card spend averages ${fmt(actualDiscretionaryMonthlyCZK)}/mo against your ${fmt(discretionaryAllowanceCZK)}/mo Discretionary Budget.`
      });
    }

    // Build dynamic spending category breakdown covering all active external expense categories
    const knownMeta = {
      'groceries': {
        id: 'cat_groceries',
        name: 'Groceries & Supermarkets',
        note: () => breakdown.avgMonthlyOnlineGroceriesCZK > 0
          ? `Online grocery delivery: ${fmt(breakdown.avgMonthlyOnlineGroceriesCZK)}/mo`
          : 'Supermarkets & household staples'
      },
      'dining & cafes': {
        id: 'cat_dining',
        name: 'Dining, Cafes & Bars',
        note: () => 'Restaurants, bakeries & specialty coffee'
      },
      'food delivery': {
        id: 'cat_delivery',
        name: `Food Delivery (${breakdown.deliveryCount} orders)`,
        note: () => `Peak month: ${fmt(breakdown.deliveryPeakMonthCZK)}`
      },
      'shopping': {
        id: 'cat_shopping',
        name: 'Discretionary Shopping & Electronics',
        note: () => 'Electronics, apparel & retail'
      },
      'transport & mobility': {
        id: 'cat_transport',
        name: 'Transport & Mobility',
        note: () => 'Transit, ride-hailing, fuel & travel'
      },
      'health & wellness': {
        id: 'cat_health',
        name: 'Health & Wellness',
        note: () => 'Pharmacies, clinics, fitness & care'
      },
      'subscriptions': {
        id: 'cat_subscriptions',
        name: 'Subscriptions & Recurring Services',
        note: () => 'Streaming, software & memberships'
      },
      'housing': {
        id: 'cat_housing',
        name: 'Housing & Utilities',
        note: () => 'Rent, mortgage, energy & telecom'
      },
      'taxes & bank fees': {
        id: 'cat_taxes_fees',
        name: 'Taxes, Insurance & Bank Fees',
        note: () => 'Taxes, fees & insurance policies'
      },
      'other': {
        id: 'cat_other',
        name: 'Other Spending',
        note: (count) => `${count} transaction${count === 1 ? '' : 's'} — edit to categorize`
      }
    };

    const dynamicBreakdown = Object.keys(breakdown.categoryTotalsCZK || {})
      .filter(k => (breakdown.categoryTotalsCZK[k] || 0) > 0)
      .map(k => {
        const totalCZK = breakdown.categoryTotalsCZK[k] || 0;
        const avgCZK = totalCZK / Math.max(1, breakdown.overallMonthCount || 1);
        const count = (breakdown.categoryCounts && breakdown.categoryCounts[k]) || 0;
        const meta = knownMeta[k];
        const safeSlug = k.replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'custom';
        return {
          id: meta ? meta.id : `cat_${safeSlug}`,
          name: meta ? meta.name : ((breakdown.categoryDisplayNames && breakdown.categoryDisplayNames[k]) || k),
          monthlyAvg: toActive(avgCZK),
          total: toActive(totalCZK),
          formattedMonthly: fmt(avgCZK),
          note: meta ? meta.note(count) : `${count} transaction${count === 1 ? '' : 's'}`,
          _sortCZK: avgCZK
        };
      })
      .sort((a, b) => b._sortCZK - a._sortCZK)
      .map(({ _sortCZK, ...item }) => item);

    const categoryBreakdown = dynamicBreakdown.length > 0 ? dynamicBreakdown : [
      {
        id: 'cat_groceries',
        name: 'Groceries & Supermarkets',
        monthlyAvg: toActive(breakdown.avgMonthlyGroceriesCZK),
        total: toActive(breakdown.groceriesTotalCZK),
        formattedMonthly: fmt(breakdown.avgMonthlyGroceriesCZK),
        note: 'Supermarkets & household staples'
      },
      {
        id: 'cat_dining',
        name: 'Dining, Cafes & Bars',
        monthlyAvg: toActive(breakdown.avgMonthlyDiningCZK),
        total: toActive(breakdown.diningTotalCZK),
        formattedMonthly: fmt(breakdown.avgMonthlyDiningCZK),
        note: 'Restaurants, bakeries & specialty coffee'
      },
      {
        id: 'cat_delivery',
        name: `Food Delivery (${breakdown.deliveryCount} orders)`,
        monthlyAvg: toActive(breakdown.avgMonthlyDeliveryCZK),
        total: toActive(breakdown.deliveryTotalCZK),
        formattedMonthly: fmt(breakdown.avgMonthlyDeliveryCZK),
        note: `Peak month: ${fmt(breakdown.deliveryPeakMonthCZK)}`
      },
      {
        id: 'cat_shopping',
        name: 'Discretionary Shopping & Electronics',
        monthlyAvg: toActive(breakdown.avgMonthlyShoppingCZK),
        total: toActive(breakdown.shoppingTotalCZK),
        formattedMonthly: fmt(breakdown.avgMonthlyShoppingCZK),
        note: 'Electronics, apparel & retail'
      }
    ];

    return {
      overallScore,
      letterGrade,
      gradeLabel,
      gradeColor,
      currency: activeCurrency,
      subScores: {
        savingsRate: {
          score: s1,
          maxScore: 30,
          percentage: round2(invRate * 100),
          label: 'Savings & Investment Rate',
          status: invRate >= 0.20 ? 'Optimal' : (invRate >= 0.15 ? 'Good' : 'Needs Boost'),
          detail: `${(invRate * 100).toFixed(1)}% of inflow (${fmt(invTotalCZK)} / ${fmt(takeHomeCZK)}) vs ≥20% target`
        },
        bufferAdequacy: {
          score: s2,
          maxScore: 25,
          monthsCovered: round2(bufferMonths),
          currentBuffer: toActive(bufferCZK),
          targetMin: toActive(bufferMinCZK),
          targetMax: toActive(bufferMaxCZK),
          label: 'Emergency Buffer Coverage',
          status: bufferMonths >= 6.0 ? `Surplus (${Math.round((bufferMonths / 6.0) * 100)}%)` : (bufferMonths >= 3.0 ? 'Healthy' : 'Below Target'),
          detail: `${fmt(bufferCZK)} covers ${bufferMonths.toFixed(1)} mos of fixed costs (target 3–6 mos: ${fmt(bufferMinCZK)}–${fmt(bufferMaxCZK)})`
        },
        budgetDiscipline: {
          score: s3,
          maxScore: 25,
          ratio: round2(discRatio),
          actualDiscretionary: toActive(actualDiscretionaryMonthlyCZK),
          discretionaryAllowance: toActive(discretionaryAllowanceCZK),
          guiltFreeAllowance: toActive(discretionaryAllowanceCZK),
          label: 'Discretionary Budget Discipline',
          status: discRatio <= 1.05 ? 'On Target' : (discRatio <= 1.35 ? 'Slight Overrun' : 'Over Budget'),
          detail: `Avg discretionary card spend ${fmt(actualDiscretionaryMonthlyCZK)}/mo vs ${fmt(discretionaryAllowanceCZK)}/mo Discretionary Budget`
        },
        discretionaryLeakage: {
          score: s4,
          maxScore: 20,
          pausedLeaksCount: pausedLeaks.length,
          discrepanciesCount: discrepancies.length,
          deliveryMonthly: toActive(breakdown.avgMonthlyDeliveryCZK),
          label: 'Subscription & Delivery Efficiency',
          status: s4 >= 16 ? 'Clean' : (s4 >= 11 ? 'Moderate Leaks' : 'Action Needed'),
          detail: `${pausedLeaks.length} paused-but-billed subs, ${discrepancies.length} price changes, food delivery avg ${fmt(breakdown.avgMonthlyDeliveryCZK)}/mo`
        }
      },
      categoryBreakdown,
      recommendations
    };
  }

  global.PFD.Habits = {
    evaluateHealth,
    analyzeDiscretionaryBreakdown,
    getActiveMonthsCount
  };
})(typeof window !== 'undefined' ? window : globalThis);
