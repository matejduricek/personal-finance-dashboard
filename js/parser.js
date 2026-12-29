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

  const GENERIC_RULE_TERMS = new Set([
    'příchozí úhrada', 'prichozi uhrada',
    'příchozí okamžitá úhrada', 'prichozi okamzita uhrada',
    'odchozí úhrada', 'odchozi uhrada',
    'odchozí okamžitá úhrada', 'odchozi okamzita uhrada',
    'platba kartou', 'splátka klienta', 'splatka klienta',
    'kladný úrok', 'kladny urok', 'úrok', 'urok',
    'bank account', 'credit card', 'main checking', 'savings',
    'ostatní', 'other', 'trvalý příkaz', 'trvaly prikaz', 'inkaso'
  ]);

  // Hoisted module-level keyword lists to avoid per-transaction array allocations
  const INV_KEYWORDS = [
    'interactive brokers', 'ibkr', 'broker', 'etf', 'investments',
    'penzijní', 'penzijni', 'pension', 'retirement',
    'vanguard', 'ishares', 'fidelity', 'schwab', 'xtb', 'trading 212', 'vwce', 'vuaa', 'iwda'
  ];
  const SUB_KEYWORDS = [
    'spotify', 'netflix', 'youtube', 'disney', 'apple', 'icloud',
    'google one', 'amazon prime', 'microsoft 365', 'dropbox', 'adobe',
    'správa karty', 'sprava karty', 'poplatek za kartu', 'card fee'
  ];
  const DELIVERY_KEYWORDS = ['uber eats', 'doordash', 'grubhub', 'deliveroo', 'just eat', 'food delivery'];
  const GROC_KEYWORDS = [
    'supermarket', 'grocery', 'groceries', 'lidl', 'aldi', 'carrefour',
    'costco', 'walmart', 'whole foods', 'trader joe', 'potraviny',
    'pekárna', 'pekarna', 'bakery'
  ];
  const DINING_KEYWORDS = [
    'coffee', 'mcdonald', 'starbucks', 'pizza', 'sushi',
    'restaurace', 'restaurant', 'kavarna', 'kavárna', 'bistro', 'cukrarna', 'cukrárna',
    'bar', 'cafe', 'caffe', 'bakery'
  ];
  const TRANS_KEYWORDS = [
    'transit', 'metro', 'subway', 'train', 'bus', 'uber', 'lyft', 'bolt', 'taxi',
    'shell', 'bp', 'exxon', 'fuel', 'gas station', 'parking', 'parkov',
    'garaz', 'garáž', 'garage'
  ];
  const SHOP_KEYWORDS = [
    'amazon', 'ikea', 'zara', 'h&m', 'target', 'best buy', 'steam',
    'electronics', 'apparel', 'retail'
  ];
  const HEALTH_KEYWORDS = ['pharmacy', 'drugstore', 'lékárna', 'lekarna', 'clinic', 'dental', 'hospital', 'fitness', 'gym', 'health'];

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
      const norm = (v) => String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');
      const isSpecific = (s) => s.length > 1 && !GENERIC_RULE_TERMS.has(s);

      const merchant = norm(tx.merchant);
      const cpAcc = norm(tx.counterpartyAccount);
      const cpName = norm(tx.counterpartyName);
      const desc = norm(tx.description);
      const notes = norm(tx.notes || tx.note);
      const isReimbOrRefund = /(?<![\p{L}\p{N}_])(expense|expenses|refund|bonus|odměna|odmena|vrácení|vraceni|návrat|navrat|reklamace)(?![\p{L}\p{N}_])/iu.test(`${desc} ${notes}`);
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
      if (!cleanCat || cleanCat === 'Internal Transfer') return this.learnedRules;

      const keys = this.extractLearningKeys(tx);
      for (const key of keys) {
        this.learnedRules[key] = cleanCat;
        if (targetStore && typeof targetStore === 'object') {
          targetStore[key] = cleanCat;
        }
      }
      return targetStore || this.learnedRules;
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
        tx.isInvestmentTransfer = this.isInvestmentTransfer(tx);

        return tx;
      } else {
        // Bank account (Main Checking, Savings, or generic international CSV)
        const accountNumber = (row['Číslo účtu'] || row['Account'] || row['Account Number'] || '').trim();
        const rawAccountLabel = (row['Název účtu'] || row['Account'] || '').trim().toLowerCase();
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

        const rawDate = row['Datum provedení'] || row['Datum zaúčtování'] || row['Date'] || row['Booking Date'] || row['Transaction Date'] || '';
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
        const rawCategory = (row['Kategorie transakce'] || row['Category'] || '').trim();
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
      const text = [
        tx.counterpartyAccount,
        tx.counterpartyName,
        tx.merchant,
        tx.description,
        tx.notes,
        tx.rawTxType,
        tx.rawCategory
      ].filter(Boolean).join(' ').toLowerCase();

      return INV_KEYWORDS.some(k => text.includes(k));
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
      if (combined.includes('internal transfer') ||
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

      const text = [
        tx.merchant,
        tx.description,
        tx.notes,
        tx.counterpartyName,
        tx.counterpartyAccount,
        tx.rawTxType,
        tx.rawCategory
      ].filter(Boolean).join(' ').toLowerCase();

      // Income (External inflows: Salary, Transfers, Interest, Other)
      if (Number(tx.amount) > 0) {
        // 1. Interest
        if (tx.rawCategory === 'Úrok' || tx.rawCategory === 'Urok' ||
            tx.rawTxType === 'Kladný úrok' || tx.rawTxType === 'Kladny urok' ||
            text.includes('kladný úrok') || text.includes('kladny urok') ||
            text.includes('úrok') || text.includes('urok') ||
            text.includes('interest')) {
          return 'Interest';
        }

        // 2. Salary (payroll excluding expense reimbursements)
        if (!text.includes('expense') && (
            text.includes('salary') ||
            text.includes('výplata') || text.includes('vyplata') ||
            text.includes('mzda') ||
            text.includes('payroll') ||
            text.includes('wages'))) {
          return 'Salary';
        }

        // 3. Transfers (person-to-person, Revolut, FX conversions, incoming bank transfers)
        const isRefundOrBonus =
          text.includes('bonus') ||
          text.includes('odměna') || text.includes('odmena') ||
          text.includes('vklad hotovosti') ||
          text.includes('expense') ||
          text.includes('refund') ||
          text.includes('vrácení') || text.includes('vraceni') ||
          text.includes('návrat') || text.includes('navrat') ||
          text.includes('reklamace');

        if (!isRefundOrBonus && (
            text.includes('sent from revolut') ||
            text.includes('revolut') ||
            text.includes('konverze') ||
            text.includes('směnárna') || text.includes('smenarna') ||
            text.includes('paypal') ||
            text.includes('transfer') ||
            text.includes('převod') || text.includes('prevod') ||
            text.includes('příchozí úhrada') || text.includes('prichozi uhrada') ||
            text.includes('příchozí okamžitá úhrada') || text.includes('prichozi okamzita uhrada') ||
            tx.rawTxType === 'Příchozí úhrada' || tx.rawTxType === 'Příchozí okamžitá úhrada')) {
          return 'Transfers';
        }

        // 4. Other positive inflows (bonuses, cash deposits, expense reimbursements, card refunds)
        return 'Other';
      }

      // Housing (Rent, Utilities, Internet)
      if (text.includes('rent') ||
          text.includes('nájem') || text.includes('najem') ||
          text.includes('utilities') || text.includes('energie') ||
          text.includes('electricity') || text.includes('elektřina') || text.includes('elektrina') ||
          text.includes('broadband') || text.includes('internet')) {
        return 'Housing';
      }

      // Investments (brokerages, ETFs, pension funds)
      const isCardTx = tx && tx.accountType === 'credit';
      if (!isCardTx && (
          text.includes('penzijní společnost') ||
          INV_KEYWORDS.some(k => text.includes(k)))) {
        return 'Investments';
      }

      // Subscriptions
      if (SUB_KEYWORDS.some(k => text.includes(k))) {
        return 'Subscriptions';
      }

      // Food Delivery
      if (DELIVERY_KEYWORDS.some(k => text.includes(k))) {
        return 'Food Delivery';
      }

      // Groceries
      if (GROC_KEYWORDS.some(k => text.includes(k))) {
        return 'Groceries';
      }

      // Dining & Cafes
      if (DINING_KEYWORDS.some(k => text.includes(k))) {
        return 'Dining & Cafes';
      }

      // Transport & Mobility
      if (TRANS_KEYWORDS.some(k => text.includes(k))) {
        return 'Transport & Mobility';
      }

      // Shopping & Discretionary
      if (SHOP_KEYWORDS.some(k => text.includes(k))) {
        return 'Shopping';
      }

      // Taxes & Bank Fees
      if (text.includes('daň') || text.includes('dan') ||
          text.includes('poplatek') || text.includes('srážková daň')) {
        return 'Taxes & Bank Fees';
      }

      // Health & Wellness
      if (HEALTH_KEYWORDS.some(k => text.includes(k))) {
        return 'Health & Wellness';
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

      const delim = this.detectDelimiter(rawLines[0]);
      const headers = this.parseLine(rawLines[0], delim).map(h => h.toLowerCase().trim());
      const headerJoined = headers.join(' | ');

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
