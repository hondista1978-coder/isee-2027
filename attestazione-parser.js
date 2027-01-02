/**
 * Parser locale offline per l'Attestazione ISEE INPS dell'anno precedente (es. 2026).
 * Permette di incollare il testo copiato dal PDF dell'attestazione INPS oppure
 * caricare un file .txt / .html / .csv esportato.
 * Pure JavaScript, zero dipendenze, zero rete.
 */
(function (root, factory) {
  if (typeof module !== "undefined" && module.exports) {
    module.exports = factory();
  } else {
    root.AttestazioneParser = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  function parseItalianAmount(raw) {
    if (raw === null || raw === undefined) return null;
    let s = String(raw)
      .replace(/[\u00A0\s€$£]/g, "")
      .replace(/EUR/gi, "")
      .trim();
    if (!s) return null;
    let neg = false;
    if (s.startsWith("-")) {
      neg = true;
      s = s.slice(1);
    }
    const lastComma = s.lastIndexOf(",");
    const lastDot = s.lastIndexOf(".");
    if (lastComma !== -1 && lastDot !== -1) {
      if (lastComma > lastDot) {
        s = s.replace(/\./g, "").replace(",", ".");
      } else {
        s = s.replace(/,/g, "");
      }
    } else if (lastComma !== -1) {
      s = s.replace(",", ".");
    }
    const val = parseFloat(s);
    if (!Number.isFinite(val)) return null;
    return neg ? -val : val;
  }

  function findFirstMatch(text, regexes, parser = parseItalianAmount) {
    for (const re of regexes) {
      const m = text.match(re);
      if (m && m[1] !== undefined) {
        const parsed = parser(m[1]);
        if (parsed !== null && parsed !== undefined) {
          return { value: parsed, raw: m[1].trim() };
        }
      }
    }
    return null;
  }

  /**
   * Estrae le voci principali dal testo di un'Attestazione ISEE INPS.
   * Restituisce un oggetto con i campi trovati e un elenco di note/avvisi.
   */
  function parseAttestazioneText(rawText) {
    const text = String(rawText || "")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/\r/g, "\n")
      .replace(/[ \t]+/g, " ");

    const numPat = "(-?\\d{1,3}(?:\\.\\d{3})*(?:,\\d{1,2})?|-?\\d+(?:,\\d{1,2})?)";

    const extracted = {};
    const notes = [];

    // Protocollo DSU (es. INPS-ISEE-2026-...)
    const protoMatch = text.match(/(INPS-ISEE-\d{4}-[A-Z0-9-]+)/i);
    if (protoMatch) {
      extracted.protocollo = protoMatch[1].toUpperCase();
    }

    // Anno attestazione
    const yearMatch = text.match(/ISEE\s*(?:ordinario|corrente|20\d{2})?.{0,30}?(202[0-6])/i) ||
      text.match(/INPS-ISEE-(202\d)-/i);
    if (yearMatch) {
      extracted.anno = parseInt(yearMatch[1], 10);
    }

    // Numero componenti nucleo
    const compMatch = findFirstMatch(
      text,
      [
        /numero\s+(?:dei\s+)?componenti(?:\s+del\s+nucleo(?:\s+familiare)?)?[^\d]{0,40}(\d{1,2})/i,
        /componenti\s+del\s+nucleo[^\d]{0,30}(\d{1,2})/i,
        /nucleo\s+familiare\s+(?:composto\s+da|di)\s*(\d{1,2})/i,
      ],
      (v) => {
        const n = parseInt(v, 10);
        return n >= 1 && n <= 20 ? n : null;
      }
    );
    if (compMatch) extracted.components = compMatch.value;

    // Scala di equivalenza
    const scaleMatch = findFirstMatch(
      text,
      [
        new RegExp(`(?:parametro\\s+(?:della\\s+)?scala\\s+di\\s+equivalenza|scala\\s+di\\s+equivalenza)[^\\d]{0,40}(\\d[.,]\\d{1,2})`, "i"),
        new RegExp(`valore\\s+della\\s+scala[^\\d]{0,30}(\\d[.,]\\d{1,2})`, "i"),
      ],
      parseItalianAmount
    );
    if (scaleMatch && scaleMatch.value >= 1 && scaleMatch.value <= 10) {
      extracted.scala = scaleMatch.value;
    }

    // Somma dei redditi dei componenti del nucleo
    const redditiMatch = findFirstMatch(text, [
      new RegExp(`somma\\s+dei\\s+redditi(?:\\s+dei\\s+componenti(?:\\s+del\\s+nucleo)?)?[^\\d]{0,50}${numPat}`, "i"),
      new RegExp(`reddito\\s+complessivo\\s+del\\s+nucleo[^\\d]{0,40}${numPat}`, "i"),
      new RegExp(`totale\\s+redditi[^\\d]{0,30}${numPat}`, "i"),
    ]);
    if (redditiMatch) extracted.redditiTotali = redditiMatch.value;

    // Detrazione affitto / canone di locazione
    const affittoMatch = findFirstMatch(text, [
      new RegExp(`(?:detrazione\\s+(?:per\\s+)?(?:l['’]?)?(?:affitto|locazione)|canone\\s+di\\s+locazione)[^\\d]{0,50}${numPat}`, "i"),
    ]);
    if (affittoMatch) extracted.affitto = affittoMatch.value;

    // ISR
    const isrMatch = findFirstMatch(text, [
      new RegExp(`indicatore\\s+della\\s+situazione\\s+reddituale\\s*(?:\\(ISR\\))?[^\\d]{0,40}${numPat}`, "i"),
      new RegExp(`\\bISR\\b[^\\d]{0,30}${numPat}`, "i"),
    ]);
    if (isrMatch) extracted.isr = isrMatch.value;

    // Patrimonio mobiliare
    const mobMatch = findFirstMatch(text, [
      new RegExp(`patrimonio\\s+mobiliare(?:\\s+(?:complessivo|del\\s+nucleo))?[^\\d]{0,40}${numPat}`, "i"),
    ]);
    if (mobMatch) extracted.patrimonioMobiliare = mobMatch.value;

    // Patrimonio immobiliare
    const immMatch = findFirstMatch(text, [
      new RegExp(`patrimonio\\s+immobiliare(?:\\s+(?:complessivo|del\\s+nucleo))?[^\\d]{0,40}${numPat}`, "i"),
    ]);
    if (immMatch) extracted.patrimonioImmobiliare = immMatch.value;

    // ISP
    const ispMatch = findFirstMatch(text, [
      new RegExp(`indicatore\\s+della\\s+situazione\\s+patrimoniale\\s*(?:\\(ISP\\))?[^\\d]{0,40}${numPat}`, "i"),
      new RegExp(`\\bISP\\b[^\\d]{0,30}${numPat}`, "i"),
    ]);
    if (ispMatch) extracted.isp = ispMatch.value;

    // ISE
    const iseMatch = findFirstMatch(text, [
      new RegExp(`indicatore\\s+della\\s+situazione\\s+economica\\s*(?!equivalente)(?:\\(ISE\\))?[^\\d]{0,40}${numPat}`, "i"),
      new RegExp(`\\bISE\\b(?!E)[^\\d]{0,30}${numPat}`, "i"),
    ]);
    if (iseMatch) extracted.ise = iseMatch.value;

    // ISEE finale
    const iseeMatch = findFirstMatch(text, [
      new RegExp(`indicatore\\s+della\\s+situazione\\s+economica\\s+equivalente\\s*(?:\\(ISEE\\))?[^\\d]{0,40}${numPat}`, "i"),
      new RegExp(`\\bISEE\\s+ordinario[^\\d]{0,35}${numPat}`, "i"),
      new RegExp(`valore\\s+ISEE[^\\d]{0,30}${numPat}`, "i"),
      new RegExp(`\\bISEE\\b[^\\d\\n]{0,25}${numPat}`, "i"),
    ]);
    if (iseeMatch) extracted.iseePrecedente = iseeMatch.value;

    const foundCount = Object.keys(extracted).length;
    if (foundCount === 0) {
      notes.push("Non è stato riconosciuto alcun campo standard dell'attestazione INPS. Controlla il testo incollato oppure inserisci i valori manualmente nella tabella di anteprima.");
    } else {
      notes.push("I dati dell'attestazione 2026 si riferiscono ai redditi/patrimoni 2024: verifica e aggiorna gli importi con i tuoi dati 2025 prima di considerare definitivo l'ISEE 2027.");
      if (extracted.redditiTotali === undefined && extracted.isr !== undefined) {
        notes.push("Non è stata trovata la somma dei redditi lordi: è stato rilevato solo l'ISR netto (verrà usato come base indicativa da verificare).");
      }
      if (extracted.patrimonioImmobiliare !== undefined && extracted.patrimonioImmobiliare > 0) {
        notes.push("Il patrimonio immobiliare dell'attestazione è già espresso al netto di franchigia/mutuo in alcuni riquadri: verifica il valore IMU lordo e il mutuo residuo nella scheda ISEE 2027.");
      }
    }

    return {
      foundCount,
      extracted,
      notes,
    };
  }

  return {
    parseItalianAmount,
    parseAttestazioneText,
  };
});
