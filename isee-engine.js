/**
 * Motore di calcolo ISEE 2027 (pure JS, zero dipendenze, usabile in browser e Node).
 * Fonti normative implementate:
 * - DPCM 5 dicembre 2013, n. 159 (formula generale, franchigie, scala base)
 * - Legge di Bilancio 2025 / 2026 / 2027 (L. 242/2026):
 *   - Esclusione Titoli di Stato e risparmio postale garantito fino a 50.000 € per nucleo
 *   - Doppio binario ISEE Ordinario / ISEE Specifico (AUU, ADI, SFL, Bonus Nido, Bonus Nuovi Nati)
 *   - Soglia Bonus Anziani Non Autosufficienti 2027: 12.000 €
 */
(function (root, factory) {
  if (typeof module !== "undefined" && module.exports) {
    module.exports = factory();
  } else {
    root.IseeEngine = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const BASE_SCALE = { 1: 1.0, 2: 1.57, 3: 2.04, 4: 2.46, 5: 2.85 };

  function round2(n) {
    return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  }

  function pos(n) {
    const v = Number(n);
    return Number.isFinite(v) && v > 0 ? v : 0;
  }

  /**
   * Calcola il parametro base della scala di equivalenza.
   */
  function getBaseScale(components) {
    const c = Math.max(1, Math.floor(Number(components) || 1));
    if (BASE_SCALE[c] !== undefined) return BASE_SCALE[c];
    return round2(2.85 + (c - 5) * 0.35);
  }

  /**
   * Maggiorazione figli per ISEE Ordinario (DPCM 159/2013):
   * 3 figli: +0,20 | 4 figli: +0,35 | 5+ figli: +0,50
   */
  function getChildrenBonusOrdinario(children) {
    const k = Math.max(0, Math.floor(Number(children) || 0));
    if (k >= 5) return 0.5;
    if (k === 4) return 0.35;
    if (k === 3) return 0.2;
    return 0;
  }

  /**
   * Maggiorazione figli per ISEE Specifico (AUU, ADI, SFL, Bonus Nido, Nuovi Nati):
   * 2 figli: +0,10 | 3 figli: +0,25 | 4 figli: +0,40 | 5+ figli: +0,55
   */
  function getChildrenBonusSpecifico(children) {
    const k = Math.max(0, Math.floor(Number(children) || 0));
    if (k >= 5) return 0.55;
    if (k === 4) return 0.4;
    if (k === 3) return 0.25;
    if (k === 2) return 0.1;
    return 0;
  }

  /**
   * Calcola la franchigia sul patrimonio mobiliare (DPCM 159/2013, art. 5):
   * 6.000 € per 1 componente, +2.000 € per ogni componente successivo fino a max 10.000 €,
   * più 1.000 € per ogni figlio convivente successivo al secondo.
   */
  function getMobiliareFranchise(components, children) {
    const c = Math.max(1, Math.floor(Number(components) || 1));
    const k = Math.max(0, Math.floor(Number(children) || 0));
    const base = Math.min(10000, 6000 + (c - 1) * 2000);
    const extraChildren = Math.max(0, k - 2) * 1000;
    return base + extraChildren;
  }

  /**
   * Calcola la franchigia sulla prima casa (abitazione principale):
   * - Ordinario: 52.500 € + 2.500 € per ogni figlio convivente successivo al secondo
   * - Specifico: 91.500 € (120.000 € in capoluogo Città metropolitana) + 2.500 € per ogni figlio successivo al primo
   */
  function getHomeFranchiseOrdinario(children) {
    const k = Math.max(0, Math.floor(Number(children) || 0));
    return 52500 + Math.max(0, k - 2) * 2500;
  }

  function getHomeFranchiseSpecifico(children, isMetro) {
    const k = Math.max(0, Math.floor(Number(children) || 0));
    const base = isMetro ? 120000 : 91500;
    return base + Math.max(0, k - 1) * 2500;
  }

  /**
   * Calcola l'ISEE 2027 (sia Ordinario sia Specifico) restituendo tutte le voci intermedie.
   */
  function calculateISEE2027(input) {
    const components = Math.max(1, Math.floor(Number(input.components) || 1));
    const children = Math.max(0, Math.floor(Number(input.children) || 0));
    const disabledCount = Math.max(0, Math.floor(Number(input.disabledCount) || 0));
    const bothWorking = Boolean(input.bothWorking);
    const singleParent = Boolean(input.singleParent);
    const extraScale = pos(input.extraScale);
    const isMetro = Boolean(input.isMetro);

    // ---- 1. REDDITI (ISR) ----
    const earners = Array.isArray(input.earners) ? input.earners : [];
    let totalGrossIncome = 0;
    let totalEmployeeFranchise = 0;
    let totalPensionFranchise = 0;

    for (const e of earners) {
      const amt = pos(e.amount);
      totalGrossIncome += amt;
      if (e.type === "dipendente") {
        // 20% fino a max 3.000 € per componente percettore
        totalEmployeeFranchise += Math.min(3000, amt * 0.2);
      } else if (e.type === "pensione") {
        // 20% fino a max 1.000 € per componente percettore
        totalPensionFranchise += Math.min(1000, amt * 0.2);
      }
    }

    const rentAnnual = pos(input.rentAnnual);
    const rentMax = 7000 + Math.max(0, children - 2) * 500;
    const rentDeduction = Math.min(rentAnnual, rentMax);

    const otherDeductions = pos(input.otherDeductions);
    const totalIncomeDeductions = totalEmployeeFranchise + totalPensionFranchise + rentDeduction + otherDeductions;
    const isr = Math.max(0, round2(totalGrossIncome - totalIncomeDeductions));

    // ---- 2. PATRIMONIO MOBILIARE ----
    const totalSaldo = pos(input.totalSaldo);
    const totalGiacenza = pos(input.totalGiacenza);
    const otherMobAssets = pos(input.otherMobAssets);
    const btpAndPostal = pos(input.btpAndPostal);

    // Esclusione Titoli di Stato e Buoni/Libretti postali fino a 50.000 € per nucleo
    const btpExcluded = Math.min(50000, btpAndPostal);
    const btpIncluded = Math.max(0, btpAndPostal - 50000);

    // Eccezione incremento patrimonio mobiliare (Quadro FC2)
    const hasMobIncrement = Boolean(input.hasMobIncrement);
    const mobIncrementAmount = pos(input.mobIncrementAmount);
    const diffGmSaldo = totalGiacenza - totalSaldo;

    let baseBankValue = Math.max(totalSaldo, totalGiacenza);
    let bankRuleUsed = totalGiacenza > totalSaldo ? "Giacenza media (> saldo)" : "Saldo al 31/12 (≥ giacenza)";

    if (hasMobIncrement && totalGiacenza > totalSaldo && mobIncrementAmount > 0 && mobIncrementAmount >= diffGmSaldo) {
      baseBankValue = totalSaldo;
      bankRuleUsed = "Saldo al 31/12 (eccezione incremento patrimonio FC2)";
    }

    const grossMobiliare = round2(baseBankValue + otherMobAssets + btpIncluded);
    const mobiliareFranchise = getMobiliareFranchise(components, children);
    const netMobiliare = Math.max(0, round2(grossMobiliare - mobiliareFranchise));

    // ---- 3. PATRIMONIO IMMOBILIARE ----
    const homeValue = pos(input.homeValue);
    const homeMortgage = pos(input.homeMortgage);
    const homeNetPreFranchise = Math.max(0, round2(homeValue - homeMortgage));

    const otherHomeValue = pos(input.otherHomeValue);
    const otherHomeMortgage = pos(input.otherHomeMortgage);
    const otherHomeNet = Math.max(0, round2(otherHomeValue - otherHomeMortgage));

    // Ordinario
    const homeFranchiseOrd = getHomeFranchiseOrdinario(children);
    const homeExcessOrd = Math.max(0, homeNetPreFranchise - homeFranchiseOrd);
    const homeCountedOrd = round2(homeExcessOrd * (2 / 3));
    const immobiliareOrd = round2(homeCountedOrd + otherHomeNet);

    // Specifico (AUU, ADI, SFL, Bonus Nido, Nuovi Nati)
    const homeFranchiseSpec = getHomeFranchiseSpecifico(children, isMetro);
    const homeExcessSpec = Math.max(0, homeNetPreFranchise - homeFranchiseSpec);
    const homeCountedSpec = round2(homeExcessSpec * (2 / 3));
    const immobiliareSpec = round2(homeCountedSpec + otherHomeNet);

    // ---- 4. ISP e ISE ----
    const ispOrd = round2(netMobiliare + immobiliareOrd);
    const ispSpec = round2(netMobiliare + immobiliareSpec);

    const isp20Ord = round2(ispOrd * 0.2);
    const isp20Spec = round2(ispSpec * 0.2);

    const iseOrd = round2(isr + isp20Ord);
    const iseSpec = round2(isr + isp20Spec);

    // ---- 5. SCALA DI EQUIVALENZA ----
    const baseScale = getBaseScale(components);
    const workBonus = (bothWorking || singleParent) ? 0.2 : 0;
    const disabilityBonus = round2(disabledCount * 0.5);

    const childrenBonusOrd = getChildrenBonusOrdinario(children);
    const childrenBonusSpec = getChildrenBonusSpecifico(children);

    const scaleOrd = round2(baseScale + childrenBonusOrd + workBonus + disabilityBonus + extraScale);
    const scaleSpec = round2(baseScale + childrenBonusSpec + workBonus + disabilityBonus + extraScale);

    const iseeOrd = scaleOrd > 0 ? round2(iseOrd / scaleOrd) : 0;
    const iseeSpec = scaleSpec > 0 ? round2(iseSpec / scaleSpec) : 0;

    return {
      input: { components, children, disabledCount, isMetro },
      income: {
        totalGrossIncome: round2(totalGrossIncome),
        totalEmployeeFranchise: round2(totalEmployeeFranchise),
        totalPensionFranchise: round2(totalPensionFranchise),
        rentMax,
        rentDeduction: round2(rentDeduction),
        otherDeductions: round2(otherDeductions),
        totalIncomeDeductions: round2(totalIncomeDeductions),
        isr,
      },
      mobiliare: {
        totalSaldo: round2(totalSaldo),
        totalGiacenza: round2(totalGiacenza),
        baseBankValue: round2(baseBankValue),
        bankRuleUsed,
        otherMobAssets: round2(otherMobAssets),
        btpAndPostal: round2(btpAndPostal),
        btpExcluded: round2(btpExcluded),
        btpIncluded: round2(btpIncluded),
        grossMobiliare,
        mobiliareFranchise,
        netMobiliare,
      },
      immobiliare: {
        homeNetPreFranchise,
        otherHomeNet,
        homeFranchiseOrd,
        homeCountedOrd,
        immobiliareOrd,
        homeFranchiseSpec,
        homeCountedSpec,
        immobiliareSpec,
      },
      scale: {
        baseScale,
        childrenBonusOrd,
        childrenBonusSpec,
        workBonus,
        disabilityBonus,
        extraScale,
        scaleOrd,
        scaleSpec,
      },
      ordinario: {
        isr,
        isp: ispOrd,
        isp20: isp20Ord,
        ise: iseOrd,
        scale: scaleOrd,
        isee: iseeOrd,
      },
      specifico: {
        isr,
        isp: ispSpec,
        isp20: isp20Spec,
        ise: iseSpec,
        scale: scaleSpec,
        isee: iseeSpec,
      },
    };
  }

  return {
    getBaseScale,
    getChildrenBonusOrdinario,
    getChildrenBonusSpecifico,
    getMobiliareFranchise,
    getHomeFranchiseOrdinario,
    getHomeFranchiseSpecifico,
    calculateISEE2027,
  };
});
