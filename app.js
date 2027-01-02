/* Logica UI locale — ISEE 2027 & Giacenza Media */
(function () {
  "use strict";

  const MONTH_LABELS = ["Gen", "Feb", "Mar", "Apr", "Mag", "Giu", "Lug", "Ago", "Set", "Ott", "Nov", "Dic"];

  const fmtEUR = (val) =>
    new Intl.NumberFormat("it-IT", { style: "currency", currency: "EUR" }).format(Number(val) || 0);

  const fmtNum = (val, dec = 2) =>
    new Intl.NumberFormat("it-IT", { minimumFractionDigits: dec, maximumFractionDigits: dec }).format(Number(val) || 0);

  const state = {
    parsedFile: null,
    lastGmResult: null,
    prevIsee: null,
    prevIseeYear: 2026,
    accounts: [],
    earners: [
      { id: 1, label: "Dichiarante", type: "dipendente", amount: 24000 },
      { id: 2, label: "Coniuge / Altro", type: "dipendente", amount: 0 },
    ],
    nextId: 3,
  };

  // ---------- Utility DOM ----------
  const $ = (id) => document.getElementById(id);

  function switchTab(name) {
    document.querySelectorAll(".tab").forEach((b) => {
      const active = b.dataset.tab === name;
      b.classList.toggle("active", active);
      b.setAttribute("aria-selected", active ? "true" : "false");
    });
    document.querySelectorAll(".tab-panel").forEach((p) => {
      p.classList.toggle("active", p.id === `tab-${name}`);
    });
    if (name === "isee" || name === "dettaglio") {
      recalculateISEE();
    }
  }

  // ---------- Gestione File Estratto Conto ----------
  function readFileWithFallback(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const buffer = reader.result;
        try {
          const utf8 = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
          resolve({ text: utf8, encoding: "UTF-8" });
        } catch {
          const win1252 = new TextDecoder("windows-1252").decode(buffer);
          resolve({ text: win1252, encoding: "Windows-1252" });
        }
      };
      reader.onerror = () => reject(new Error("Impossibile leggere il file selezionato."));
      reader.readAsArrayBuffer(file);
    });
  }

  async function handleBankFile(file) {
    if (!file) return;
    try {
      const { text, encoding } = await readFileWithFallback(file);
      const parsed = window.StatementParser.parseRawFile(text, file.name);
      state.parsedFile = { ...parsed, fileName: file.name, encoding };

      if (!$("acc-name").value.trim()) {
        $("acc-name").value = file.name.replace(/\.[^.]+$/, "");
      }

      $("parser-empty").classList.add("hidden");
      $("parser-controls").classList.remove("hidden");
      $("preview-card").classList.remove("hidden");
      $("gm-result-card").classList.add("hidden");

      const delimLabel =
        parsed.format === "OFX" ? "OFX/QFX" : parsed.delimiter === "\t" ? "TAB" : `"${parsed.delimiter}"`;
      $("parser-meta").textContent =
        `File: ${file.name} • Formato: ${parsed.format} (sep: ${delimLabel}) • Codifica: ${encoding} • Righe dati trovate: ${parsed.dataRows.length}`;

      populateColumnSelects(parsed.headers, parsed.mapping);
      if (parsed.suggestedFinalBalance !== null) {
        $("input-final-balance").value = parsed.suggestedFinalBalance;
      }
      updateModeVisibility();
      renderPreview(parsed.headers, parsed.dataRows);
    } catch (err) {
      alert("Errore nella lettura del file: " + (err.message || err));
    }
  }

  function populateColumnSelects(headers, mapping) {
    const ids = ["map-date", "map-balance", "map-amount", "map-dare", "map-avere"];
    for (const id of ids) {
      const sel = $(id);
      sel.innerHTML = "";
      headers.forEach((h, idx) => {
        const opt = document.createElement("option");
        opt.value = String(idx);
        opt.textContent = `[${idx + 1}] ${h}`;
        sel.appendChild(opt);
      });
    }
    $("map-mode").value = mapping.mode || "balance";
    if (mapping.dateCol >= 0) $("map-date").value = String(mapping.dateCol);
    if (mapping.balanceCol >= 0) $("map-balance").value = String(mapping.balanceCol);
    if (mapping.amountCol >= 0) $("map-amount").value = String(mapping.amountCol);
    if (mapping.dareCol >= 0) $("map-dare").value = String(mapping.dareCol);
    if (mapping.avereCol >= 0) $("map-avere").value = String(mapping.avereCol);
  }

  function updateModeVisibility() {
    const mode = $("map-mode").value;
    $("wrap-map-balance").classList.toggle("hidden", mode !== "balance");
    $("wrap-map-amount").classList.toggle("hidden", mode !== "amount");
    $("wrap-map-dare").classList.toggle("hidden", mode !== "dare_avere");
    $("wrap-map-avere").classList.toggle("hidden", mode !== "dare_avere");
    $("wrap-initial-balance").classList.toggle("hidden", mode === "balance");
    $("wrap-final-balance").classList.toggle("hidden", mode === "balance");
  }

  function renderPreview(headers, rows) {
    const table = $("preview-table");
    const sample = rows.slice(0, 8);
    let html = "<thead><tr>";
    headers.forEach((h, i) => {
      html += `<th>[${i + 1}] ${escapeHtml(h)}</th>`;
    });
    html += "</tr></thead><tbody>";
    sample.forEach((row) => {
      html += "<tr>";
      headers.forEach((_, i) => {
        html += `<td>${escapeHtml(row[i] ?? "")}</td>`;
      });
      html += "</tr>";
    });
    html += "</tbody>";
    table.innerHTML = html;
    $("preview-info").textContent = `Visualizzate ${sample.length} di ${rows.length} righe`;
  }

  function computeGM() {
    if (!state.parsedFile) return;
    try {
      const res = window.StatementParser.computeGiacenzaMedia(state.parsedFile, {
        year: Number($("acc-year").value),
        mode: $("map-mode").value,
        dateCol: Number($("map-date").value),
        balanceCol: Number($("map-balance").value),
        amountCol: Number($("map-amount").value),
        dareCol: Number($("map-dare").value),
        avereCol: Number($("map-avere").value),
        initialBalance: $("input-initial-balance").value,
        finalBalance: $("input-final-balance").value,
      });

      state.lastGmResult = {
        ...res,
        name: $("acc-name").value.trim() || state.parsedFile.fileName,
        accType: $("acc-type").value,
      };

      $("gm-result-card").classList.remove("hidden");
      $("gm-res-title").textContent = `${state.lastGmResult.name} (${res.year})`;
      $("gm-val-media").textContent = fmtEUR(res.giacenzaMedia);
      $("gm-val-days").textContent = `${res.totalDays} giorni (${res.firstDate || "—"} → ${res.lastDate || "—"})`;
      $("gm-val-end").textContent = fmtEUR(res.endBalance);
      const maxVal = Math.max(res.giacenzaMedia, res.endBalance);
      $("gm-val-max").textContent = fmtEUR(maxVal);
      $("gm-val-which").textContent =
        res.giacenzaMedia > res.endBalance ? "Prevale Giacenza Media" : "Prevale Saldo 31/12";
      $("gm-val-minmax").textContent = `${fmtEUR(res.minBalance)} / ${fmtEUR(res.maxBalance)}`;
      $("gm-val-txcount").textContent = `${res.validTransactions} movimenti validi nel ${res.year}`;

      const warnBox = $("gm-warnings");
      if (res.warnings.length > 0) {
        warnBox.classList.remove("hidden");
        warnBox.innerHTML =
          `<strong>Controlli di qualità dei dati:</strong><ul>` +
          res.warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join("") +
          `</ul>`;
      } else {
        warnBox.classList.add("hidden");
        warnBox.innerHTML = "";
      }

      renderMonthlyChart(res.monthlyAvg);
      $("gm-result-card").scrollIntoView({ behavior: "smooth", block: "nearest" });
    } catch (err) {
      alert("Errore nel calcolo della giacenza media: " + (err.message || err));
    }
  }

  function renderMonthlyChart(monthlyAvg) {
    const maxAbs = Math.max(1, ...monthlyAvg.map((v) => Math.abs(v)));
    let html = '<div class="chart-bars">';
    monthlyAvg.forEach((val, idx) => {
      const pct = Math.max(2, Math.round((Math.abs(val) / maxAbs) * 100));
      const negClass = val < 0 ? " negative" : "";
      html += `
        <div class="bar-col" title="${MONTH_LABELS[idx]}: ${fmtEUR(val)}">
          <div class="bar-fill${negClass}" style="height:${pct}%"></div>
          <span class="bar-label">${MONTH_LABELS[idx]}</span>
        </div>`;
    });
    html += "</div>";
    $("gm-chart").innerHTML = html;
  }

  function addCurrentResultToAccounts() {
    if (!state.lastGmResult) return;
    state.accounts.push({
      id: state.nextId++,
      name: state.lastGmResult.name,
      type: state.lastGmResult.accType,
      saldo: state.lastGmResult.endBalance,
      giacenza: state.lastGmResult.giacenzaMedia,
    });
    renderAccountsTable();
    recalculateISEE();
    alert(`"${state.lastGmResult.name}" aggiunto ai conti per il calcolo ISEE 2027.`);
  }

  function addManualAccount() {
    const name = prompt("Nome del conto o rapporto mobiliare:", `Conto ${state.accounts.length + 1}`);
    if (!name) return;
    const saldoStr = prompt("Saldo al 31/12/2025 (€):", "0");
    if (saldoStr === null) return;
    const gmStr = prompt("Giacenza media 2025 (€):", saldoStr);
    if (gmStr === null) return;

    const saldo = window.StatementParser.parseNumber(saldoStr);
    const giacenza = window.StatementParser.parseNumber(gmStr);
    state.accounts.push({
      id: state.nextId++,
      name: name.trim(),
      type: "cc",
      saldo: Number.isFinite(saldo) ? saldo : 0,
      giacenza: Number.isFinite(giacenza) ? giacenza : 0,
    });
    renderAccountsTable();
    recalculateISEE();
  }

  function getAccountsTotals() {
    let ccSaldo = 0;
    let ccGm = 0;
    let postaEsente = 0;
    for (const a of state.accounts) {
      if (a.type === "posta_esente") {
        postaEsente += Math.max(Number(a.saldo) || 0, Number(a.giacenza) || 0);
      } else {
        ccSaldo += Number(a.saldo) || 0;
        ccGm += Number(a.giacenza) || 0;
      }
    }
    return { ccSaldo, ccGm, postaEsente };
  }

  function renderAccountsTable() {
    const tbody = $("accounts-tbody");
    const tfoot = $("accounts-tfoot");

    if (state.accounts.length === 0) {
      tbody.innerHTML =
        '<tr><td colspan="5" class="muted center">Nessun conto aggiunto. Carica un estratto conto qui sopra oppure inseriscine uno manualmente.</td></tr>';
      tfoot.classList.add("hidden");
    } else {
      tbody.innerHTML = state.accounts
        .map(
          (a) => `
          <tr>
            <td>${escapeHtml(a.name)}</td>
            <td>${a.type === "posta_esente" ? "Posta esente (max 50k)" : "C/C o Deposito"}</td>
            <td class="num">${fmtEUR(a.saldo)}</td>
            <td class="num">${fmtEUR(a.giacenza)}</td>
            <td class="num"><button type="button" class="btn btn-danger btn-sm" data-del-acc="${a.id}">Rimuovi</button></td>
          </tr>`
        )
        .join("");

      const tot = getAccountsTotals();
      $("tot-acc-saldo").textContent = fmtEUR(tot.ccSaldo);
      $("tot-acc-gm").textContent = fmtEUR(tot.ccGm);
      tfoot.classList.remove("hidden");

      tbody.querySelectorAll("[data-del-acc]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const id = Number(btn.dataset.delAcc);
          state.accounts = state.accounts.filter((x) => x.id !== id);
          renderAccountsTable();
          recalculateISEE();
        });
      });
    }

    const tot = getAccountsTotals();
    $("hint-acc-saldo").textContent = `Da Tab 1: ${fmtEUR(tot.ccSaldo)}`;
    $("hint-acc-gm").textContent = `Da Tab 1: ${fmtEUR(tot.ccGm)}`;
  }

  // ---------- Gestione Redditi ----------
  function renderEarners() {
    const box = $("income-list");
    box.innerHTML = state.earners
      .map(
        (e) => `
        <div class="earner-row" data-earner-id="${e.id}">
          <div class="field">
            <label>Componente</label>
            <input type="text" class="earner-label" value="${escapeHtml(e.label)}" />
          </div>
          <div class="field">
            <label>Categoria reddito</label>
            <select class="earner-type">
              <option value="dipendente" ${e.type === "dipendente" ? "selected" : ""}>Lavoro dipendente / assimilati (franchigia 20% max 3.000€)</option>
              <option value="pensione" ${e.type === "pensione" ? "selected" : ""}>Pensione (franchigia 20% max 1.000€)</option>
              <option value="autonomo" ${e.type === "autonomo" ? "selected" : ""}>Autonomo / Impresa / Altro</option>
            </select>
          </div>
          <div class="field">
            <label>Importo 2025 (€)</label>
            <input type="number" class="earner-amount" min="0" step="100" value="${Number(e.amount) || 0}" />
          </div>
          <button type="button" class="btn btn-danger btn-sm btn-del-earner" title="Rimuovi">✕</button>
        </div>`
      )
      .join("");

    box.querySelectorAll(".earner-row").forEach((row) => {
      const id = Number(row.dataset.earnerId);
      const earner = state.earners.find((x) => x.id === id);
      row.querySelector(".earner-label").addEventListener("input", (ev) => {
        earner.label = ev.target.value;
      });
      row.querySelector(".earner-type").addEventListener("change", (ev) => {
        earner.type = ev.target.value;
        recalculateISEE();
      });
      row.querySelector(".earner-amount").addEventListener("input", (ev) => {
        earner.amount = Number(ev.target.value) || 0;
        recalculateISEE();
      });
      row.querySelector(".btn-del-earner").addEventListener("click", () => {
        if (state.earners.length <= 1) return;
        state.earners = state.earners.filter((x) => x.id !== id);
        renderEarners();
        recalculateISEE();
      });
    });
  }

  // ---------- Calcolo e Aggiornamento UI ISEE 2027 ----------
  function readIseeInput() {
    const accTot = getAccountsTotals();
    return {
      components: Number($("num-components").value) || 1,
      children: Number($("num-children").value) || 0,
      disabledCount: Number($("num-disabled").value) || 0,
      extraScale: Number($("extra-scale").value) || 0,
      bothWorking: $("chk-both-working").checked,
      singleParent: $("chk-single-parent").checked,
      isMetro: $("chk-metro").checked,
      earners: state.earners,
      rentAnnual: Number($("rent-annual").value) || 0,
      otherDeductions: Number($("other-deductions").value) || 0,
      totalSaldo: accTot.ccSaldo + (Number($("mob-saldo-extra").value) || 0),
      totalGiacenza: accTot.ccGm + (Number($("mob-gm-extra").value) || 0),
      otherMobAssets: Number($("mob-other-assets").value) || 0,
      btpAndPostal: accTot.postaEsente + (Number($("mob-btp").value) || 0),
      hasMobIncrement: $("chk-mob-increment").checked,
      mobIncrementAmount: Number($("mob-increment-amount").value) || 0,
      homeValue: Number($("imm-home-value").value) || 0,
      homeMortgage: Number($("imm-home-mortgage").value) || 0,
      otherHomeValue: Number($("imm-other-value").value) || 0,
      otherHomeMortgage: Number($("imm-other-mortgage").value) || 0,
    };
  }

  function recalculateISEE() {
    const res = window.IseeEngine.calculateISEE2027(readIseeInput());

    $("hero-isee-ord").textContent = fmtEUR(res.ordinario.isee);
    $("hero-isee-spec").textContent = fmtEUR(res.specifico.isee);

    // Confronto opzionale con attestazione anno precedente
    const dOrd = $("hero-delta-ord");
    const dSpec = $("hero-delta-spec");
    if (state.prevIsee !== null && Number.isFinite(state.prevIsee)) {
      const diffOrd = res.ordinario.isee - state.prevIsee;
      const diffSpec = res.specifico.isee - state.prevIsee;
      const sign = (v) => (v > 0 ? "+" : "");
      dOrd.textContent = `vs ${state.prevIseeYear} (${fmtEUR(state.prevIsee)}): ${sign(diffOrd)}${fmtEUR(diffOrd)}`;
      dSpec.textContent = `vs ${state.prevIseeYear} (${fmtEUR(state.prevIsee)}): ${sign(diffSpec)}${fmtEUR(diffSpec)}`;
      dOrd.classList.remove("hidden");
      dSpec.classList.remove("hidden");
    } else {
      dOrd.classList.add("hidden");
      dSpec.classList.add("hidden");
    }

    $("pill-scale-ord").textContent = fmtNum(res.scale.scaleOrd, 2);
    $("pill-scale-spec").textContent = fmtNum(res.scale.scaleSpec, 2);
    $("pill-home-ord").textContent = fmtEUR(res.immobiliare.homeFranchiseOrd);
    $("pill-home-spec").textContent = fmtEUR(res.immobiliare.homeFranchiseSpec);

    // Soglie indicative 2027
    const th = [];
    th.push(
      res.ordinario.isee <= 12000
        ? `Bonus Anziani Non Autosufficienti: ✅ rientri nella soglia ≤ 12.000 €`
        : `Bonus Anziani Non Autosufficienti: ❌ sopra soglia 12.000 €`
    );
    th.push(
      res.specifico.isee <= 17227
        ? `Assegno Unico (fascia indicativa): alta / massima`
        : res.specifico.isee >= 45939
          ? `Assegno Unico (fascia indicativa): importo minimo`
          : `Assegno Unico (fascia indicativa): fascia intermedia`
    );
    th.push(
      res.specifico.isee <= 25000
        ? `Bonus Asilo Nido: fascia potenziata (≤ 25.000 €)`
        : res.specifico.isee <= 40000
          ? `Bonus Asilo Nido: fascia intermedia (≤ 40.000 €)`
          : `Bonus Asilo Nido: quota base (> 40.000 €)`
    );
    $("hero-thresholds").innerHTML = th.map((x) => `<li>${x}</li>`).join("");

    renderBreakdown(res);
  }

  function renderBreakdown(r) {
    const rows = [
      ["Redditi lordi totali (2025)", fmtEUR(r.income.totalGrossIncome), fmtEUR(r.income.totalGrossIncome), "Somma componenti nucleo"],
      ["− Franchigia lavoro dipendente", fmtEUR(-r.income.totalEmployeeFranchise), fmtEUR(-r.income.totalEmployeeFranchise), "20% fino a 3.000 € per percettore"],
      ["− Franchigia pensione", fmtEUR(-r.income.totalPensionFranchise), fmtEUR(-r.income.totalPensionFranchise), "20% fino a 1.000 € per percettore"],
      ["− Detrazione affitto", fmtEUR(-r.income.rentDeduction), fmtEUR(-r.income.rentDeduction), `Max ${fmtEUR(r.income.rentMax)}`],
      ["− Altre spese/assegni deducibili", fmtEUR(-r.income.otherDeductions), fmtEUR(-r.income.otherDeductions), "Dichiarate manualmente"],
      ["= ISR (Situazione Reddituale)", fmtEUR(r.ordinario.isr), fmtEUR(r.specifico.isr), "Minimo 0,00 €", true],
      ["Conti: Saldo 31/12 vs Giacenza media", fmtEUR(r.mobiliare.baseBankValue), fmtEUR(r.mobiliare.baseBankValue), r.mobiliare.bankRuleUsed],
      ["Titoli di Stato / Posta esclusi", fmtEUR(-r.mobiliare.btpExcluded), fmtEUR(-r.mobiliare.btpExcluded), `Quota oltre 50k inclusa: ${fmtEUR(r.mobiliare.btpIncluded)}`],
      ["Patrimonio mobiliare lordo", fmtEUR(r.mobiliare.grossMobiliare), fmtEUR(r.mobiliare.grossMobiliare), `Include altri strumenti: ${fmtEUR(r.mobiliare.otherMobAssets)}`],
      ["− Franchigia patrimonio mobiliare", fmtEUR(-r.mobiliare.mobiliareFranchise), fmtEUR(-r.mobiliare.mobiliareFranchise), "6.000€ + 2.000€/comp (max 10k) + 1.000€/figlio>2"],
      ["= Patrimonio mobiliare netto", fmtEUR(r.mobiliare.netMobiliare), fmtEUR(r.mobiliare.netMobiliare), "Minimo 0,00 €"],
      ["Prima casa (netto mutuo)", fmtEUR(r.immobiliare.homeNetPreFranchise), fmtEUR(r.immobiliare.homeNetPreFranchise), "Valore IMU − mutuo residuo"],
      ["− Franchigia prima casa", fmtEUR(-r.immobiliare.homeFranchiseOrd), fmtEUR(-r.immobiliare.homeFranchiseSpec), r.input.isMetro ? "Specifico: Città metropolitana" : "Specifico: Comune standard"],
      ["Prima casa conteggiata (2/3 eccedenza)", fmtEUR(r.immobiliare.homeCountedOrd), fmtEUR(r.immobiliare.homeCountedSpec), "2/3 solo sulla parte sopra franchigia"],
      ["Altri immobili (netto mutuo)", fmtEUR(r.immobiliare.otherHomeNet), fmtEUR(r.immobiliare.otherHomeNet), "Valore IMU − mutuo residuo"],
      ["= ISP (Situazione Patrimoniale)", fmtEUR(r.ordinario.isp), fmtEUR(r.specifico.isp), "Mobiliare netto + Immobiliare netto", true],
      ["20% dell'ISP", fmtEUR(r.ordinario.isp20), fmtEUR(r.specifico.isp20), "Quota patrimoniale che entra nell'ISE"],
      ["= ISE (ISR + 20% ISP)", fmtEUR(r.ordinario.ise), fmtEUR(r.specifico.ise), "Indicatore della Situazione Economica", true],
      ["÷ Scala di equivalenza", fmtNum(r.ordinario.scale, 2), fmtNum(r.specifico.scale, 2), `Base ${fmtNum(r.scale.baseScale)} + figli (+${fmtNum(r.scale.childrenBonusOrd)} / +${fmtNum(r.scale.childrenBonusSpec)})`],
      ["= ISEE 2027 FINALE", fmtEUR(r.ordinario.isee), fmtEUR(r.specifico.isee), "ISE / Scala di equivalenza", true],
    ];

    $("breakdown-tbody").innerHTML = rows
      .map(
        (r) => `
        <tr class="${r[4] ? "row-total" : ""}">
          <td>${escapeHtml(r[0])}</td>
          <td class="num">${r[1]}</td>
          <td class="num">${r[2]}</td>
          <td class="muted small">${escapeHtml(r[3])}</td>
        </tr>`
      )
      .join("");
  }

  // ---------- Importazione Attestazione Anno Precedente ----------
  function parseAttestazioneUI() {
    const raw = $("att-text-input").value;
    if (!raw.trim()) {
      alert("Incolla prima il testo dell'attestazione ISEE dell'anno precedente.");
      return;
    }
    const res = window.AttestazioneParser.parseAttestazioneText(raw);
    const ex = res.extracted;

    $("att-empty").classList.add("hidden");
    $("att-review").classList.remove("hidden");

    const labelProto = ex.protocollo ? ` • Protocollo: ${ex.protocollo}` : "";
    const labelAnno = ex.anno ? ` • Anno: ${ex.anno}` : "";
    $("att-meta").textContent = `Campi riconosciuti: ${res.foundCount}${labelAnno}${labelProto}`;

    const notesBox = $("att-notes");
    if (res.notes.length > 0) {
      notesBox.classList.remove("hidden");
      notesBox.innerHTML = `<strong>Note di controllo:</strong><ul>` + res.notes.map((n) => `<li>${escapeHtml(n)}</li>`).join("") + `</ul>`;
    } else {
      notesBox.classList.add("hidden");
    }

    $("att-val-components").value = ex.components ?? "";
    $("att-val-redditi").value = ex.redditiTotali ?? (ex.isr ?? "");
    $("att-val-affitto").value = ex.affitto ?? "";
    $("att-val-mob").value = ex.patrimonioMobiliare ?? "";
    $("att-val-imm").value = ex.patrimonioImmobiliare ?? "";
    $("att-val-isee-prev").value = ex.iseePrecedente ?? "";
    if (ex.anno) state.prevIseeYear = ex.anno;
  }

  function applyAttestazioneToForm() {
    const comp = Number($("att-val-components").value);
    const redditi = Number($("att-val-redditi").value);
    const affitto = Number($("att-val-affitto").value);
    const mob = Number($("att-val-mob").value);
    const imm = Number($("att-val-imm").value);
    const iseePrev = Number($("att-val-isee-prev").value);

    if (Number.isFinite(comp) && comp >= 1) {
      $("num-components").value = String(Math.floor(comp));
    }
    if (Number.isFinite(redditi) && redditi > 0) {
      if (state.earners.length === 0) {
        state.earners.push({ id: state.nextId++, label: "Nucleo (da attestazione)", type: "dipendente", amount: redditi });
      } else {
        state.earners[0].amount = redditi;
        for (let i = 1; i < state.earners.length; i++) state.earners[i].amount = 0;
      }
      renderEarners();
    }
    if (Number.isFinite(affitto) && affitto >= 0) {
      $("rent-annual").value = String(affitto);
    }
    if (Number.isFinite(mob) && mob >= 0) {
      $("mob-saldo-extra").value = String(mob);
      $("mob-gm-extra").value = String(mob);
    }
    if (Number.isFinite(imm) && imm >= 0) {
      $("imm-home-value").value = String(imm);
    }
    if ($("att-val-isee-prev").value !== "" && Number.isFinite(iseePrev) && iseePrev >= 0) {
      state.prevIsee = iseePrev;
    }

    recalculateISEE();
    switchTab("isee");
  }

  function loadAttestazioneSample() {
    $("att-text-input").value =
`INPS - ATTESTAZIONE ISEE
Protocollo DSU: INPS-ISEE-2026-12345678X
Numero dei componenti del nucleo familiare: 3
Somma dei redditi dei componenti del nucleo: 36.500,00 €
Detrazione per l'affitto: 0,00 €
Indicatore della Situazione Reddituale (ISR): 33.500,00 €
Patrimonio mobiliare complessivo del nucleo: 18.400,00 €
Patrimonio immobiliare complessivo del nucleo: 85.000,00 €
Indicatore della Situazione Patrimoniale (ISP): 29.066,67 €
Indicatore della Situazione Economica (ISE): 39.313,33 €
Parametro della scala di equivalenza: 2,04
Indicatore della Situazione Economica Equivalente (ISEE): 19.271,24 €`;
    parseAttestazioneUI();
  }

  // ---------- Esportazione / Importazione JSON locale ----------
  function exportJSON() {
    const payload = {
      version: "isee-2027-locale-v1",
      savedAt: new Date().toISOString(),
      accounts: state.accounts,
      earners: state.earners,
      fields: {
        "num-components": $("num-components").value,
        "num-children": $("num-children").value,
        "num-disabled": $("num-disabled").value,
        "extra-scale": $("extra-scale").value,
        "chk-both-working": $("chk-both-working").checked,
        "chk-single-parent": $("chk-single-parent").checked,
        "chk-metro": $("chk-metro").checked,
        "rent-annual": $("rent-annual").value,
        "other-deductions": $("other-deductions").value,
        "mob-saldo-extra": $("mob-saldo-extra").value,
        "mob-gm-extra": $("mob-gm-extra").value,
        "mob-other-assets": $("mob-other-assets").value,
        "mob-btp": $("mob-btp").value,
        "chk-mob-increment": $("chk-mob-increment").checked,
        "mob-increment-amount": $("mob-increment-amount").value,
        "imm-home-value": $("imm-home-value").value,
        "imm-home-mortgage": $("imm-home-mortgage").value,
        "imm-other-value": $("imm-other-value").value,
        "imm-other-mortgage": $("imm-other-mortgage").value,
      },
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `isee_2027_backup_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function importJSON(file) {
    if (!file) return;
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      if (Array.isArray(data.accounts)) state.accounts = data.accounts;
      if (Array.isArray(data.earners)) state.earners = data.earners;
      if (data.fields) {
        for (const [id, val] of Object.entries(data.fields)) {
          const el = $(id);
          if (!el) continue;
          if (el.type === "checkbox") el.checked = Boolean(val);
          else el.value = val;
        }
      }
      $("wrap-mob-increment").classList.toggle("hidden", !$("chk-mob-increment").checked);
      renderAccountsTable();
      renderEarners();
      recalculateISEE();
      alert("Backup JSON caricato correttamente.");
    } catch (err) {
      alert("File JSON non valido: " + (err.message || err));
    }
  }

  function resetAll() {
    if (!confirm("Vuoi azzerare tutti i dati inseriti in memoria?")) return;
    state.parsedFile = null;
    state.lastGmResult = null;
    state.prevIsee = null;
    state.accounts = [];
    state.earners = [{ id: 1, label: "Dichiarante", type: "dipendente", amount: 0 }];
    state.nextId = 2;
    $("acc-name").value = "";
    $("parser-empty").classList.remove("hidden");
    $("parser-controls").classList.add("hidden");
    $("preview-card").classList.add("hidden");
    $("gm-result-card").classList.add("hidden");
    ["rent-annual", "other-deductions", "mob-saldo-extra", "mob-gm-extra", "mob-other-assets", "mob-btp", "mob-increment-amount", "imm-home-value", "imm-home-mortgage", "imm-other-value", "imm-other-mortgage", "num-disabled", "extra-scale"].forEach((id) => {
      $(id).value = "0";
    });
    $("num-components").value = "1";
    $("num-children").value = "0";
    ["chk-both-working", "chk-single-parent", "chk-metro", "chk-mob-increment"].forEach((id) => {
      $(id).checked = false;
    });
    $("wrap-mob-increment").classList.add("hidden");
    renderAccountsTable();
    renderEarners();
    recalculateISEE();
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // ---------- Event Listeners ----------
  function init() {
    document.querySelectorAll(".tab").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    const dz = $("drop-zone");
    const fi = $("bank-file-input");
    dz.addEventListener("click", () => fi.click());
    dz.addEventListener("dragover", (e) => {
      e.preventDefault();
      dz.classList.add("dragover");
    });
    dz.addEventListener("dragleave", () => dz.classList.remove("dragover"));
    dz.addEventListener("drop", (e) => {
      e.preventDefault();
      dz.classList.remove("dragover");
      if (e.dataTransfer.files[0]) handleBankFile(e.dataTransfer.files[0]);
    });
    fi.addEventListener("change", () => {
      if (fi.files[0]) handleBankFile(fi.files[0]);
    });

    $("map-mode").addEventListener("change", updateModeVisibility);
    $("btn-compute-gm").addEventListener("click", computeGM);
    $("btn-add-account").addEventListener("click", addCurrentResultToAccounts);
    $("btn-manual-account").addEventListener("click", addManualAccount);

    $("btn-add-earner").addEventListener("click", () => {
      state.earners.push({
        id: state.nextId++,
        label: `Componente ${state.earners.length + 1}`,
        type: "dipendente",
        amount: 0,
      });
      renderEarners();
      recalculateISEE();
    });

    $("chk-mob-increment").addEventListener("change", (e) => {
      $("wrap-mob-increment").classList.toggle("hidden", !e.target.checked);
      recalculateISEE();
    });

    document.querySelectorAll("#tab-isee input, #tab-isee select").forEach((el) => {
      if (el.id !== "chk-mob-increment") {
        el.addEventListener("input", recalculateISEE);
        el.addEventListener("change", recalculateISEE);
      }
    });

    $("btn-export-json").addEventListener("click", exportJSON);
    $("input-import-json").addEventListener("change", (e) => {
      if (e.target.files[0]) importJSON(e.target.files[0]);
      e.target.value = "";
    });
    $("btn-reset-all").addEventListener("click", resetAll);

    $("btn-theme-toggle").addEventListener("click", () => {
      document.body.classList.toggle("theme-dark");
    });

    $("btn-parse-att").addEventListener("click", parseAttestazioneUI);
    $("btn-apply-att").addEventListener("click", applyAttestazioneToForm);
    $("btn-att-sample").addEventListener("click", loadAttestazioneSample);
    $("att-file-input").addEventListener("change", async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      const { text } = await readFileWithFallback(f);
      $("att-text-input").value = text;
      parseAttestazioneUI();
      e.target.value = "";
    });

    renderAccountsTable();
    renderEarners();
    recalculateISEE();

    // Registra Service Worker offline solo su http/https (es. GitHub Pages / iPhone PWA)
    if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
      navigator.serviceWorker.register("./sw.js").catch(() => {
        // Ignora silenziosamente se il browser blocca la registrazione
      });
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
