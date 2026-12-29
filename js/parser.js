/**
 * js/parser.js - Bank & Brokerage CSV Parser & Transaction Categorizer
 * Part of Personal Finance Dashboard (PFD)
 *
 * Handles:
 * - UTF-8 with BOM stripping (\uFEFF)
 * - Semicolon/comma/tab delimiters and quoted fields (including escaped quotes)
 * - Comma decimal conversion to signed float
 * - Date format normalization (DD.MM.YYYY and space-padded D. M. YYYY -> YYYY-MM-DD)
 * - Account identification: Main Checking, Savings, Credit Card
 * - Primary key & collision-proof deduplication:
 *     Bank: account + '_' + tx_id
 *     Credit Card: multiset occurrence-indexed composite key
 * - Internal transfer auto-categorization (Savings<->Main, own-account transfers, card payoffs)
 * - Rule-based merchant and category assignment
 */

(function(global) {
  'use strict';

  function stripDiacritics(str) {
    if (!str) return '';
    return String(str).normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  function normalizeText(str) {
    return stripDiacritics(str).trim().toLowerCase().replace(/\s+/g, ' ');
  }

  function escapeRegex(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function compileKeywordMatcher(keywords) {
    const longTerms = [];
    const shortRegexes = [];
    for (const raw of keywords) {
      const k = normalizeText(raw);
      if (!k) continue;
      if (k.length <= 4 && /^[a-z0-9]+$/.test(k)) {
        shortRegexes.push(new RegExp(`(^|[^a-z0-9])${escapeRegex(k)}($|[^a-z0-9])`));
      } else {
        longTerms.push(k);
      }
    }
    return function match(normalizedText) {
      if (!normalizedText) return false;
      for (let i = 0; i < longTerms.length; i++) {
        if (normalizedText.includes(longTerms[i])) return true;
      }
      for (let i = 0; i < shortRegexes.length; i++) {
        if (shortRegexes[i].test(normalizedText)) return true;
      }
      return false;
    };
  }

  const GENERIC_RULE_TERMS = new Set([
    'prichozi uhrada', 'prichozi okamzita uhrada',
    'odchozi uhrada', 'odchozi okamzita uhrada',
    'tuzemska platba', 'zahranicni platba', 'sepa platba', 'sepa uhrada',
    'platba kartou', 'platba', 'prevod', 'uhrada', 'splatka klienta',
    'kladny urok', 'urok', 'vyber z bankomatu', 'vyber hotovosti', 'vklad hotovosti',
    'bank account', 'credit card', 'main checking', 'savings',
    'incoming transfer', 'outgoing transfer', 'wire transfer', 'bank transfer',
    'card payment', 'payment', 'transfer', 'direct debit', 'standing order',
    'ostatni', 'other', 'trvaly prikaz', 'inkaso', 'sipo',
    'neznamy', 'unknown', 'cash', 'atm', 'pos', 'gopay', 'comgate',
    'stripe', 'sumup', 'adyen', 'barion', 'thepay', 'global payments'
  ]);

  function normalizeMerchantStem(str) {
    let s = normalizeText(str);
    if (!s) return '';
    // Strip common payment gateway prefixes
    s = s.replace(/^(sumup|gopay|comgate|paypal|sq|zettle|izettle|stripe|barion|thepay|gp webpay|shoptet|crv|sp|fs)\s*[\*\-:]+\s*/i, '');
    // Strip legal entity suffixes and country/branch noise
    s = s.replace(/\b(s\.?\s*r\.?\s*o\.?|a\.?\s*s\.?|spol\.?|v\.?\s*o\.?\s*s\.?|k\.?\s*s\.?|gmbh|ltd|llc|inc|corp|plc|bv|nv|ag|se|cz|sk|eu|uk|us|de|at|pl)\b/g, ' ');
    // Strip standalone numbers, store codes, reference IDs, and punctuation
    s = s.replace(/[#*_/\\|,.;:()\[\]{}]+/g, ' ');
    s = s.replace(/\b\d+[a-z0-9\-]*\b/g, ' ');
    s = s.replace(/\b(praha|prague|brno|ostrava|plzen|liberec|olomouc|ceske budejovice|hradec kralove|pardubice|zlin|bratislava|kosice|wien|vienna|berlin|munich|london)\b/g, ' ');
    s = s.replace(/\s+/g, ' ').trim();
    return s;
  }

  // Hoisted module-level keyword lists (accent-insensitive via compileKeywordMatcher)
  const INV_KEYWORDS = [
    'interactive brokers', 'ibkr', 'degiro', 'trading 212', 'trading212', 'xtb', 'etoro',
    'portu', 'fondee', 'patria', 'e-broker', 'conseq', 'broker', 'etf', 'investments',
    'investice', 'penzijni', 'penzijni spolecnost', 'doplnkove penzijni', 'pension', 'retirement',
    'vanguard', 'ishares', 'fidelity', 'schwab', 'blackrock', 'vwce', 'vuaa', 'iwda', 'sp500', 'dip'
  ];
  const HOUSING_KEYWORDS = [
    'rent', 'najem', 'najemne', 'pronajem', 'mortgage', 'hypotek', 'svj', 'fond oprav',
    'sprava domu', 'utilities', 'energie', 'electricity', 'elektrina', 'plyn', 'gas bill',
    'water bill', 'vodne', 'stocne', 'teplarna', 'teplo',
    'cez', 'e.on', 'eon', 'innogy', 'prazska plynarenska', 'prazska energetika', 'ppas',
    'mnd', 'centropol', 't-mobile', 'tmobile', 'o2', 'vodafone', 'upc', 'cetin', 'nordic telecom',
    'broadband', 'internet', 'fiber', 'optika', 'comcast', 'xfinity', 'verizon', 'telekom'
  ];
  const SUB_KEYWORDS = [
    'spotify', 'netflix', 'youtube', 'disney', 'hbo', 'skyshowtime', 'voyo', 'oneplay',
    'apple.com', 'itunes', 'icloud', 'google one', 'google storage', 'google play',
    'amazon prime', 'prime video', 'microsoft 365', 'office 365', 'xbox', 'playstation', 'nintendo',
    'dropbox', 'adobe', 'figma', 'notion', 'canva', 'chatgpt', 'openai', 'claude', 'anthropic',
    'github', 'cursor', 'jetbrains', '1password', 'bitwarden', 'proton', 'nordvpn', 'expressvpn',
    'patreon', 'substack', 'audible', 'duolingo', 'strava',
    'sprava karty', 'poplatek za kartu', 'vedeni uctu', 'card fee', 'plan fee', 'predplatne', 'subscription', 'membership'
  ];
  const DELIVERY_KEYWORDS = [
    'wolt', 'foodora', 'dame jidlo', 'damejidlo', 'bolt food', 'uber eats', 'ubereats',
    'doordash', 'grubhub', 'deliveroo', 'just eat', 'justeat', 'glovo', 'lieferando',
    'takeaway', 'food delivery', 'rozvoz jidla', 'donaska'
  ];
  const GROC_KEYWORDS = [
    'albert', 'billa', 'kaufland', 'lidl', 'tesco', 'penny', 'globus', 'makro', 'norma',
    'zabka', 'coop', 'hruska', 'flosman', 'jip', 'rohlik', 'kosik', 'delmart', 'sklizeno',
    'aldi', 'carrefour', 'auchan', 'edeka', 'rewe', 'spar', 'interspar', 'hofer', 'migros',
    'waitrose', 'sainsbury', 'asda', 'morrisons', 'costco', 'walmart', 'kroger', 'whole foods',
    'trader joe', 'publix', 'safeway', 'supermarket', 'hypermarket', 'grocery', 'groceries',
    'potraviny', 'vecerka', 'samoobsluha', 'reznictvi', 'uzeniny', 'pekarna', 'pekarstvi', 'bakery'
  ];
  const DINING_KEYWORDS = [
    'mcdonald', 'kfc', 'burger king', 'subway', 'starbucks', 'costa coffee', 'cross cafe',
    'crosscafe', 'bageterie', 'popeyes', 'pizza', 'pizzeria', 'domino', 'sushi', 'ramen',
    'pho', 'kebab', 'burrito', 'taco', 'poke', 'burger', 'bistro', 'restaurace', 'restaurant',
    'hospoda', 'pivnice', 'pub', 'kavarna', 'coffee', 'cafe', 'caffe', 'espresso', 'roastery',
    'prazirna', 'cukrarna', 'zmrzlina', 'gelato', 'jidelna', 'kantina', 'menza', 'canteen',
    'catering', 'bar', 'vinoteka', 'brewery', 'pivovar', 'dining', 'steakhouse', 'trattoria'
  ];
  const TRANS_KEYWORDS = [
    'pid', 'litacka', 'dpp', 'dpmb', 'dpo', 'cd.cz', 'ceske drahy', 'regiojet', 'leo express',
    'flixbus', 'student agency', 'arriva', 'ids jmk', 'oebb', 'obb', 'db bahn', 'deutsche bahn',
    'sbb', 'eurostar', 'transit', 'metro', 'tram', 'train', 'vlak', 'bus', 'autobus', 'jizdenka',
    'uber', 'lyft', 'bolt', 'liftago', 'taxi', 'hoppygo', 'car4way', 'anytime', 'rekola', 'nextbike', 'lime',
    'shell', 'omv', 'mol', 'orlen', 'benzina', 'eurooil', 'tank ono', 'robin oil', 'bp', 'exxon',
    'chevron', 'totalenergies', 'eni', 'agip', 'fuel', 'petrol', 'diesel', 'phm', 'cerpaci stanice',
    'gas station', 'supercharger', 'ionity', 'parking', 'parkov', 'garaz', 'garage', 'myto', 'toll',
    'dalnicni znamka', 'edalnice', 'autoservis', 'pneuservis', 'car wash', 'mycka',
    'ryanair', 'wizz air', 'easyjet', 'smartwings', 'lufthansa', 'klm', 'air france', 'british airways',
    'austrian', 'booking.com', 'airbnb', 'hotel', 'hostel', 'airline', 'flight', 'letenka', 'airport', 'letiste'
  ];
  const HEALTH_KEYWORDS = [
    'dr.max', 'drmax', 'benu', 'pilulka', 'lekarna', 'pharmacy', 'apotheke', 'drugstore',
    'dm drogerie', 'dm-drogerie', 'dm', 'rossmann', 'teta', 'drogerie', 'hebe', 'sephora',
    'douglas', 'notino', 'clinic', 'klinika', 'poliklinika', 'nemocnice', 'hospital',
    'doctor', 'doktor', 'lekar', 'dental', 'zubar', 'stomatologie', 'optika', 'optik',
    'grandoptical', 'synlab', 'euc', 'canadian medical', 'rehabilitace', 'fyzioterapie',
    'massage', 'masaze', 'wellness', 'sauna', 'spa', 'fitness', 'gym', 'form factory',
    'john reed', 'fitinn', 'multisport', 'bazen', 'plavani', 'health', 'zdravi'
  ];
  const SHOP_KEYWORDS = [
    'alza', 'datart', 'czc', 'mall.cz', 'allegro', 'heureka', 'tsbohemia', 'smarty', 'iwant',
    'istyle', 'apple store', 'amazon', 'ebay', 'aliexpress', 'temu', 'shein', 'zalando',
    'about you', 'aboutyou', 'answear', 'modivo', 'eobuv', 'ccc', 'deichmann', 'bata', 'humanic',
    'zara', 'h&m', 'hm.com', 'reserved', 'mohito', 'sinsay', 'cropp', 'uniqlo', 'pull&bear',
    'bershka', 'stradivarius', 'mango', 'massimo dutti', 'primark', 'c&a', 'new yorker',
    'marks & spencer', 'lindex', 'pepco', 'kik', 'action', 'tedi', 'flying tiger',
    'ikea', 'jysk', 'xxxlutz', 'asko', 'sconto', 'mobelix', 'hornbach', 'obi', 'bauhaus',
    'uni hobby', 'baumax', 'leroy merlin', 'decathlon', 'sportisimo', 'hervis', 'intersport',
    'hudy', 'rock point', 'luxor', 'knihy dobrovsky', 'megaknihy', 'kosmas', 'knihkupectvi',
    'bookstore', 'steam', 'epic games', 'lego', 'dracik', 'pompo', 'bambule', 'pet center',
    'super zoo', 'zoohit', 'zverimex', 'kvetinarstvi', 'florist', 'target', 'best buy',
    'electronics', 'elektro', 'apparel', 'retail', 'clothing', 'obleceni', 'obuv', 'nabytek', 'furniture'
  ];
  const TAX_FEE_KEYWORDS = [
    'dan', 'srazkova dan', 'dan z prijmu', 'financni urad', 'tax', 'withholding',
    'poplatek', 'bankovni poplatek', 'bank fee', 'fee', 'provize', 'commission',
    'pokuta', 'fine', 'penalty', 'customs', 'pojisteni', 'pojistovna', 'insurance',
    'kooperativa', 'allianz', 'generali', 'uniqa', 'axa', 'pillow'
  ];

  const matchInvestments = compileKeywordMatcher(INV_KEYWORDS);
  const matchHousing = compileKeywordMatcher(HOUSING_KEYWORDS);
  const matchSubscriptions = compileKeywordMatcher(SUB_KEYWORDS);
  const matchDelivery = compileKeywordMatcher(DELIVERY_KEYWORDS);
  const matchGroceries = compileKeywordMatcher(GROC_KEYWORDS);
  const matchDining = compileKeywordMatcher(DINING_KEYWORDS);
  const matchTransport = compileKeywordMatcher(TRANS_KEYWORDS);
  const matchHealth = compileKeywordMatcher(HEALTH_KEYWORDS);
  const matchShopping = compileKeywordMatcher(SHOP_KEYWORDS);
  const matchTaxFee = compileKeywordMatcher(TAX_FEE_KEYWORDS);

  function mapBankRawCategory(rawCategory, amount) {
    const rc = normalizeText(rawCategory);
    if (!rc) return null;
    const isIncome = Number(amount) > 0;

    if (isIncome) {
      if (rc.includes('mzda') || /(^|[^a-z0-9])plat($|[^a-z0-9])/.test(rc) || rc.includes('salary') || rc.includes('payroll') || rc.includes('vyplata')) return 'Salary';
      if (rc.includes('urok') || rc.includes('interest')) return 'Interest';
      if (rc.includes('prevod') || rc.includes('transfer')) return 'Transfers';
      return null;
    }

    if (rc.includes('potravin') || rc.includes('grocer') || rc.includes('supermarket')) return 'Groceries';
    if (rc.includes('rozvoz') || rc.includes('delivery')) return 'Food Delivery';
    if (rc.includes('restaurac') || rc.includes('jidlo') || rc.includes('strav') || rc.includes('dining') || rc.includes('cafe') || rc.includes('kavarn') || rc.includes('food & drink') || rc.includes('food and drink')) return 'Dining & Cafes';
    if (rc.includes('doprav') || rc.includes('cestov') || rc.includes('auto') || rc.includes('pohonne') || rc.includes('transport') || rc.includes('travel') || rc.includes('fuel') || rc.includes('transit')) return 'Transport & Mobility';
    if (rc.includes('bydlen') || rc.includes('domacnost') || rc.includes('energi') || rc.includes('najem') || rc.includes('telekom') || rc.includes('housing') || rc.includes('utilities') || rc.includes('bills') || rc.includes('rent')) return 'Housing';
    if (rc.includes('zdravi') || rc.includes('lekarn') || rc.includes('droger') || rc.includes('krasa') || rc.includes('sport') || rc.includes('health') || rc.includes('medical') || rc.includes('pharmacy') || rc.includes('wellness') || rc.includes('fitness')) return 'Health & Wellness';
    if (rc.includes('predplatn') || rc.includes('subscri') || rc.includes('media') || rc.includes('streaming')) return 'Subscriptions';
    if (rc.includes('nakup') || rc.includes('oblec') || rc.includes('elektronik') || rc.includes('zabav') || rc.includes('volny cas') || rc.includes('kultura') || rc.includes('shop') || rc.includes('retail') || rc.includes('clothing') || rc.includes('entertainment') || rc.includes('hobby')) return 'Shopping';
    if (rc.includes('poplat') || rc.includes('dan') || rc.includes('pojist') || rc.includes('tax') || rc.includes('fee') || rc.includes('insurance')) return 'Taxes & Bank Fees';
    if (rc.includes('invest') || rc.includes('penz') || rc.includes('sporen')) return 'Investments';
    if (rc.includes('prevod') || rc.includes('transfer')) return 'Transfers';
    return null;
  }

  const Parser = {
    /**
     * In-memory learned category mapping rules keyed by normalized transaction signatures.
     */
    learnedRules: {},

    /**
     * Clear in-memory learned category rules (e.g., on factory reset).
     */
    clearLearnedRules() {
      this.learnedRules = {};
    },

    /**
     * Extract ordered lookup keys for category learning from a transaction.
     * @param {Object} tx
     * @returns {Array<string>}
     */
    extractLearningKeys(tx) {
      if (!tx || typeof tx !== 'object') return [];
      const dir = Number(tx.amount) > 0 ? 'income' : 'expense';
      const norm = (v) => normalizeText(v);
      const isSpecific = (s) => s.length > 1 && !GENERIC_RULE_TERMS.has(s);

      const merchant = norm(tx.merchant);
      const cpAcc = norm(tx.counterpartyAccount);
      const cpName = norm(tx.counterpartyName);
      const desc = norm(tx.description);
      const notes = norm(tx.notes || tx.note);
      const merchantStem = normalizeMerchantStem(tx.merchant);
      const cpStem = normalizeMerchantStem(tx.counterpartyName);
      const isReimbOrRefund = /(?<![\p{L}\p{N}_])(expense|expenses|refund|bonus|odmena|vraceni|navrat|reklamace)(?![\p{L}\p{N}_])/iu.test(`${desc} ${notes}`);
      const subScope = isReimbOrRefund ? ':reimb' : '';

      const keys = [];
      if (isSpecific(merchant) || cpAcc || isSpecific(desc) || isSpecific(notes)) {
        keys.push(`${dir}:sig:${merchant}|${cpAcc}|${desc}|${notes}`);
      }
      if (isSpecific(merchant) && isSpecific(desc)) {
        keys.push(`${dir}${subScope}:merchant_desc:${merchant}|${desc}`);
      }
      if (isSpecific(notes)) {
        keys.push(`${dir}:notes:${notes}`);
      }
      if (isSpecific(desc)) {
        keys.push(`${dir}:desc:${desc}`);
      }
      if (isSpecific(merchant)) {
        keys.push(`${dir}${subScope}:merchant:${merchant}`);
      }
      if (isSpecific(cpName)) {
        keys.push(`${dir}${subScope}:cpname:${cpName}`);
      }
      if (cpAcc) {
        keys.push(`${dir}${subScope}:cpacc:${cpAcc}`);
      }
      if (merchantStem.length >= 4 && isSpecific(merchantStem)) {
        keys.push(`${dir}${subScope}:stem:${merchantStem}`);
      }
      if (cpStem.length >= 4 && isSpecific(cpStem) && cpStem !== merchantStem) {
        keys.push(`${dir}${subScope}:cpstem:${cpStem}`);
      }
      return keys;
    },

    /**
     * Learn a user-assigned category for a transaction and store it for future imports.
     * @param {Object} tx - Transaction object
     * @param {string} category - User-selected category
     * @param {Object} [targetStore] - Optional external rules dictionary (e.g., state.categoryRules)
     * @returns {Object} Updated rules dictionary
     */
    learnCategory(tx, category, targetStore = null) {
      if (!tx || !category || typeof category !== 'string') return this.learnedRules;
      const cleanCat = category.trim();
      if (!cleanCat) return this.learnedRules;

      const keys = this.extractLearningKeys(tx);
      // For Internal Transfers with a counterparty account, also learn the opposite direction
      if (cleanCat === 'Internal Transfer') {
        const cpAcc = normalizeText(tx.counterpartyAccount);
        if (cpAcc) {
          const oppDir = Number(tx.amount) > 0 ? 'expense' : 'income';
          keys.push(`${oppDir}:cpacc:${cpAcc}`);
        }
      }
      for (const key of keys) {
        this.learnedRules[key] = cleanCat;
        if (targetStore && typeof targetStore === 'object') {
          targetStore[key] = cleanCat;
        }
      }
      return targetStore || this.learnedRules;
    },

    /**
     * Find candidate transactions similar to `sourceTx` based on:
     * - Source account (account number / account name)
     * - Payment details (counterparty account, merchant/counterparty name & stem, payment amount, payment type)
     * - Description & notes (exact, date/number-stripped stem, and meaningful keyword overlap)
     *
     * Returns candidates sorted by match strength so the UI can ask the user with checkboxes
     * which transactions should be recategorized to `category`.
     * @param {Object} sourceTx
     * @param {string} category
     * @param {Array<Object>} transactions
     * @param {string|null} [previousCategory]
     * @returns {Array<{ tx: Object, score: number, reasons: Array<string>, defaultChecked: boolean, wasManuallyEdited: boolean }>}
     */
    findSimilarTransactions(sourceTx, category, transactions, previousCategory = null) {
      if (!sourceTx || !category || typeof category !== 'string' || !Array.isArray(transactions)) {
        return [];
      }
      const cleanCat = category.trim();
      if (!cleanCat) return [];

      const srcDir = Number(sourceTx.amount) > 0 ? 'income' : 'expense';
      const srcAbsAmt = Math.abs(Number(sourceTx.amount) || 0);
      const srcCurr = String(sourceTx.currency || 'CZK').trim().toUpperCase();
      const targetInternal = cleanCat === 'Internal Transfer';
      const allowBothDirections = targetInternal;

      const isSpecific = (s) => Boolean(s && s.length > 1 && !GENERIC_RULE_TERMS.has(s));
      const isStrongStem = (s) => Boolean(s && s.length >= 4 && !GENERIC_RULE_TERMS.has(s));

      const DESC_STOP_WORDS = new Set([
        'platba', 'kartou', 'uhrada', 'prevod', 'odchozi', 'prichozi', 'okamzita', 'tuzemska',
        'zahranicni', 'trvaly', 'prikaz', 'inkaso', 'sepa', 'bank', 'payment', 'transfer',
        'card', 'incoming', 'outgoing', 'instant', 'wire', 'direct', 'debit', 'standing', 'order',
        'the', 'for', 'and', 'from', 'with', 'pro', 'za', 'od', 'na', 'do', 've', 'ze', 'ke',
        'mesic', 'month', 'monthly', 'date', 'datum', 'cislo', 'ref', 'var', 'sym', 'vs', 'ks', 'ss'
      ]);

      const cleanDescStem = (str) => {
        let s = normalizeText(str);
        if (!s) return '';
        // Strip leading generic bank transaction type prefixes
        s = s.replace(/^(odchozi|prichozi)\s+(okamzita\s+)?(uhrada|platba)\s*[-:]*\s*/i, '');
        s = s.replace(/^(platba\s+kartou|trvaly\s+prikaz|inkaso|card\s+payment|incoming\s+transfer|outgoing\s+transfer)\s*[-:]*\s*/i, '');
        // Strip dates (YYYY-MM-DD, DD.MM.YYYY, MM/YYYY, etc.), numbers, and punctuation
        s = s.replace(/\b\d{1,4}[\.\/\-]\d{1,2}([\.\/\-]\d{2,4})?\b/g, ' ');
        s = s.replace(/[^a-z0-9\s]/g, ' ');
        s = s.replace(/\b\d+[a-z0-9]*\b/g, ' ');
        s = s.replace(/\s+/g, ' ').trim();
        return s;
      };

      const extractTokens = (str) => {
        const stem = cleanDescStem(str);
        if (!stem) return new Set();
        const out = new Set();
        for (const w of stem.split(' ')) {
          if (w.length >= 3 && !DESC_STOP_WORDS.has(w)) {
            out.add(w);
          }
        }
        return out;
      };

      const srcAccNum = normalizeText(sourceTx.account).replace(/\s+/g, '');
      const srcAccName = normalizeText(sourceTx.accountName);
      const srcCpAcc = normalizeText(sourceTx.counterpartyAccount).replace(/\s+/g, '');
      const srcMerchant = normalizeText(sourceTx.merchant);
      const srcCpName = normalizeText(sourceTx.counterpartyName);
      const srcMerchantStem = normalizeMerchantStem(sourceTx.merchant);
      const srcCpStem = normalizeMerchantStem(sourceTx.counterpartyName);
      const srcRawType = normalizeText(sourceTx.rawTxType);

      const srcDescRaw = normalizeText(sourceTx.description);
      const srcNotesRaw = normalizeText(sourceTx.notes || sourceTx.note);
      const srcDescFull = [sourceTx.description, sourceTx.notes || sourceTx.note].filter(Boolean).join(' ');
      const srcDescStem = cleanDescStem(srcDescFull);
      const srcDescTokens = extractTokens(srcDescFull);

      const prevCatNorm = previousCategory ? String(previousCategory).trim() : null;
      const candidates = [];

      for (const other of transactions) {
        if (!other || other.isDeleted || other.id === sourceTx.id) continue;

        // Skip transactions already in the exact target category & internal state
        if (String(other.category || '').trim() === cleanCat && Boolean(other.isInternal) === targetInternal) {
          continue;
        }

        const otherDir = Number(other.amount) > 0 ? 'income' : 'expense';
        if (!allowBothDirections && otherDir !== srcDir) continue;

        // 1. Source Account comparison
        const otherAccNum = normalizeText(other.account).replace(/\s+/g, '');
        const otherAccName = normalizeText(other.accountName);
        const sameSourceAccount = Boolean(
          (srcAccNum && otherAccNum && srcAccNum === otherAccNum) ||
          (!srcAccNum && !otherAccNum && srcAccName && otherAccName && srcAccName === otherAccName) ||
          (srcAccName && otherAccName && srcAccName === otherAccName && (!srcAccNum || !otherAccNum))
        );

        // 2. Top-priority Merchant & Destination Account comparisons + Payment comparisons
        const otherCpAcc = normalizeText(other.counterpartyAccount).replace(/\s+/g, '');
        const otherMerchantCompact = normalizeText(other.merchant).replace(/\s+/g, '');
        const srcMerchantCompact = normalizeText(sourceTx.merchant).replace(/\s+/g, '');
        const sameCounterpartyAcc = Boolean(
          (srcCpAcc && otherCpAcc && srcCpAcc === otherCpAcc) ||
          (srcCpAcc && otherMerchantCompact && srcCpAcc === otherMerchantCompact) ||
          (otherCpAcc && srcMerchantCompact && otherCpAcc === srcMerchantCompact)
        );

        const otherMerchant = normalizeText(other.merchant);
        const otherCpName = normalizeText(other.counterpartyName);
        const sameMerchantExact = Boolean(
          (isSpecific(srcMerchant) && otherMerchant && srcMerchant === otherMerchant) ||
          (isSpecific(srcCpName) && otherCpName && srcCpName === otherCpName) ||
          (isSpecific(srcMerchant) && otherCpName && srcMerchant === otherCpName) ||
          (isSpecific(srcCpName) && otherMerchant && srcCpName === otherMerchant)
        );

        const otherMerchantStem = normalizeMerchantStem(other.merchant);
        const otherCpStem = normalizeMerchantStem(other.counterpartyName);
        const sameMerchantStem = !sameMerchantExact && Boolean(
          (isStrongStem(srcMerchantStem) && otherMerchantStem && srcMerchantStem === otherMerchantStem) ||
          (isStrongStem(srcCpStem) && otherCpStem && srcCpStem === otherCpStem) ||
          (isStrongStem(srcMerchantStem) && otherCpStem && srcMerchantStem === otherCpStem) ||
          (isStrongStem(srcCpStem) && otherMerchantStem && srcCpStem === otherMerchantStem)
        );

        const otherAbsAmt = Math.abs(Number(other.amount) || 0);
        const otherCurr = String(other.currency || 'CZK').trim().toUpperCase();
        const samePaymentAmount = Boolean(
          srcAbsAmt >= 1 &&
          otherAbsAmt >= 1 &&
          srcCurr === otherCurr &&
          otherDir === srcDir &&
          (Math.abs(srcAbsAmt - otherAbsAmt) / Math.max(srcAbsAmt, otherAbsAmt)) <= 0.02
        );

        const otherRawType = normalizeText(other.rawTxType);
        const samePaymentType = Boolean(srcRawType && otherRawType && srcRawType === otherRawType);

        // 3. Description & notes comparisons
        const otherDescRaw = normalizeText(other.description);
        const otherNotesRaw = normalizeText(other.notes || other.note);
        const sameDescriptionExact = Boolean(
          (isSpecific(srcDescRaw) && otherDescRaw && srcDescRaw === otherDescRaw) ||
          (isSpecific(srcNotesRaw) && otherNotesRaw && srcNotesRaw === otherNotesRaw)
        );

        const otherDescFull = [other.description, other.notes || other.note].filter(Boolean).join(' ');
        const otherDescStem = cleanDescStem(otherDescFull);
        const sameDescriptionStem = !sameDescriptionExact && Boolean(
          isStrongStem(srcDescStem) && otherDescStem && srcDescStem === otherDescStem
        );

        let similarDescriptionTokens = false;
        if (!sameDescriptionExact && !sameDescriptionStem && srcDescTokens.size > 0) {
          const otherDescTokens = extractTokens(otherDescFull);
          if (otherDescTokens.size > 0) {
            let sharedCount = 0;
            let maxSharedLen = 0;
            for (const w of srcDescTokens) {
              if (otherDescTokens.has(w)) {
                sharedCount++;
                if (w.length > maxSharedLen) maxSharedLen = w.length;
              }
            }
            const unionSize = srcDescTokens.size + otherDescTokens.size - sharedCount;
            const jaccard = unionSize > 0 ? sharedCount / unionSize : 0;
            if (sharedCount >= 2 || (sharedCount >= 1 && jaccard >= 0.5 && maxSharedLen >= 4)) {
              similarDescriptionTokens = true;
            }
          }
        }

        // Mandatory gate: only suggest transactions with the same Merchant or Destination account
        const hasSameMerchantOrDestination = Boolean(sameCounterpartyAcc || sameMerchantExact || sameMerchantStem);
        if (!hasSameMerchantOrDestination) continue;

        let score = 0;
        const reasons = [];
        const isTopPriority = true;

        // Top priority: Destination account & Merchant
        if (sameCounterpartyAcc) { score += 6; reasons.push('Destination account'); }
        if (sameMerchantExact) { score += 5; reasons.push('Same merchant'); }
        else if (sameMerchantStem) { score += 4; reasons.push('Similar merchant'); }

        // Secondary ranking criteria: Description, Payment amount/type, Source account
        if (sameDescriptionExact) { score += 3; reasons.push('Same description'); }
        else if (sameDescriptionStem) { score += 2.5; reasons.push('Similar description'); }
        else if (similarDescriptionTokens) { score += 2; reasons.push('Matching description'); }
        if (samePaymentAmount) { score += 2; reasons.push('Same payment amount'); }
        if (sameSourceAccount) { score += 1; reasons.push('Source account'); }
        if (samePaymentType && (sameSourceAccount || samePaymentAmount || similarDescriptionTokens)) {
          score += 1;
          reasons.push('Payment type');
        }

        const otherCat = String(other.category || '').trim();
        const wasManuallyEdited = Boolean(
          other.isEdited &&
          otherCat &&
          otherCat !== 'Other' &&
          otherCat !== 'Transfers' &&
          (!prevCatNorm || otherCat !== prevCatNorm)
        );

        // Pre-check strong unedited matches; show previously edited rows unchecked so user decides
        const defaultChecked = !wasManuallyEdited && (isTopPriority || score >= 3);

        candidates.push({
          tx: other,
          score,
          isTopPriority,
          reasons,
          defaultChecked,
          wasManuallyEdited
        });
      }

      candidates.sort((a, b) => {
        if (a.defaultChecked !== b.defaultChecked) return a.defaultChecked ? -1 : 1;
        if (a.isTopPriority !== b.isTopPriority) return a.isTopPriority ? -1 : 1;
        if (b.score !== a.score) return b.score - a.score;
        return String(b.tx.date || '').localeCompare(String(a.tx.date || ''));
      });

      return candidates;
    },

    /**
     * Retroactively apply a user-assigned category to matching similar existing transactions.
     * Kept as a programmatic helper; interactive UI uses `findSimilarTransactions` + user confirmation.
     * @param {Object} sourceTx
     * @param {string} category
     * @param {Array<Object>} transactions
     * @param {string|null} [previousCategory]
     * @returns {Array<Object>} List of updated sibling transactions
     */
    applyCategoryToSimilarTransactions(sourceTx, category, transactions, previousCategory = null) {
      const cleanCat = typeof category === 'string' ? category.trim() : '';
      if (!cleanCat) return [];
      const targetInternal = cleanCat === 'Internal Transfer';
      const candidates = this.findSimilarTransactions(sourceTx, cleanCat, transactions, previousCategory);
      const updated = [];
      for (const item of candidates) {
        if (!item.defaultChecked) continue;
        const other = item.tx;
        other.category = cleanCat;
        other.isInternal = targetInternal;
        other.isInvestmentTransfer = cleanCat === 'Investments'
          ? true
          : (!targetInternal && this.isInvestmentTransfer(other));
        updated.push(other);
      }
      return updated;
    },

    /**
     * Look up a learned category for a transaction if one exists.
     * @param {Object} tx
     * @param {Object} [customRules]
     * @returns {string|null}
     */
    getLearnedCategory(tx, customRules = null) {
      if (!tx || tx.isInternal) return null;
      const keys = this.extractLearningKeys(tx);
      if (keys.length === 0) return null;

      const stores = [];
      if (customRules && typeof customRules === 'object') stores.push(customRules);
      if (this.learnedRules && typeof this.learnedRules === 'object') stores.push(this.learnedRules);

      for (const key of keys) {
        for (const store of stores) {
          if (store[key]) {
            return store[key];
          }
        }
      }
      return null;
    },

    /**
     * Build canonical normalized forms of a bank/card account identifier so matching
     * works across spaces, casing, and optional Czech leading-zero prefixes.
     * @param {string} raw
     * @returns {Array<string>}
     */
    getCanonicalAccountKeys(raw) {
      const norm = normalizeText(raw);
      if (!norm || norm.length < 4 || GENERIC_RULE_TERMS.has(norm)) return [];
      const compact = norm.replace(/\s+/g, '');
      const keys = new Set();
      if (compact.length >= 4) keys.add(compact);
      // Strip leading zeros on numeric account numbers (prefix-body/bankCode)
      if (/^[0-9\-\/]+$/.test(compact)) {
        const noPrefix = compact.replace(/^0+-/, '');
        const stripped = noPrefix.replace(/^0+(?=\d)/, '');
        if (stripped.length >= 4) keys.add(stripped);
      }
      return Array.from(keys);
    },

    /**
     * Automatically detect and mark internal transfers whenever a transaction transfers
     * between two distinct recognized own accounts (discovered from transactions or
     * saved `accountLabels`). Respects transactions manually edited to a specific
     * non-internal category.
     * @param {Array<Object>} transactions
     * @param {Object} [accountLabels]
     * @returns {{ updatedCount: number, recognizedAccountsCount: number }}
     */
    syncOwnAccountInternalTransfers(transactions, accountLabels = null) {
      if (!Array.isArray(transactions) || transactions.length === 0) {
        return { updatedCount: 0, recognizedAccountsCount: 0 };
      }

      const ownCanonMap = new Map(); // canonicalKey -> primaryAccountId
      const distinctOwnAccounts = new Set();

      const registerOwnAccount = (rawKey) => {
        const canonicals = this.getCanonicalAccountKeys(rawKey);
        if (canonicals.length === 0) return;
        const primary = canonicals[canonicals.length - 1];
        distinctOwnAccounts.add(primary);
        for (const c of canonicals) {
          if (!ownCanonMap.has(c)) ownCanonMap.set(c, primary);
        }
      };

      if (accountLabels && typeof accountLabels === 'object') {
        for (const key of Object.keys(accountLabels)) {
          registerOwnAccount(key);
        }
      }

      for (const tx of transactions) {
        if (!tx || tx.isDeleted) continue;
        if (tx.account) registerOwnAccount(tx.account);
      }

      if (distinctOwnAccounts.size < 2) {
        return { updatedCount: 0, recognizedAccountsCount: distinctOwnAccounts.size };
      }

      let updatedCount = 0;
      for (const tx of transactions) {
        if (!tx || tx.isDeleted || tx.isInternal) continue;

        // Respect explicit manual user categorization into a specific external category
        const curCat = String(tx.category || '').trim();
        if (tx.isEdited && curCat && curCat !== 'Other' && curCat !== 'Transfers' && curCat !== 'Internal Transfer') {
          continue;
        }

        const selfCanonicals = this.getCanonicalAccountKeys(tx.account);
        const selfPrimary = selfCanonicals.length > 0 ? (ownCanonMap.get(selfCanonicals[0]) || selfCanonicals[selfCanonicals.length - 1]) : null;

        const cpCandidates = [];
        if (tx.counterpartyAccount) cpCandidates.push(tx.counterpartyAccount);
        else if (tx.merchant && /\d{4,}/.test(String(tx.merchant))) cpCandidates.push(tx.merchant);

        let matchedOtherOwnAccount = false;
        for (const cpRaw of cpCandidates) {
          const cpCanonicals = this.getCanonicalAccountKeys(cpRaw);
          for (const c of cpCanonicals) {
            const ownerPrimary = ownCanonMap.get(c);
            if (ownerPrimary && ownerPrimary !== selfPrimary) {
              matchedOtherOwnAccount = true;
              break;
            }
          }
          if (matchedOtherOwnAccount) break;
        }

        if (matchedOtherOwnAccount) {
          tx.isInternal = true;
          tx.category = 'Internal Transfer';
          tx.isInvestmentTransfer = false;
          updatedCount++;
        }
      }

      return { updatedCount, recognizedAccountsCount: distinctOwnAccounts.size };
    },

    /**
     * Identify distinct accounts present in a batch of parsed transactions.
     * Used to prompt the user to label accounts when multiple accounts are detected.
     * @param {Array<Object>} transactions
     * @param {Object} [savedLabels] - Previously saved { [accountKey]: { mode, label, accountType } }
     * @returns {Array<Object>} Ordered account descriptors
     */
    extractIdentifiableAccounts(transactions, savedLabels = null) {
      if (!Array.isArray(transactions) || transactions.length === 0) return [];
      const groups = new Map();

      for (const tx of transactions) {
        if (!tx || typeof tx !== 'object') continue;
        const rawAcc = String(tx.account || '').trim();
        const rawName = String(tx.accountName || '').trim();
        const accountKey = rawAcc || rawName;
        if (!accountKey) continue;

        if (!groups.has(accountKey)) {
          groups.set(accountKey, {
            accountKey,
            hasAccountNumber: Boolean(rawAcc),
            rawAccountName: rawName,
            detectedType: tx.accountType || 'main',
            txCount: 0,
            currencies: new Set(),
            sampleMerchants: [],
            minDate: '',
            maxDate: ''
          });
        }
        const entry = groups.get(accountKey);
        entry.txCount += 1;
        if (tx.currency) entry.currencies.add(String(tx.currency).trim().toUpperCase());
        if (tx.date && /^\d{4}-\d{2}-\d{2}$/.test(tx.date)) {
          if (!entry.minDate || tx.date < entry.minDate) entry.minDate = tx.date;
          if (!entry.maxDate || tx.date > entry.maxDate) entry.maxDate = tx.date;
        }
        const sample = String(tx.merchant || tx.counterpartyName || tx.description || '').trim();
        if (sample && entry.sampleMerchants.length < 3 && !entry.sampleMerchants.includes(sample)) {
          entry.sampleMerchants.push(sample);
        }
      }

      const saved = (savedLabels && typeof savedLabels === 'object') ? savedLabels : {};
      const accounts = [];
      for (const entry of groups.values()) {
        const prev = saved[entry.accountKey];
        let suggestedMode = 'checking';
        let suggestedLabel = 'Checking';
        if (prev && typeof prev === 'object' && prev.label) {
          suggestedMode = prev.mode === 'saving' || prev.mode === 'checking' || prev.mode === 'custom'
            ? prev.mode
            : 'custom';
          suggestedLabel = String(prev.label).trim();
        } else if (entry.detectedType === 'savings' || normalizeText(entry.rawAccountName).includes('saving') || normalizeText(entry.rawAccountName).includes('spor')) {
          suggestedMode = 'saving';
          suggestedLabel = 'Savings';
        } else if (entry.detectedType === 'credit' || normalizeText(entry.rawAccountName).includes('credit')) {
          suggestedMode = 'custom';
          suggestedLabel = 'Credit Card';
        }

        accounts.push({
          accountKey: entry.accountKey,
          hasAccountNumber: entry.hasAccountNumber,
          rawAccountName: entry.rawAccountName,
          detectedType: entry.detectedType,
          txCount: entry.txCount,
          currencies: Array.from(entry.currencies),
          dateRange: entry.minDate && entry.maxDate
            ? (entry.minDate === entry.maxDate ? entry.minDate : `${entry.minDate} to ${entry.maxDate}`)
            : '',
          sampleMerchants: entry.sampleMerchants,
          suggestedMode,
          suggestedLabel
        });
      }

      accounts.sort((a, b) => b.txCount - a.txCount);
      return accounts;
    },

    /**
     * Apply user-chosen account labels to a batch of transactions and automatically
     * flag transfers between the user's own identified accounts as Internal Transfers.
     * @param {Array<Object>} transactions
     * @param {Object} labelAssignments - { [accountKey]: { mode: 'checking'|'saving'|'custom', label: string } }
     * @param {Array<string>} [knownOwnAccountKeys] - Additional known own account identifiers
     * @returns {{ updatedCount: number, internalDetectedCount: number, normalizedLabels: Object }}
     */
    applyAccountLabels(transactions, labelAssignments = {}, knownOwnAccountKeys = []) {
      const normalizedLabels = {};
      const ownAccountNormSet = new Set();

      const registerOwnKey = (k) => {
        const n = normalizeText(k);
        if (n && n.length >= 4 && !GENERIC_RULE_TERMS.has(n)) {
          ownAccountNormSet.add(n);
          // Also index digits-only version for bank account matching (e.g. with/without leading zeros or spaces)
          const compact = n.replace(/\s+/g, '');
          if (compact.length >= 4) ownAccountNormSet.add(compact);
        }
      };

      if (Array.isArray(knownOwnAccountKeys)) {
        knownOwnAccountKeys.forEach(registerOwnKey);
      }

      for (const [key, cfg] of Object.entries(labelAssignments || {})) {
        if (!cfg || typeof cfg !== 'object') continue;
        const mode = cfg.mode === 'saving' || cfg.mode === 'checking' || cfg.mode === 'custom'
          ? cfg.mode
          : 'custom';
        let label = String(cfg.label || '').trim();
        let accountType = 'main';

        if (mode === 'checking') {
          label = 'Checking';
          accountType = 'main';
        } else if (mode === 'saving') {
          label = 'Savings';
          accountType = 'savings';
        } else {
          if (!label) label = key;
          const lower = normalizeText(label);
          if (lower.includes('credit') || lower.includes('kredit') || lower.includes('card')) {
            accountType = 'credit';
          } else if (lower.includes('saving') || lower.includes('spor')) {
            accountType = 'savings';
          } else {
            accountType = 'main';
          }
        }

        normalizedLabels[key] = { mode, label, accountType };
        registerOwnKey(key);
      }

      let updatedCount = 0;
      let internalDetectedCount = 0;

      if (Array.isArray(transactions)) {
        for (const tx of transactions) {
          if (!tx || typeof tx !== 'object') continue;
          const rawAcc = String(tx.account || '').trim();
          const rawName = String(tx.accountName || '').trim();
          const key = rawAcc || rawName;
          const assigned = normalizedLabels[key];

          if (assigned) {
            tx.accountName = assigned.label;
            tx.accountType = assigned.accountType;
            updatedCount++;
          }

          // Auto-flag transfers between two distinct own accounts as Internal Transfer
          if (!tx.isInternal && ownAccountNormSet.size >= 2) {
            const cpAcc = normalizeText(tx.counterpartyAccount);
            const cpCompact = cpAcc.replace(/\s+/g, '');
            const txAccNorm = normalizeText(rawAcc).replace(/\s+/g, '');
            if (cpCompact && cpCompact !== txAccNorm && (ownAccountNormSet.has(cpAcc) || ownAccountNormSet.has(cpCompact))) {
              tx.isInternal = true;
              tx.category = 'Internal Transfer';
              tx.isInvestmentTransfer = false;
              internalDetectedCount++;
            }
          }
        }
      }

      return { updatedCount, internalDetectedCount, normalizedLabels };
    },

    /**
     * Split raw CSV text into logical records while preserving embedded newlines inside quoted fields (RFC 4180).
     * @param {string} text
     * @returns {string[]}
     */
    splitCSVRecords(text) {
      if (!text || typeof text !== 'string') return [];
      const records = [];
      let current = '';
      let inQuotes = false;

      for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (ch === '"') {
          if (inQuotes && text[i + 1] === '"') {
            current += '""';
            i++;
          } else {
            inQuotes = !inQuotes;
            current += ch;
          }
        } else if ((ch === '\n' || ch === '\r') && !inQuotes) {
          if (ch === '\r' && text[i + 1] === '\n') i++;
          if (current.trim().length > 0) records.push(current);
          current = '';
        } else {
          current += ch;
        }
      }
      if (current.trim().length > 0) records.push(current);
      return records;
    },

    /**
     * Parse a CSV string into standardized transaction objects.
     * @param {string} csvText - Raw CSV text
     * @param {string} [fileName] - Optional filename for account detection fallback
     * @param {Array<Object>} [existingTransactions] - Array of existing transactions for duplicate detection & category learning
     * @param {Object} [customRules] - Optional learned category rules map
     * @returns {{ transactions: Array<Object>, duplicatesCount: number, internalCount: number }}
     */
    parseCSV(csvText, fileName = '', existingTransactions = [], customRules = null) {
      if (!csvText || typeof csvText !== 'string') {
        return { transactions: [], duplicatesCount: 0, internalCount: 0 };
      }

      // 1. Strip UTF-8 BOM if present
      let cleanText = csvText;
      if (cleanText.charCodeAt(0) === 0xFEFF) {
        cleanText = cleanText.slice(1);
      }

      // 2. Split records respecting RFC 4180 quoted embedded newlines
      const rawLines = this.splitCSVRecords(cleanText);
      if (rawLines.length === 0) {
        return { transactions: [], duplicatesCount: 0, internalCount: 0 };
      }

      // 3. Parse headers (auto-detect semicolon, comma, or tab delimiter)
      const delimiter = this.detectDelimiter(rawLines[0]);
      const headers = this.parseLine(rawLines[0], delimiter);
      const accountType = this.detectAccountType(headers, rawLines[1] || '', fileName);

      // 4. Index existing keys for deduplication and harvest user-edited category rules
      const existingKeys = new Set();
      const effectiveRules = Object.assign({}, this.learnedRules, customRules || {});

      if (Array.isArray(existingTransactions)) {
        for (const tx of existingTransactions) {
          if (!tx || !tx.id) continue;
          existingKeys.add(tx.id);

          // If user edited or changed category from automatic default, learn from it
          if (!tx.isInternal && tx.category && tx.category !== 'Income' && tx.category !== 'Internal Transfer') {
            if (tx.isEdited || tx.category !== this.categorizeByDefaultRules(tx)) {
              const keys = this.extractLearningKeys(tx);
              for (const k of keys) {
                effectiveRules[k] = tx.category;
                this.learnedRules[k] = tx.category;
              }
            }
          }
        }
      }

      // 4b. Multi-section Revolut Consolidated Statement v2 CSV format
      if (this.isRevolutConsolidatedCSV(rawLines)) {
        return this.parseRevolutConsolidatedCSV(rawLines, existingKeys, effectiveRules);
      }

      // 5. Parse data rows
      const parsedTransactions = [];
      let duplicatesCount = 0;
      let internalCount = 0;
      const batchOccurrences = new Map();

      for (let i = 1; i < rawLines.length; i++) {
        const line = rawLines[i];
        const cells = this.parseLine(line, delimiter);
        if (cells.length === 0 || cells.every(c => c === '')) continue;

        const row = {};
        for (let h = 0; h < headers.length; h++) {
          row[headers[h]] = cells[h] || '';
        }

        const tx = this.buildTransaction(row, accountType, batchOccurrences, null, effectiveRules);
        if (!tx) continue;

        if (existingKeys.has(tx.id)) {
          duplicatesCount++;
        } else {
          existingKeys.add(tx.id);
          parsedTransactions.push(tx);
          if (tx.isInternal) {
            internalCount++;
          }
        }
      }

      return {
        transactions: parsedTransactions,
        duplicatesCount,
        internalCount
      };
    },

    /**
     * Detect Revolut Consolidated Statement multi-section CSV format
     * (containing per-currency account summaries and `Transaction statement` tables
     * with `Date,Description,Category,Money in/out,...` headers).
     * @param {string[]} rawLines
     * @returns {boolean}
     */
    isRevolutConsolidatedCSV(rawLines) {
      if (!Array.isArray(rawLines) || rawLines.length < 3) return false;
      let hasHeaderRow = false;
      let hasSectionMarker = false;
      for (let i = 0; i < rawLines.length; i++) {
        const line = rawLines[i].trim();
        if (!line) continue;
        if (/^(Current Accounts Summaries|Current Accounts Transaction Statements|Transaction statement)\b/i.test(line)) {
          hasSectionMarker = true;
        }
        if (/^Date\s*,\s*Description\s*,\s*Category\s*,\s*Money in\/out/i.test(line)) {
          hasHeaderRow = true;
          break;
        }
      }
      return hasHeaderRow && hasSectionMarker;
    },

    /**
     * Parse a currency-annotated amount string such as "-1,250.00 CZK", "-$95.40",
     * "-€42.50", or "£19.99" into `{ amount, currency }`.
     * @param {string} val
     * @param {string} [fallbackCurrency='EUR']
     * @returns {{ amount: number, currency: string }}
     */
    parseCurrencyAmount(val, fallbackCurrency = 'EUR') {
      const fallback = String(fallbackCurrency || 'EUR').trim().toUpperCase();
      if (val === null || val === undefined || val === '') {
        return { amount: 0, currency: fallback };
      }
      let str = String(val).trim();
      if (!str) return { amount: 0, currency: fallback };

      // Detect currency from explicit 3-letter ISO code or common currency symbols (including UTF-8 mojibake for €)
      let currency = fallback;
      const isoMatch = str.match(/\b([A-Z]{3})\b/);
      if (isoMatch) {
        currency = isoMatch[1].toUpperCase();
      } else if (str.includes('€') || str.includes('â‚¬')) {
        currency = 'EUR';
      } else if (str.includes('$')) {
        currency = 'USD';
      } else if (str.includes('£') || str.includes('Â£')) {
        currency = 'GBP';
      }

      const isNeg = /^\s*-/.test(str) || /-\s*[\$€£â‚¬Â£\d]/.test(str);
      // Remove currency symbols/codes/letters, keeping digits, commas, and dots
      const numericOnly = str
        .replace(/â‚¬|Â£/g, '')
        .replace(/[^0-9.,]/g, '');
      if (!numericOnly) {
        return { amount: 0, currency };
      }

      const mag = Math.abs(this.parseAmount(numericOnly));
      const amount = isNeg && mag > 0 ? -mag : mag;
      return { amount, currency };
    },

    /**
     * Parse a Revolut Consolidated Statement v2 multi-section CSV into standardized transactions.
     * Supports multiple currency pockets (e.g. CZK, USD, EUR), duplicate `Money in/out` columns
     * (reporting currency + native pocket currency), English month dates, and automatic
     * own-account Exchange -> Internal Transfer marking.
     * @param {string[]} rawLines
     * @param {Set<string>} existingKeys
     * @param {Object} effectiveRules
     * @returns {{ transactions: Array<Object>, duplicatesCount: number, internalCount: number }}
     */
    parseRevolutConsolidatedCSV(rawLines, existingKeys, effectiveRules) {
      const delimiter = ',';
      const parsedTransactions = [];
      let duplicatesCount = 0;
      let internalCount = 0;
      const batchOccurrences = new Map();

      // Pass 1: Harvest account IBANs and institution name from summary sections
      const summaryMetaByPocket = new Map(); // normalized pocket header -> { iban, institution, nature }
      let institutionName = 'Revolut';
      let defaultIban = '';
      let currentSummaryPocket = '';
      let inStatementsSection = false;

      const parsePocketHeader = (cell0) => {
        const m = String(cell0 || '').trim().match(/^(.+?)\s*\(([A-Z]{3})\)$/);
        if (!m) return null;
        return { rawTitle: cell0.trim(), label: m[1].trim(), currency: m[2].toUpperCase() };
      };

      for (let i = 0; i < rawLines.length; i++) {
        const cells = this.parseLine(rawLines[i], delimiter);
        const c0 = (cells[0] || '').trim();
        if (!c0 || /^-{3,}$/.test(c0)) continue;
        if (/^Current Accounts Transaction Statements$/i.test(c0)) {
          inStatementsSection = true;
          break;
        }
        const pocket = parsePocketHeader(c0);
        if (pocket) {
          currentSummaryPocket = pocket.rawTitle.toLowerCase();
          if (!summaryMetaByPocket.has(currentSummaryPocket)) {
            summaryMetaByPocket.set(currentSummaryPocket, { iban: '', nature: '' });
          }
          continue;
        }
        if (/^Account Number/i.test(c0) && cells[1]) {
          const iban = cells[1].trim();
          if (iban) {
            if (!defaultIban) defaultIban = iban;
            if (currentSummaryPocket && summaryMetaByPocket.has(currentSummaryPocket)) {
              summaryMetaByPocket.get(currentSummaryPocket).iban = iban;
            }
          }
        } else if (/^Nature of account/i.test(c0) && cells[1]) {
          if (currentSummaryPocket && summaryMetaByPocket.has(currentSummaryPocket)) {
            summaryMetaByPocket.get(currentSummaryPocket).nature = cells[1].trim();
          }
        } else if (/^Financial institution name/i.test(c0) && cells[1]) {
          const inst = cells[1].trim();
          if (inst.toLowerCase().includes('revolut')) institutionName = 'Revolut';
          else if (inst) institutionName = inst;
        }
      }

      // Pass 2: Parse each currency pocket's Transaction statement table
      let activePocket = null; // { rawTitle, label, currency, accountKey, accountName, accountType }
      let tableCols = null; // { dateIdx, descIdx, catIdx, moneyIndices, feeIndices }
      let reachedStatements = !inStatementsSection; // If file starts directly with Transaction statement

      for (let i = 0; i < rawLines.length; i++) {
        const cells = this.parseLine(rawLines[i], delimiter);
        const c0 = (cells[0] || '').trim();
        if (!c0 || cells.every(c => c === '')) continue;

        if (/^Current Accounts Transaction Statements$/i.test(c0)) {
          reachedStatements = true;
          tableCols = null;
          continue;
        }

        if (!reachedStatements) continue;

        if (/^-{3,}$/.test(c0)) {
          tableCols = null;
          continue;
        }

        // Detect sub-account pocket heading e.g. "Personal Account (EUR)"
        const pocket = parsePocketHeader(c0);
        if (pocket && cells.slice(1).every(c => !c)) {
          const meta = summaryMetaByPocket.get(pocket.rawTitle.toLowerCase()) || {};
          const iban = meta.iban || defaultIban;
          const labelLower = `${pocket.label} ${meta.nature || ''}`.toLowerCase();
          const isSavings = labelLower.includes('saving') || labelLower.includes('flexible') || labelLower.includes('vault');
          const accountType = isSavings ? 'savings' : 'main';
          const accountKey = iban ? `${iban} (${pocket.currency})` : `${institutionName} ${pocket.label} (${pocket.currency})`;
          const accountName = isSavings
            ? `${institutionName} Savings (${pocket.currency})`
            : `${institutionName} (${pocket.currency})`;
          activePocket = {
            rawTitle: pocket.rawTitle,
            label: pocket.label,
            currency: pocket.currency,
            accountKey,
            accountName,
            accountType
          };
          tableCols = null;
          continue;
        }

        if (/^Transaction statement$/i.test(c0)) {
          tableCols = null;
          continue;
        }

        // Detect table header row: Date,Description,Category,Money in/out,...
        if (/^Date$/i.test(c0) && cells.some(c => /^Money in\/out$/i.test(c))) {
          const dateIdx = cells.findIndex(c => /^Date$/i.test(c));
          const descIdx = cells.findIndex(c => /^Description$/i.test(c));
          const catIdx = cells.findIndex(c => /^Category$/i.test(c));
          const moneyIndices = [];
          const feeIndices = [];
          cells.forEach((h, idx) => {
            if (/^Money in\/out$/i.test(h)) moneyIndices.push(idx);
            if (/^Fees$/i.test(h)) feeIndices.push(idx);
          });
          tableCols = { dateIdx, descIdx, catIdx, moneyIndices, feeIndices };
          continue;
        }

        // End of table summary row ("Total,,,...")
        if (/^Total$/i.test(c0)) {
          tableCols = null;
          continue;
        }

        if (!tableCols) continue;

        const rawDate = (cells[tableCols.dateIdx] || '').trim();
        const date = this.normalizeDate(rawDate);
        if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;

        const description = (cells[tableCols.descIdx] || '').trim();
        const rawCategory = tableCols.catIdx >= 0 ? (cells[tableCols.catIdx] || '').trim() : '';

        const pocketCurr = (activePocket && activePocket.currency) || 'EUR';
        // When Revolut exports dual Money in/out columns (reporting currency + native pocket currency),
        // the last non-empty Money in/out column is the native pocket currency amount.
        let nativeAmtObj = { amount: 0, currency: pocketCurr };
        let reportingAmtObj = null;
        if (tableCols.moneyIndices.length >= 2) {
          const rawReporting = (cells[tableCols.moneyIndices[0]] || '').trim();
          const rawNative = (cells[tableCols.moneyIndices[tableCols.moneyIndices.length - 1]] || '').trim();
          if (rawReporting) reportingAmtObj = this.parseCurrencyAmount(rawReporting, 'CZK');
          if (rawNative) {
            nativeAmtObj = this.parseCurrencyAmount(rawNative, pocketCurr);
            // Guarantee pocket currency when symbol encoding is ambiguous
            if (activePocket && activePocket.currency) {
              nativeAmtObj.currency = activePocket.currency;
            }
          } else if (reportingAmtObj) {
            nativeAmtObj = reportingAmtObj;
          }
        } else if (tableCols.moneyIndices.length === 1) {
          const rawMoney = (cells[tableCols.moneyIndices[0]] || '').trim();
          nativeAmtObj = this.parseCurrencyAmount(rawMoney, pocketCurr);
        }

        const amount = nativeAmtObj.amount;
        const currency = nativeAmtObj.currency || pocketCurr;
        const displayDate = this.formatDisplayDate(date);
        const accountKey = (activePocket && activePocket.accountKey) || `${institutionName} (${currency})`;
        const accountName = (activePocket && activePocket.accountName) || `${institutionName} (${currency})`;
        const accountType = (activePocket && activePocket.accountType) || 'main';

        // Extract clean merchant/counterparty name from Revolut description
        let merchant = description;
        const prefixMatch = description.match(/^(?:Payment from|Transfer to|Transfer from|Card payment to|To|From)\s+(.+)$/i);
        if (prefixMatch && prefixMatch[1]) {
          merchant = prefixMatch[1].trim();
        }

        const cleanAcc = accountKey.replace(/[^a-zA-Z0-9]/g, '_').substring(0, 32);
        const cleanDesc = (description || merchant).replace(/[^a-zA-Z0-9]/g, '_').substring(0, 44);
        const baseSig = `revolut_${cleanAcc}_${date}_${amount.toFixed(2)}_${cleanDesc}`;
        const occ = batchOccurrences.get(baseSig) || 0;
        batchOccurrences.set(baseSig, occ + 1);
        const id = `${baseSig}_${occ}`;

        const rawCatLower = rawCategory.toLowerCase();
        const descLower = description.toLowerCase();
        const isCurrencyExchange = rawCatLower === 'exchange' ||
          descLower.startsWith('exchanged to ') ||
          descLower.startsWith('exchanged from ');

        const tx = {
          id,
          dedupKey: id,
          date,
          displayDate,
          account: accountKey,
          accountType,
          accountName,
          amount,
          currency,
          originalAmount: reportingAmtObj ? reportingAmtObj.amount : null,
          originalCurrency: reportingAmtObj ? reportingAmtObj.currency : null,
          merchant,
          description,
          counterpartyAccount: '',
          counterpartyName: prefixMatch && prefixMatch[1] ? prefixMatch[1].trim() : '',
          rawTxType: rawCategory,
          rawCategory,
          category: 'Other',
          isInternal: isCurrencyExchange,
          notes: '',
          city: '',
          isDeleted: false,
          isEdited: false
        };

        if (!tx.isInternal) {
          tx.isInternal = this.isInternalTransfer(tx, {});
        }
        tx.category = this.categorizeTransaction(tx, effectiveRules);
        if (tx.category === 'Internal Transfer') {
          tx.isInternal = true;
        }
        tx.isInvestmentTransfer = this.isInvestmentTransfer(tx);

        if (existingKeys.has(tx.id)) {
          duplicatesCount++;
        } else {
          existingKeys.add(tx.id);
          parsedTransactions.push(tx);
          if (tx.isInternal) {
            internalCount++;
          }
        }
      }

      return {
        transactions: parsedTransactions,
        duplicatesCount,
        internalCount
      };
    },

    /**
     * Parse a single delimited CSV line handling quotes and escaped quotes.
     * @param {string} line - Raw line text
     * @param {string} delimiter - Delimiter character (default ';')
     * @returns {string[]} Array of cell strings with quotes stripped
     */
    parseLine(line, delimiter = ';') {
      const result = [];
      let current = '';
      let inQuotes = false;

      for (let i = 0; i < line.length; i++) {
        const char = line[i];

        if (char === '"') {
          if (inQuotes && line[i + 1] === '"') {
            current += '"';
            i++; // skip escaped quote
          } else {
            inQuotes = !inQuotes;
          }
        } else if (char === delimiter && !inQuotes) {
          result.push(current);
          current = '';
        } else {
          current += char;
        }
      }
      result.push(current);

      return result.map(cell => cell.trim());
    },

    /**
     * Convert European or international numeric string to signed float.
     * Supports "1 234,56", "1.234,56", "1,234.56", "-123,45", "-1,234,567.89".
     * @param {string|number} val
     * @returns {number}
     */
    parseAmount(val) {
      if (val === null || val === undefined || val === '') return 0;
      if (typeof val === 'number') return isNaN(val) ? 0 : (Object.is(val, -0) ? 0 : val);
      let clean = String(val).trim().replace(/\s+/g, '');
      if (!clean) return 0;
      const hasComma = clean.includes(',');
      const hasDot = clean.includes('.');
      if (hasComma && hasDot) {
        if (clean.lastIndexOf(',') > clean.lastIndexOf('.')) {
          clean = clean.replace(/\./g, '').replace(',', '.');
        } else {
          clean = clean.replace(/,/g, '');
        }
      } else if (hasComma) {
        if (/^-?0,\d+$/.test(clean) || /^-?\d+,\d{1,2}$/.test(clean) || (!/^-?\d{1,3}(,\d{3})+$/.test(clean) && /^-?\d+,\d+$/.test(clean))) {
          clean = clean.replace(',', '.');
        } else {
          clean = clean.replace(/,/g, '');
        }
      }
      const num = parseFloat(clean);
      if (isNaN(num)) return 0;
      return Object.is(num, -0) ? 0 : num;
    },

    /**
     * Normalize date string to ISO YYYY-MM-DD.
     * Validates calendar existence (rejects impossible dates such as 31.02.2025 or 32.13.2025).
     * Handles:
     * - "15.01.2025"
     * - "15.01.2025 09:30"
     * - "15. 01. 2025"
     * - "5. 03. 2025"
     * - "6. 1. 2025"
     * - "2025-01-15"
     * @param {string} dateStr
     * @returns {string} ISO YYYY-MM-DD or '' if invalid
     */
    normalizeDate(dateStr) {
      if (!dateStr || typeof dateStr !== 'string') return '';
      let str = dateStr.trim();
      // Remove trailing time if present (e.g. "15.01.2025 09:30")
      str = str.replace(/\s+\d{1,2}:\d{2}(:\d{2})?$/, '');
      // Strip spaces around dots: "15. 01. 2025" -> "15.01.2025"
      const condensed = str.replace(/\s*\.\s*/g, '.').replace(/\s+/g, '');

      const isValidCalendarDate = (y, m, d) => {
        if (m < 1 || m > 12 || d < 1 || d > 31) return false;
        const dt = new Date(Date.UTC(y, m - 1, d));
        return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
      };

      // Match DD.MM.YYYY or D.M.YYYY
      const m = condensed.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
      if (m) {
        const dayNum = parseInt(m[1], 10);
        const monthNum = parseInt(m[2], 10);
        const yearNum = parseInt(m[3], 10);
        if (!isValidCalendarDate(yearNum, monthNum, dayNum)) return '';
        const day = m[1].padStart(2, '0');
        const month = m[2].padStart(2, '0');
        const year = m[3];
        return `${year}-${month}-${day}`;
      }

      // Check if already ISO format
      const isoMatch = condensed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (isoMatch) {
        const yearNum = parseInt(isoMatch[1], 10);
        const monthNum = parseInt(isoMatch[2], 10);
        const dayNum = parseInt(isoMatch[3], 10);
        if (!isValidCalendarDate(yearNum, monthNum, dayNum)) return '';
        return condensed;
      }

      // Match English month-name dates: "Dec 4, 2025", "December 04, 2025", "4 Dec 2025"
      const MONTHS = {
        jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
        may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8,
        sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12
      };
      const cleanMonthStr = str.replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
      const mdyMatch = cleanMonthStr.match(/^([A-Za-z]+)\s+(\d{1,2})\s+(\d{4})$/);
      if (mdyMatch) {
        const monthNum = MONTHS[mdyMatch[1].toLowerCase()];
        const dayNum = parseInt(mdyMatch[2], 10);
        const yearNum = parseInt(mdyMatch[3], 10);
        if (monthNum && isValidCalendarDate(yearNum, monthNum, dayNum)) {
          return `${yearNum}-${String(monthNum).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
        }
        return '';
      }
      const dmyMatch = cleanMonthStr.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
      if (dmyMatch) {
        const dayNum = parseInt(dmyMatch[1], 10);
        const monthNum = MONTHS[dmyMatch[2].toLowerCase()];
        const yearNum = parseInt(dmyMatch[3], 10);
        if (monthNum && isValidCalendarDate(yearNum, monthNum, dayNum)) {
          return `${yearNum}-${String(monthNum).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
        }
        return '';
      }

      return dateStr;
    },

    /**
     * Convert ISO YYYY-MM-DD to DD.MM.YYYY display string.
     * @param {string} isoDate
     * @returns {string}
     */
    formatDisplayDate(isoDate) {
      if (!isoDate || typeof isoDate !== 'string') return '';
      const parts = isoDate.split('-');
      if (parts.length === 3) {
        return `${parts[2]}.${parts[1]}.${parts[0]}`;
      }
      return isoDate;
    },

    /**
     * Detect whether the file is Bank Account or Credit Card.
     * @param {string[]} headers
     * @param {string} sampleLine
     * @param {string} fileName
     * @returns {'bank'|'credit'}
     */
    detectAccountType(headers, sampleLine = '', fileName = '') {
      const headerStr = headers.join(' ').toLowerCase();
      const fileLower = fileName.toLowerCase();

      if (headerStr.includes('kreditní karty') || headerStr.includes('credit card') || fileLower.includes('credit card') || fileLower.includes('credit_card')) {
        return 'credit';
      }
      return 'bank';
    },

    /**
     * Construct a unified Transaction object from a parsed CSV row.
     */
    buildTransaction(row, accountType, batchOccurrences, existingOccurrences, customRules = null) {
      if (accountType === 'credit') {
        const accountNumber = (row['Číslo kreditní karty'] || row['Credit Card'] || row['Card'] || row['Account'] || row['Account Number'] || 'Credit Card').trim();
        const accountName = 'Credit Card';
        const rawDate = row['Datum transakce'] || row['Datum provedení'] || row['Date'] || row['Transaction Date'] || row['Booking Date'] || '';
        const date = this.normalizeDate(rawDate);
        const displayDate = this.formatDisplayDate(date);
        const rawAmt = row['Zaúčtovaná částka'] !== undefined ? row['Zaúčtovaná částka'] : (row['Amount'] !== undefined ? row['Amount'] : row['Value']);
        const amount = this.parseAmount(rawAmt);
        const currency = (row['Měna zaúčtování'] || row['Currency'] || 'CZK').trim();

        const originalAmount = row['Původní částka'] ? this.parseAmount(row['Původní částka']) : null;
        const originalCurrency = row['Původní měna'] || null;

        const rawMerchant = (row['Název Obchodníka'] || row['Název obchodníka'] || row['Merchant'] || row['Payee'] || '').trim();
        const description = (row['Popis/Místo transakce'] || row['Description'] || row['Memo'] || row['Narrative'] || '').trim();
        const rawTxType = (row['Typ transakce'] || row['Type'] || '').trim();
        const rawCategory = (row['Kategorie transakce'] || row['Kategorie'] || row['Category'] || '').trim();
        const notes = (row['Vlastní poznámka'] || row['Notes'] || row['Note'] || '').trim();
        const city = (row['Město'] || row['City'] || '').trim();

        // Multiset deduplication key
        // Base signature includes account, date, amount, and sanitized description/merchant
        const cleanDesc = (description || rawMerchant).replace(/[^a-zA-Z0-9]/g, '_').substring(0, 50);
        const cleanMerch = description && rawMerchant ? `_${rawMerchant.replace(/[^a-zA-Z0-9]/g, '_').substring(0, 30)}` : '';
        const baseSig = `${accountNumber}_${date}_${amount.toFixed(2)}_${cleanDesc}${cleanMerch}`;
        
        const occ = batchOccurrences.get(baseSig) || 0;
        batchOccurrences.set(baseSig, occ + 1);

        const id = `${baseSig}_${occ}`;

        // Normalized merchant name
        let merchant = rawMerchant;
        if (!merchant) {
          merchant = this.extractMerchantFromDesc(description);
        }

        const tx = {
          id,
          dedupKey: id,
          date,
          displayDate,
          account: accountNumber,
          accountType: 'credit',
          accountName,
          amount,
          currency,
          originalAmount,
          originalCurrency,
          merchant,
          description: description || rawTxType,
          rawTxType,
          rawCategory,
          category: 'Other',
          isInternal: false,
          notes,
          city,
          isDeleted: false,
          isEdited: false
        };

        // Determine if internal transfer
        tx.isInternal = this.isInternalTransfer(tx, row);
        tx.category = this.categorizeTransaction(tx, customRules);
        if (tx.category === 'Internal Transfer') {
          tx.isInternal = true;
        }
        tx.isInvestmentTransfer = this.isInvestmentTransfer(tx);

        return tx;
      } else {
        // Skip failed / reverted / pending rows from standard Revolut or international exports
        const rowState = String(row['State'] || row['Status'] || '').trim().toUpperCase();
        if (rowState === 'REVERTED' || rowState === 'FAILED' || rowState === 'DECLINED' || rowState === 'PENDING') {
          return null;
        }

        // Bank account (Main Checking, Savings, Revolut flat CSV, or generic international CSV)
        const accountNumber = (row['Číslo účtu'] || row['Account'] || row['Account Number'] || row['Product'] || '').trim();
        const rawAccountLabel = (row['Název účtu'] || row['Account'] || row['Product'] || '').trim().toLowerCase();
        let accountName = 'Main Checking';
        let accType = 'main';

        if (rawAccountLabel.includes('savings') || rawAccountLabel.includes('spoř') || rawAccountLabel.includes('spor') ||
            accountNumber.toLowerCase().includes('savings')) {
          accountName = 'Savings';
          accType = 'savings';
        } else if (rawAccountLabel.includes('credit') || rawAccountLabel.includes('card')) {
          accountName = 'Credit Card';
          accType = 'credit';
        }

        const rawDate = row['Datum provedení'] || row['Datum zaúčtování'] || row['Completed Date'] || row['Started Date'] || row['Date'] || row['Booking Date'] || row['Transaction Date'] || '';
        const date = this.normalizeDate(rawDate);
        const displayDate = this.formatDisplayDate(date);
        const amount = this.parseAmount(row['Zaúčtovaná částka'] !== undefined ? row['Zaúčtovaná částka'] : (row['Amount'] !== undefined ? row['Amount'] : row['Value']));
        const currency = (row['Měna účtu'] || row['Currency'] || 'CZK').trim();

        const originalAmount = row['Původní částka'] ? this.parseAmount(row['Původní částka']) : null;
        const originalCurrency = row['Původní měna'] || null;

        const rawMerchant = (row['Název obchodníka'] || row['Merchant'] || row['Payee'] || '').trim();
        const counterpartyAccount = (row['Číslo protiúčtu'] || row['Counterparty Account'] || '').trim();
        const counterpartyName = (row['Název protiúčtu'] || row['Counterparty'] || '').trim();
        const message = (row['Zpráva'] || row['Description'] || row['Memo'] || row['Narrative'] || '').trim();
        const bankNote = (row['Poznámka'] || row['Notes'] || '').trim();
        const rawTxType = (row['Typ transakce'] || row['Type'] || '').trim();
        const rawCategory = (row['Kategorie transakce'] || row['Kategorie'] || row['Category'] || '').trim();
        const vs = (row['VS'] || '').trim();
        const ks = (row['KS'] || '').trim();
        const city = (row['Město'] || row['City'] || '').trim();

        let description = [rawTxType, message].filter(Boolean).join(' - ');
        if (!description) description = rawCategory;

        const txId = (row['Id transakce'] || row['ID'] || row['Transaction ID'] || '').trim();
        let id;
        if (txId) {
          id = accountNumber ? `${accountNumber}_${txId}` : txId;
        } else {
          const cleanDesc = (description || rawMerchant).replace(/[^a-zA-Z0-9]/g, '_').substring(0, 50);
          const baseSig = `${accountNumber || accType}_${date}_${amount.toFixed(2)}_${cleanDesc}`;
          const occ = batchOccurrences.get(baseSig) || 0;
          batchOccurrences.set(baseSig, occ + 1);
          id = `${baseSig}_${occ}`;
        }

        let merchant = rawMerchant;
        if (!merchant) {
          if (counterpartyName) {
            merchant = counterpartyName;
          } else if (message) {
            merchant = this.extractMerchantFromDesc(message);
          } else if (bankNote) {
            merchant = this.extractMerchantFromDesc(bankNote);
          } else {
            merchant = counterpartyName || rawCategory;
          }
        }

        const tx = {
          id,
          dedupKey: id,
          date,
          displayDate,
          account: accountNumber,
          accountType: accType,
          accountName,
          amount,
          currency,
          originalAmount,
          originalCurrency,
          merchant,
          description,
          counterpartyAccount,
          counterpartyName,
          rawTxType,
          rawCategory,
          vs,
          ks,
          category: 'Other',
          isInternal: false,
          notes: bankNote,
          city,
          isDeleted: false,
          isEdited: false
        };

        tx.isInternal = this.isInternalTransfer(tx, row);
        tx.category = this.categorizeTransaction(tx, customRules);
        if (tx.category === 'Internal Transfer') {
          tx.isInternal = true;
        }
        tx.isInvestmentTransfer = this.isInvestmentTransfer(tx);

        return tx;
      }
    },

    /**
     * Detect if a transaction is a transfer to an investment account.
     * @param {Object} tx
     * @returns {boolean}
     */
    isInvestmentTransfer(tx) {
      if (!tx || tx.isDeleted) return false;
      if (global.PFD && global.PFD.Assets && typeof global.PFD.Assets.isInvestmentTransfer === 'function') {
        return global.PFD.Assets.isInvestmentTransfer(tx);
      }
      if (tx.isInvestmentTransfer === true) return true;

      // Transfers to investment accounts are outgoing debits; incoming deposits/credits are not purchases
      if (Number(tx.amount) >= 0) return false;

      if (tx.category === 'Investments') return true;

      const isCard = tx.accountType === 'credit';
      if (isCard) return false;
      const text = normalizeText([
        tx.counterpartyAccount,
        tx.counterpartyName,
        tx.merchant,
        tx.description,
        tx.notes,
        tx.rawTxType,
        tx.rawCategory
      ].filter(Boolean).join(' '));

      return matchInvestments(text);
    },

    /**
     * Check if a transaction is an internal transfer between own accounts or CC repayment.
     * @param {Object} tx
     * @param {Object} row
     * @returns {boolean}
     */
    isInternalTransfer(tx, row = {}) {
      const noteLower = (tx.notes || '').toLowerCase();
      const descLower = (tx.description || '').toLowerCase();
      const msgLower = (row['Zpráva'] || '').toLowerCase();
      const rawTypeLower = (tx.rawTxType || '').toLowerCase();
      const combined = `${noteLower} ${descLower} ${msgLower}`;

      // 1. Own-account / internal transfer keywords (English + optional Central-European bank presets)
      if (rawTypeLower === 'exchange' ||
          combined.includes('internal transfer') ||
          /\bown account\b/.test(combined) ||
          combined.includes('převod mezi vlastními účty') ||
          combined.includes('prevod mezi vlastnimi ucty') ||
          combined.includes('vlastní účet') ||
          combined.includes('vlastni ucet') ||
          combined.includes('vlastními účty') ||
          combined.includes('vlastnimi ucty')) {
        return true;
      }

      // 2. Credit Card payoffs from checking or in credit card statement
      if (tx.accountType === 'credit') {
        if (rawTypeLower === 'splátka klienta' ||
            rawTypeLower === 'splatka klienta' ||
            descLower.includes('splátka klienta') ||
            descLower.includes('splatka klienta') ||
            descLower.includes('credit card payoff') ||
            descLower.includes('credit card payment') ||
            /^\s*card payment\s*$/.test(descLower)) {
          return true;
        }
      } else if (combined.includes('splátka kreditní karty') ||
                 combined.includes('splatka kreditni karty') ||
                 combined.includes('credit card payoff')) {
        return true;
      }

      return false;
    },

    /**
     * Categorize transaction based on learned rules first, then built-in rules.
     * @param {Object} tx
     * @param {Object} [customRules]
     * @returns {string} Category name
     */
    categorizeTransaction(tx, customRules = null) {
      if (tx.isInternal) {
        return 'Internal Transfer';
      }

      const learned = this.getLearnedCategory(tx, customRules);
      if (learned) {
        return learned;
      }

      return this.categorizeByDefaultRules(tx);
    },

    /**
     * Built-in rule-based categorization for income (Salary, Transfers, Interest, Other)
     * and expenses.
     * @param {Object} tx
     * @returns {string} Category name
     */
    categorizeByDefaultRules(tx) {
      if (tx.isInternal) {
        return 'Internal Transfer';
      }

      const text = normalizeText([
        tx.merchant,
        tx.description,
        tx.notes,
        tx.counterpartyName,
        tx.counterpartyAccount,
        tx.rawTxType,
        tx.rawCategory
      ].filter(Boolean).join(' '));
      const rawTypeNorm = normalizeText(tx.rawTxType);
      const rawCatNorm = normalizeText(tx.rawCategory);

      // Income (External inflows: Salary, Transfers, Interest, Other)
      if (Number(tx.amount) > 0) {
        // 1. Interest
        if (rawCatNorm === 'urok' ||
            rawTypeNorm === 'kladny urok' ||
            text.includes('kladny urok') ||
            /(^|[^a-z0-9])urok($|[^a-z0-9])/.test(text) ||
            text.includes('interest')) {
          return 'Interest';
        }

        // 2. Salary (payroll excluding expense reimbursements, refunds, cashbacks, dividends)
        const isNotSalary =
          text.includes('expense') ||
          text.includes('refund') ||
          text.includes('cashback') ||
          text.includes('vraceni') ||
          text.includes('reklamace') ||
          text.includes('dividend');
        if (!isNotSalary && (
            text.includes('salary') ||
            text.includes('vyplata') ||
            text.includes('mzda') ||
            text.includes('payroll') ||
            text.includes('wages'))) {
          return 'Salary';
        }

        // 3. Transfers (person-to-person, Revolut, FX conversions, incoming bank transfers)
        const isRefundOrBonus =
          text.includes('bonus') ||
          text.includes('odmena') ||
          text.includes('vklad hotovosti') ||
          text.includes('expense') ||
          text.includes('refund') ||
          text.includes('vraceni') ||
          text.includes('navrat') ||
          text.includes('reklamace') ||
          text.includes('cashback');

        if (!isRefundOrBonus && (
            text.includes('sent from revolut') ||
            text.includes('revolut') ||
            text.includes('wise') ||
            text.includes('konverze') ||
            text.includes('smenarna') ||
            text.includes('paypal') ||
            text.includes('transfer') ||
            text.includes('prevod') ||
            text.includes('prichozi uhrada') ||
            text.includes('prichozi okamzita uhrada') ||
            rawTypeNorm === 'prichozi uhrada' || rawTypeNorm === 'prichozi okamzita uhrada')) {
          return 'Transfers';
        }

        const mappedIncomeCat = mapBankRawCategory(tx.rawCategory, tx.amount);
        if (mappedIncomeCat) return mappedIncomeCat;

        // 4. Other positive inflows (bonuses, cash deposits, expense reimbursements, card refunds)
        return 'Other';
      }

      // Investments (brokerages, ETFs, pension funds — non-card outflows)
      const isCardTx = tx && tx.accountType === 'credit';
      if (!isCardTx && matchInvestments(text)) {
        return 'Investments';
      }

      // Food Delivery (checked before Dining & Transport so "Uber Eats" / "Bolt Food" don't hit Transport)
      if (matchDelivery(text)) {
        return 'Food Delivery';
      }

      // Groceries
      if (matchGroceries(text)) {
        return 'Groceries';
      }

      // Health & Wellness (checked before Shopping so pharmacies/drugstores like DM/Rossmann/Notino classify properly)
      if (matchHealth(text)) {
        return 'Health & Wellness';
      }

      // Subscriptions (checked before Housing/Shopping so Netflix/Spotify/Apple/ChatGPT classify properly)
      if (matchSubscriptions(text)) {
        return 'Subscriptions';
      }

      // Housing (Rent, Mortgage, Utilities, Telecom/Internet)
      if (matchHousing(text)) {
        return 'Housing';
      }

      // Dining & Cafes
      if (matchDining(text)) {
        return 'Dining & Cafes';
      }

      // Transport & Mobility
      if (matchTransport(text)) {
        return 'Transport & Mobility';
      }

      // Shopping & Discretionary
      if (matchShopping(text)) {
        return 'Shopping';
      }

      // Taxes & Bank Fees
      if (matchTaxFee(text)) {
        return 'Taxes & Bank Fees';
      }

      // Fallback 1: Bank-provided CSV category column mapping
      const mappedRawCat = mapBankRawCategory(tx.rawCategory, tx.amount);
      if (mappedRawCat) {
        return mappedRawCat;
      }

      // Fallback 2: Outgoing P2P / FX / bank transfers without merchant keyword match
      if (!isCardTx && (
          text.includes('revolut') ||
          text.includes('wise') ||
          text.includes('paypal') ||
          text.includes('konverze') ||
          text.includes('smenarna') ||
          rawTypeNorm.includes('odchozi uhrada') ||
          rawTypeNorm.includes('odchozi okamzita uhrada') ||
          rawTypeNorm.includes('trvaly prikaz') ||
          rawTypeNorm.includes('sepa'))) {
        return 'Transfers';
      }

      return 'Other';
    },

    /**
     * Detect the most likely delimiter (';', ',', or '\t') for a CSV line outside quotes.
     * @param {string} line
     * @returns {string}
     */
    detectDelimiter(line) {
      if (!line || typeof line !== 'string') return ';';
      const candidates = [';', ',', '\t'];
      let bestDelim = ';';
      let bestCount = -1;
      for (const delim of candidates) {
        let count = 0;
        let inQuotes = false;
        for (let i = 0; i < line.length; i++) {
          const ch = line[i];
          if (ch === '"') inQuotes = !inQuotes;
          else if (ch === delim && !inQuotes) count++;
        }
        if (count > bestCount) {
          bestCount = count;
          bestDelim = delim;
        }
      }
      return bestCount > 0 ? bestDelim : ',';
    },

    /**
     * Parse a numeric string supporting both US (1,234.56) and European (1 234,56) formats.
     * @param {string|number} val
     * @returns {number}
     */
    parsePortfolioNumber(val) {
      if (val === null || val === undefined || val === '') return NaN;
      if (typeof val === 'number') return val;
      let str = String(val).trim().replace(/\s+/g, '').replace(/[€$£%]/g, '');
      if (!str) return NaN;
      const hasComma = str.includes(',');
      const hasDot = str.includes('.');
      if (hasComma && hasDot) {
        // Whichever appears last is the decimal separator
        if (str.lastIndexOf(',') > str.lastIndexOf('.')) {
          str = str.replace(/\./g, '').replace(',', '.');
        } else {
          str = str.replace(/,/g, '');
        }
      } else if (hasComma) {
        // Leading zero (e.g. "0,12345"), 1-4 decimal digits, or single comma not matching thousands grouping -> decimal separator
        if (/^-?0,\d+$/.test(str) || /^-?\d+,\d{1,4}$/.test(str) || (!/^-?\d{1,3}(,\d{3})+$/.test(str) && /^-?\d+,\d+$/.test(str))) {
          str = str.replace(',', '.');
        } else {
          str = str.replace(/,/g, '');
        }
      }
      const num = parseFloat(str);
      return isNaN(num) ? NaN : num;
    },

    /**
     * Auto-recognize whether a CSV file contains Investment Portfolio holdings or Bank/Card Transactions.
     * @param {string} csvText
     * @param {string} [fileName='']
     * @returns {'portfolio'|'transactions'}
     */
    detectCSVType(csvText, fileName = '') {
      if (!csvText || typeof csvText !== 'string') return 'transactions';
      let cleanText = csvText.charCodeAt(0) === 0xFEFF ? csvText.slice(1) : csvText;
      const rawLines = this.splitCSVRecords(cleanText);
      if (rawLines.length === 0) return 'transactions';

      // 1. IBKR Activity Statement multi-section format
      if (rawLines.some(l => /^Open Positions\s*,\s*(Header|Data)/i.test(l.trim()))) {
        return 'portfolio';
      }

      // 1b. Revolut Consolidated Statement or Standard Revolut Transaction Statement
      if (this.isRevolutConsolidatedCSV(rawLines)) {
        return 'transactions';
      }

      const delim = this.detectDelimiter(rawLines[0]);
      const headers = this.parseLine(rawLines[0], delim).map(h => h.toLowerCase().trim());
      const headerJoined = headers.join(' | ');

      if (
        (headerJoined.includes('started date') || headerJoined.includes('completed date')) &&
        headerJoined.includes('amount')
      ) {
        return 'transactions';
      }

      // 2. Explicit Central-European / Czech bank or credit card transaction columns
      if (
        headerJoined.includes('datum provedení') ||
        headerJoined.includes('datum transakce') ||
        headerJoined.includes('zaúčtovaná částka') ||
        headerJoined.includes('číslo účtu') ||
        headerJoined.includes('číslo kreditní karty')
      ) {
        return 'transactions';
      }

      // 3. Portfolio holdings column signatures (IBKR, XTB, Trading 212, generic brokerage)
      const symbolHeaders = ['symbol', 'ticker', 'isin', 'financial instrument', 'instrument', 'product', 'security'];
      const holdingMetricHeaders = [
        'shares', 'quantity', 'position', 'units', 'qty',
        'last price', 'close price', 'mark price', 'closing', 'current price', 'market price',
        'cost basis', 'avg price', 'average price', 'cost price',
        'market value', 'local value', 'unrealized'
      ];

      const hasSymbolCol = headers.some(h => symbolHeaders.some(k => h === k || h.includes(k)));
      const hasMetricCol = headers.some(h => holdingMetricHeaders.some(k => h === k || h.includes(k)));

      if (hasSymbolCol && hasMetricCol) {
        return 'portfolio';
      }

      // 4. Filename hint fallback with at least a symbol/ticker column
      const fnLower = String(fileName || '').toLowerCase();
      if (hasSymbolCol && /(?:^|[^a-z0-9])(portfolio|holding|holdings|position|positions|ibkr|xtb|trading212|stocks|etf|rsu)(?:$|[^a-z0-9])/.test(fnLower)) {
        return 'portfolio';
      }

      return 'transactions';
    },

    /**
     * Parse an Investment Portfolio CSV (IBKR Activity Statement, IBKR Flex/Export, XTB, Trading 212, RSU, or generic)
     * into standardized holding objects ready for PFD.Assets.upsertPortfolioHoldings().
     * @param {string} csvText
     * @param {string} [fileName='']
     * @returns {{ holdings: Array<Object>, portfolioType: string, accountLabel: string, skippedRows: number }}
     */
    parsePortfolioCSV(csvText, fileName = '') {
      if (!csvText || typeof csvText !== 'string') {
        return { holdings: [], portfolioType: 'Brokerage', accountLabel: 'Main Portfolio', skippedRows: 0 };
      }

      let cleanText = csvText.charCodeAt(0) === 0xFEFF ? csvText.slice(1) : csvText;
      const rawLines = this.splitCSVRecords(cleanText);
      if (rawLines.length === 0) {
        return { holdings: [], portfolioType: 'Brokerage', accountLabel: 'Main Portfolio', skippedRows: 0 };
      }

      const fnLower = String(fileName || '').toLowerCase();
      let defaultPortfolioType = 'Brokerage';
      if (fnLower.includes('xtb')) defaultPortfolioType = 'XTB';
      else if (fnLower.includes('trading212') || fnLower.includes('trading 212')) defaultPortfolioType = 'Trading 212';
      else if (fnLower.includes('rsu')) defaultPortfolioType = 'RSU';
      else if (fnLower.includes('ibkr') || fnLower.includes('interactive')) defaultPortfolioType = 'IBKR';

      let defaultAccountLabel = 'Main Account';
      if (fnLower.includes('secondary') || fnLower.includes('family')) {
        defaultAccountLabel = 'Secondary Portfolio';
      } else if (fnLower.includes('unvested')) {
        defaultAccountLabel = 'Unvested';
      } else if (fnLower.includes('vested')) {
        defaultAccountLabel = 'Vested';
      }

      const holdings = [];
      let skippedRows = 0;

      // Mode A: IBKR Activity Statement multi-section CSV ("Open Positions,Header,..." / "Open Positions,Data,...")
      const openPosHeaderIdx = rawLines.findIndex(l => /^Open Positions\s*,\s*Header\b/i.test(l.trim()));
      if (openPosHeaderIdx !== -1) {
        defaultPortfolioType = 'IBKR';
        const headerCells = this.parseLine(rawLines[openPosHeaderIdx], ',').map(h => h.toLowerCase().trim());
        const findIdx = (names) => headerCells.findIndex(h => names.includes(h));

        const idxDisc = findIdx(['datadiscriminator', 'data discriminator']);
        const idxSym = findIdx(['symbol', 'ticker']);
        const idxName = findIdx(['description', 'name', 'security name']);
        const idxQty = findIdx(['quantity', 'position', 'shares']);
        const idxClose = findIdx(['close price', 'mark price', 'last price', 'price']);
        const idxCostPrice = findIdx(['cost price', 'avg price']);
        const idxCostBasis = findIdx(['cost basis']);
        const idxValue = findIdx(['value', 'market value']);
        const idxCurr = findIdx(['currency', 'curr']);
        const idxAcc = findIdx(['account', 'clientaccountid']);

        for (let i = openPosHeaderIdx + 1; i < rawLines.length; i++) {
          const line = rawLines[i].trim();
          if (!/^Open Positions\s*,\s*Data\b/i.test(line)) continue;
          const cells = this.parseLine(line, ',');
          const disc = idxDisc !== -1 ? String(cells[idxDisc] || '').toLowerCase() : '';
          if (disc.includes('total') || disc.includes('subtotal')) continue;

          const symbol = idxSym !== -1 ? String(cells[idxSym] || '').trim().toUpperCase() : '';
          const shares = idxQty !== -1 ? this.parsePortfolioNumber(cells[idxQty]) : NaN;
          if (!symbol || isNaN(shares) || shares <= 0) {
            skippedRows++;
            continue;
          }

          const rawCurr = idxCurr !== -1 ? String(cells[idxCurr] || 'EUR').trim() : 'EUR';
          const rawCurrUpper = rawCurr.toUpperCase();
          const isPenceInput = (rawCurrUpper === 'GBX' || rawCurr === 'GBp');
          const priceCurrency = isPenceInput ? 'GBP' : (rawCurrUpper || 'EUR');
          const currency = priceCurrency;

          let lastPrice = idxClose !== -1 ? this.parsePortfolioNumber(cells[idxClose]) : NaN;
          if (!isNaN(lastPrice) && isPenceInput) {
            lastPrice = lastPrice / 100.0;
          }
          const marketVal = idxValue !== -1 ? this.parsePortfolioNumber(cells[idxValue]) : NaN;
          if ((isNaN(lastPrice) || lastPrice <= 0) && !isNaN(marketVal) && marketVal > 0) {
            lastPrice = marketVal / shares;
          }
          if (isNaN(lastPrice) || lastPrice < 0) lastPrice = 0;

          const costBasisRaw = idxCostBasis !== -1 ? this.parsePortfolioNumber(cells[idxCostBasis]) : NaN;
          const avgPriceRaw = idxCostPrice !== -1 ? this.parsePortfolioNumber(cells[idxCostPrice]) : NaN;
          const accLabel = (idxAcc !== -1 && cells[idxAcc]) ? String(cells[idxAcc]).trim() : defaultAccountLabel;

          holdings.push({
            portfolioType: defaultPortfolioType,
            accountLabel: accLabel,
            symbol,
            name: (idxName !== -1 && cells[idxName]) ? String(cells[idxName]).trim() : symbol,
            shares,
            lastPrice: Math.round(lastPrice * 10000) / 10000,
            priceCurrency,
            currency,
            costBasis: !isNaN(costBasisRaw) ? Math.abs(costBasisRaw) : (!isNaN(avgPriceRaw) ? Math.abs(shares * (isPenceInput ? avgPriceRaw / 100 : avgPriceRaw)) : undefined)
          });
        }

        return { holdings, portfolioType: defaultPortfolioType, accountLabel: defaultAccountLabel, skippedRows };
      }

      // Mode B: Standard tabular portfolio CSV (comma, semicolon, or tab delimited)
      const delim = this.detectDelimiter(rawLines[0]);
      const headers = this.parseLine(rawLines[0], delim).map(h => h.toLowerCase().trim());

      const matchCol = (candidates, exclude = new Set()) => {
        for (const c of candidates) {
          const exact = headers.findIndex((h, i) => !exclude.has(i) && h === c);
          if (exact !== -1) return exact;
        }
        for (const c of candidates) {
          const partial = headers.findIndex((h, i) => !exclude.has(i) && h.includes(c));
          if (partial !== -1) return partial;
        }
        return -1;
      };

      const claimed = new Set();
      const claim = (candidates) => {
        const idx = matchCol(candidates, claimed);
        if (idx !== -1) claimed.add(idx);
        return idx;
      };

      const idxSym = claim(['symbol', 'ticker', 'financial instrument', 'instrument', 'isin', 'product']);
      const idxPortfolio = claim(['portfolio type', 'portfolio', 'broker', 'platform', 'institution']);
      const idxAccount = claim(['account name', 'account', 'subaccount', 'clientaccountid']);
      const idxName = claim(['security name', 'description', 'name', 'product', 'instrument name', 'company']);
      const idxQty = claim(['shares', 'quantity', 'position', 'units', 'qty', 'amount']);
      const idxCostBasis = claim(['cost basis', 'total cost', 'book cost', 'invested']);
      const idxAvgPrice = claim(['avg price', 'average price', 'cost price', 'buy price', 'open price']);
      const idxCurr = claim(['price currency', 'currency', 'curr', 'ccy', 'local currency']);
      const idxPrice = claim(['last price', 'close price', 'mark price', 'closing', 'current price', 'market price', 'price']);
      const idxMarketVal = claim(['market value', 'local value', 'value in eur', 'value in czk', 'value in usd', 'value']);

      for (let i = 1; i < rawLines.length; i++) {
        const cells = this.parseLine(rawLines[i], delim);
        if (cells.length === 0 || cells.every(c => c === '')) continue;

        const rawSym = idxSym !== -1 ? String(cells[idxSym] || '').trim() : '';
        if (!rawSym || /^(total|subtotal|cash|sum)$/i.test(rawSym)) {
          skippedRows++;
          continue;
        }

        const shares = idxQty !== -1 ? this.parsePortfolioNumber(cells[idxQty]) : NaN;
        if (isNaN(shares) || shares <= 0) {
          skippedRows++;
          continue;
        }

        const rawCurr = idxCurr !== -1 ? String(cells[idxCurr] || '').trim() : '';
        let priceCurrency = 'EUR';
        let isPenceInput = false;
        if (rawCurr) {
          const rawCurrUpper = rawCurr.toUpperCase();
          isPenceInput = (rawCurrUpper === 'GBX' || rawCurr === 'GBp');
          priceCurrency = isPenceInput ? 'GBP' : rawCurrUpper;
        } else if (idxMarketVal !== -1 && headers[idxMarketVal].includes('usd')) {
          priceCurrency = 'USD';
        } else if (idxMarketVal !== -1 && headers[idxMarketVal].includes('czk')) {
          priceCurrency = 'CZK';
        } else if (idxMarketVal !== -1 && headers[idxMarketVal].includes('gbp')) {
          priceCurrency = 'GBP';
        }
        const currency = priceCurrency;

        let lastPrice = idxPrice !== -1 ? this.parsePortfolioNumber(cells[idxPrice]) : NaN;
        if (!isNaN(lastPrice) && isPenceInput) {
          lastPrice = lastPrice / 100.0;
        }
        const marketVal = idxMarketVal !== -1 ? this.parsePortfolioNumber(cells[idxMarketVal]) : NaN;
        if ((isNaN(lastPrice) || lastPrice <= 0) && !isNaN(marketVal) && marketVal > 0) {
          lastPrice = marketVal / shares;
        }
        if (isNaN(lastPrice) || lastPrice < 0) lastPrice = 0;

        const costBasisRaw = idxCostBasis !== -1 ? this.parsePortfolioNumber(cells[idxCostBasis]) : NaN;
        const avgPriceRaw = idxAvgPrice !== -1 ? this.parsePortfolioNumber(cells[idxAvgPrice]) : NaN;
        const pType = (idxPortfolio !== -1 && cells[idxPortfolio]) ? String(cells[idxPortfolio]).trim() : defaultPortfolioType;
        const accLabel = (idxAccount !== -1 && cells[idxAccount]) ? String(cells[idxAccount]).trim() : defaultAccountLabel;
        const symbol = rawSym.toUpperCase();
        const name = (idxName !== -1 && cells[idxName]) ? String(cells[idxName]).trim() : symbol;

        holdings.push({
          portfolioType: pType,
          accountLabel: accLabel,
          symbol,
          name,
          shares,
          lastPrice: Math.round(lastPrice * 10000) / 10000,
          priceCurrency,
          currency,
          costBasis: !isNaN(costBasisRaw)
            ? Math.abs(costBasisRaw)
            : (!isNaN(avgPriceRaw) ? Math.abs(shares * (isPenceInput ? avgPriceRaw / 100 : avgPriceRaw)) : undefined)
        });
      }

      return {
        holdings,
        portfolioType: (holdings[0] && holdings[0].portfolioType) || defaultPortfolioType,
        accountLabel: (holdings[0] && holdings[0].accountLabel) || defaultAccountLabel,
        skippedRows
      };
    },

    /**
     * Clean raw transaction description into merchant name.
     */
    extractMerchantFromDesc(desc) {
      if (!desc) return '';
      let clean = desc.trim();
      // Remove common prefixes
      clean = clean.replace(/^(DEKUJEME,\s*|GO\/\s*|PLATBA\s*|NAKUP\s*|PAYMENT\s*)/i, '');
      // Remove trailing transaction locations or noise
      clean = clean.split('*')[0].split('/')[0].trim();
      return clean || desc;
    }
  };

  // Export for both browser and Node.js
  if (typeof window !== 'undefined') {
    window.PFD = window.PFD || {};
    window.PFD.Parser = Parser;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Parser;
  }
})(typeof window !== 'undefined' ? window : globalThis);
