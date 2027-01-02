/**
 * Parser locale per estratti conto bancari (CSV, TXT, TSV, OFX/QFX)
 * e calcolo esatto della Giacenza Media annua secondo la regola INPS:
 *   Giacenza Media = (Somma dei saldi giornalieri a fine giornata) / (365 o 366 giorni)
 *
 * Pure JavaScript, zero dipendenze esterne.
 */
(function (root, factory) {
  if (typeof module !== "undefined" && module.exports) {
    module.exports = factory();
  } else {
    root.StatementParser = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  function isLeapYear(year) {
    return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  }

  function daysInYear(year) {
    return isLeapYear(year) ? 366 : 365;
  }

  function round2(n) {
    return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  }

  /**
   * Parsa un importo numerico in formato italiano ("1.234,56", "-1.234,56 €", "1234,56")
   * o anglosassone ("1,234.56", "-1234.56").
   */
  function parseNumber(raw) {
    if (raw === null || raw === undefined) return NaN;
    let s = String(raw)
      .replace(/[\u00A0\s€$£]/g, "")
      .replace(/EUR/gi, "")
      .trim();
    if (!s || s === "-" || s === "—") return NaN;

    let negative = false;
    // Gestione parentesi contabili es. (123,45)
    if (s.startsWith("(") && s.endsWith(")")) {
      negative = true;
      s = s.slice(1, -1);
    }
    if (s.startsWith("-")) {
      negative = true;
      s = s.slice(1);
    } else if (s.startsWith("+")) {
      s = s.slice(1);
    }

    const lastComma = s.lastIndexOf(",");
    const lastDot = s.lastIndexOf(".");

    if (lastComma !== -1 && lastDot !== -1) {
      if (lastComma > lastDot) {
        // Formato italiano: 1.234,56
        s = s.replace(/\./g, "").replace(",", ".");
      } else {
        // Formato US: 1,234.56
        s = s.replace(/,/g, "");
      }
    } else if (lastComma !== -1) {
      // Solo virgola: se 1 o 2 cifre finali è decimale
      const decimals = s.length - lastComma - 1;
      if (decimals === 1 || decimals === 2 || decimals > 3) {
        s = s.replace(",", ".");
      } else {
        // es. 1,000 -> separatore migliaia
        s = s.replace(/,/g, "");
      }
    } else if (lastDot !== -1) {
      // Solo punto: se esattamente 3 cifre finali e più punti, è migliaia
      const dots = (s.match(/\./g) || []).length;
      if (dots > 1) {
        s = s.replace(/\./g, "");
      }
    }

    const val = parseFloat(s);
    if (!Number.isFinite(val)) return NaN;
    return negative ? -val : val;
  }

  /**
   * Parsa una data italiana o ISO e restituisce { year, month, day, key: 'YYYY-MM-DD' } oppure null.
   */
  function parseDate(raw) {
    if (!raw) return null;
    const s = String(raw).trim().split(/[T\s]/)[0];

    let y, m, d;
    // YYYY-MM-DD o YYYY/MM/DD
    let match = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
    if (match) {
      y = parseInt(match[1], 10);
      m = parseInt(match[2], 10);
      d = parseInt(match[3], 10);
    } else {
      // DD/MM/YYYY o DD-MM-YYYY o DD.MM.YY
      match = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
      if (match) {
        d = parseInt(match[1], 10);
        m = parseInt(match[2], 10);
        y = parseInt(match[3], 10);
        if (y < 100) y += 2000;
      } else {
        // OFX YYYYMMDD
        match = s.match(/^(\d{4})(\d{2})(\d{2})$/);
        if (match) {
          y = parseInt(match[1], 10);
          m = parseInt(match[2], 10);
          d = parseInt(match[3], 10);
        } else {
          return null;
        }
      }
    }

    if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1990 || y > 2100) return null;
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
      return null;
    }
    const key = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    return { year: y, month: m, day: d, key };
  }

  /**
   * Divide una riga CSV rispettando le virgolette.
   */
  function splitCsvLine(line, delimiter) {
    const result = [];
    let current = "";
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delimiter && !inQuotes) {
        result.push(current.trim());
        current = "";
      } else {
        current += ch;
      }
    }
    result.push(current.trim());
    return result;
  }

  /**
   * Rileva il separatore più probabile tra ; , \t
   */
  function detectDelimiter(lines) {
    const sample = lines.slice(0, 30);
    const candidates = [";", "\t", ","];
    let bestDelim = ";";
    let bestScore = -1;

    for (const delim of candidates) {
      const counts = sample
        .map((l) => splitCsvLine(l, delim).length)
        .filter((c) => c >= 2);
      if (counts.length === 0) continue;
      // Punteggio: frequenza della moda + ampiezza
      const freq = {};
      for (const c of counts) freq[c] = (freq[c] || 0) + 1;
      const topEntry = Object.entries(freq).sort((a, b) => b[1] - a[1])[0];
      const modeCols = Number(topEntry[0]);
      const modeCount = topEntry[1];
      const score = modeCount * 10 + Math.min(modeCols, 10);
      if (score > bestScore) {
        bestScore = score;
        bestDelim = delim;
      }
    }
    return bestDelim;
  }

  /**
   * Rimuove eventuali righe di intestazione/metadati sopra la tabella vera.
   */
  function detectHeaderRow(rows) {
    const kwRe = /data|valuta|contabil|saldo|importo|dare|avere|descriz|causal|entrata|uscita|amount|balance|date/i;
    let bestIdx = 0;
    let bestScore = -1;

    const limit = Math.min(rows.length, 40);
    for (let i = 0; i < limit; i++) {
      const row = rows[i];
      if (row.length < 2) continue;
      let score = 0;
      for (const cell of row) {
        if (kwRe.test(cell)) score += 3;
      }
      // Bonus se la riga successiva contiene una data
      if (i + 1 < rows.length && rows[i + 1].some((c) => parseDate(c) !== null)) {
        score += 4;
      }
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  /**
   * Parser OFX/QFX semplificato (standard SGML/XML bancario).
   */
  function parseOFX(text) {
    const txBlocks = text.match(/<STMTTRN>[\s\S]*?(?=<\/STMTTRN>|<STMTTRN>|<\/BANKTRANLIST>)/gi) || [];
    const rows = [];
    for (const blk of txBlocks) {
      const dtMatch = blk.match(/<DTPOSTED>\s*([^\r\n<]+)/i);
      const amtMatch = blk.match(/<TRNAMT>\s*([^\r\n<]+)/i);
      const memoMatch = blk.match(/<(?:NAME|MEMO)>\s*([^\r\n<]+)/i);
      if (dtMatch && amtMatch) {
        rows.push([
          dtMatch[1].trim(),
          amtMatch[1].trim(),
          memoMatch ? memoMatch[1].trim() : "",
        ]);
      }
    }
    const balMatch = text.match(/<LEDGERBAL>[\s\S]*?<BALAMT>\s*([^\r\n<]+)/i);
    const ledgerBal = balMatch ? parseNumber(balMatch[1]) : null;
    return {
      format: "OFX",
      delimiter: "OFX",
      headers: ["Data", "Importo", "Descrizione"],
      dataRows: rows,
      suggestedFinalBalance: Number.isFinite(ledgerBal) ? ledgerBal : null,
    };
  }

  /**
   * Analizza il testo grezzo di un file bancario e propone intestazioni + righe + suggerimenti colonne.
   */
  function parseRawFile(text, fileName) {
    const clean = String(text || "").replace(/^\uFEFF/, "");
    const lowerName = String(fileName || "").toLowerCase();

    if (lowerName.endsWith(".ofx") || lowerName.endsWith(".qfx") || /<STMTTRN>/i.test(clean)) {
      const ofx = parseOFX(clean);
      return {
        ...ofx,
        mapping: {
          mode: "amount",
          dateCol: 0,
          balanceCol: -1,
          amountCol: 1,
          dareCol: -1,
          avereCol: -1,
        },
      };
    }

    const lines = clean
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);

    if (lines.length < 2) {
      throw new Error("Il file sembra vuoto o contiene meno di 2 righe valide.");
    }

    const delimiter = detectDelimiter(lines);
    const rawRows = lines.map((l) => splitCsvLine(l, delimiter));
    const headerIdx = detectHeaderRow(rawRows);
    const headers = rawRows[headerIdx].map((h, i) => h || `Colonna ${i + 1}`);
    const dataRows = rawRows.slice(headerIdx + 1).filter((r) => r.some((c) => c !== ""));

    const mapping = autoDetectColumns(headers);
    return {
      format: delimiter === "\t" ? "TSV" : "CSV",
      delimiter,
      headerIdx,
      headers,
      dataRows,
      suggestedFinalBalance: null,
      mapping,
    };
  }

  /**
   * Rilevamento euristico colonne italiane (Intesa, UniCredit, Fineco, Poste, Revolut, BBVA, ING, N26, ecc.)
   */
  function autoDetectColumns(headers) {
    const norm = headers.map((h) => String(h).toLowerCase().trim());

    const findCol = (patterns, exclude = -1) => {
      for (const re of patterns) {
        const idx = norm.findIndex((h, i) => i !== exclude && re.test(h));
        if (idx !== -1) return idx;
      }
      return -1;
    };

    const dateCol = findCol([/data\s*contab/, /data\s*operaz/, /data\s*valut/, /^data$/, /date/]);
    const balanceCol = findCol([/saldo\s*contab/, /saldo\s*final/, /^saldo/, /balance/, /saldo/]);
    const dareCol = findCol([/^dare$/, /addebit/, /uscit/, /debit/]);
    const avereCol = findCol([/^avere$/, /accredit/, /entrat/, /credit/]);
    const amountCol = findCol([/^importo/, /amount/, /moviment/], balanceCol);

    let mode = "balance";
    if (balanceCol !== -1) {
      mode = "balance";
    } else if (dareCol !== -1 && avereCol !== -1) {
      mode = "dare_avere";
    } else if (amountCol !== -1) {
      mode = "amount";
    }

    return {
      mode,
      dateCol: dateCol !== -1 ? dateCol : 0,
      balanceCol,
      amountCol,
      dareCol,
      avereCol,
    };
  }

  /**
   * Formatta una chiave YYYY-MM-DD per un oggetto Date UTC.
   */
  function formatDateKey(dt) {
    return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
  }

  /**
   * Calcola la Giacenza Media annua secondo la regola ufficiale INPS.
   */
  function computeGiacenzaMedia(parsed, options) {
    const year = Math.floor(Number(options.year) || 2025);
    const totalDays = daysInYear(year);
    const mode = options.mode || "balance";
    const dateCol = Number(options.dateCol);
    const balanceCol = Number(options.balanceCol);
    const amountCol = Number(options.amountCol);
    const dareCol = Number(options.dareCol);
    const avereCol = Number(options.avereCol);
    const hasInitial = options.initialBalance !== null && options.initialBalance !== undefined && options.initialBalance !== "" && Number.isFinite(Number(options.initialBalance));
    const hasFinal = options.finalBalance !== null && options.finalBalance !== undefined && options.finalBalance !== "" && Number.isFinite(Number(options.finalBalance));

    const warnings = [];
    const entries = [];
    let skippedRows = 0;

    parsed.dataRows.forEach((row, idx) => {
      const dt = parseDate(row[dateCol]);
      if (!dt) {
        skippedRows++;
        return;
      }

      if (mode === "balance") {
        const bal = parseNumber(row[balanceCol]);
        if (!Number.isFinite(bal)) {
          skippedRows++;
          return;
        }
        entries.push({ date: dt, order: idx, balance: bal, amount: null });
      } else if (mode === "amount") {
        const amt = parseNumber(row[amountCol]);
        if (!Number.isFinite(amt)) {
          skippedRows++;
          return;
        }
        entries.push({ date: dt, order: idx, balance: null, amount: amt });
      } else if (mode === "dare_avere") {
        const dareRaw = parseNumber(row[dareCol]);
        const avereRaw = parseNumber(row[avereCol]);
        const dare = Number.isFinite(dareRaw) ? Math.abs(dareRaw) : 0;
        const avere = Number.isFinite(avereRaw) ? Math.abs(avereRaw) : 0;
        if (!Number.isFinite(dareRaw) && !Number.isFinite(avereRaw)) {
          skippedRows++;
          return;
        }
        entries.push({ date: dt, order: idx, balance: null, amount: round2(avere - dare) });
      }
    });

    if (entries.length === 0) {
      throw new Error("Nessuna riga valida trovata con le colonne selezionate. Controlla la mappatura delle colonne.");
    }

    // Rilevazione ordine cronologico (se la prima riga è più recente dell'ultima, invertiamo l'ordine intra-giorno)
    const firstKey = entries[0].date.key;
    const lastKey = entries[entries.length - 1].date.key;
    const isDescending = firstKey > lastKey;

    entries.sort((a, b) => {
      if (a.date.key !== b.date.key) return a.date.key < b.date.key ? -1 : 1;
      // Preserva ordine cronologico anche per movimenti nello stesso giorno
      return isDescending ? b.order - a.order : a.order - b.order;
    });

    // Filtra movimenti dell'anno (mantenendo eventualmente ultimo saldo pre-anno)
    const preYear = entries.filter((e) => e.date.year < year);
    const inYear = entries.filter((e) => e.date.year === year);

    if (inYear.length === 0) {
      warnings.push(`Attenzione: nessun movimento trovato nell'anno ${year}. Verifica l'anno selezionato o il contenuto del file.`);
    }

    // Determina il saldo di apertura al 01/01
    let runningBalance = 0;
    const dailyEndBalance = new Map();

    if (mode === "balance") {
      if (preYear.length > 0) {
        runningBalance = preYear[preYear.length - 1].balance;
      } else if (inYear.length > 0) {
        runningBalance = inYear[0].balance;
        if (inYear[0].date.key > `${year}-01-01`) {
          warnings.push(
            `Il primo movimento disponibile è del ${inYear[0].date.key} (manca la copertura dal 01/01/${year}): il saldo iniziale è stato stimato usando il primo saldo presente.`
          );
        }
      }

      for (const e of inYear) {
        dailyEndBalance.set(e.date.key, e.balance);
      }
    } else {
      // Modalità Importo o Dare/Avere
      const sumInYear = inYear.reduce((s, e) => s + e.amount, 0);
      if (hasInitial) {
        runningBalance = Number(options.initialBalance);
      } else if (hasFinal) {
        runningBalance = round2(Number(options.finalBalance) - sumInYear);
      } else {
        runningBalance = 0;
        warnings.push(
          "Non hai indicato né il saldo iniziale al 01/01 né quello finale al 31/12: il calcolo parte da 0,00 € e potrebbe non riflettere la giacenza reale!"
        );
      }

      let cur = runningBalance;
      for (const e of inYear) {
        cur = round2(cur + e.amount);
        dailyEndBalance.set(e.date.key, cur);
      }

      if (inYear.length > 0 && inYear[0].date.key > `${year}-01-15`) {
        warnings.push(`Primo movimento dell'anno trovato solo il ${inYear[0].date.key}. Verifica che l'estratto conto copra l'intero anno ${year}.`);
      }
    }

    if (inYear.length > 0 && inYear[inYear.length - 1].date.key < `${year}-12-15`) {
      warnings.push(
        `L'ultimo movimento registrato è del ${inYear[inYear.length - 1].date.key}. L'ultimo saldo viene trascinato fino al 31/12/${year}, verifica se l'estratto conto è incompleto.`
      );
    }

    if (skippedRows > 0) {
      warnings.push(`${skippedRows} righe sono state saltate perché non contenevano una data o un importo valido (es. subtotali o note di piè di pagina).`);
    }

    // Calcolo giorno per giorno per tutti i 365 (o 366) giorni dell'anno
    let sumDailyBalances = 0;
    let currentBal = runningBalance;
    let minBal = Infinity;
    let maxBal = -Infinity;
    const monthlySums = Array(12).fill(0);
    const monthlyDays = Array(12).fill(0);

    for (let i = 0; i < totalDays; i++) {
      const dt = new Date(Date.UTC(year, 0, 1 + i));
      const key = formatDateKey(dt);
      const m = dt.getUTCMonth();

      if (dailyEndBalance.has(key)) {
        currentBal = dailyEndBalance.get(key);
      }
      sumDailyBalances += currentBal;
      if (currentBal < minBal) minBal = currentBal;
      if (currentBal > maxBal) maxBal = currentBal;
      monthlySums[m] += currentBal;
      monthlyDays[m] += 1;
    }

    const giacenzaMedia = round2(sumDailyBalances / totalDays);
    const endBalance = round2(currentBal);
    const monthlyAvg = monthlySums.map((s, idx) => (monthlyDays[idx] > 0 ? round2(s / monthlyDays[idx]) : 0));

    return {
      year,
      totalDays,
      validTransactions: inYear.length,
      skippedRows,
      openingBalance: round2(runningBalance),
      endBalance,
      giacenzaMedia,
      minBalance: Number.isFinite(minBal) ? round2(minBal) : 0,
      maxBalance: Number.isFinite(maxBal) ? round2(maxBal) : 0,
      monthlyAvg,
      warnings,
      firstDate: inYear.length > 0 ? inYear[0].date.key : null,
      lastDate: inYear.length > 0 ? inYear[inYear.length - 1].date.key : null,
    };
  }

  return {
    daysInYear,
    parseNumber,
    parseDate,
    parseRawFile,
    autoDetectColumns,
    computeGiacenzaMedia,
  };
});
