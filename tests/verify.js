const assert = require("assert");
const IseeEngine = require("../isee-engine.js");
const StatementParser = require("../statement-parser.js");
const AttestazioneParser = require("../attestazione-parser.js");

function near(actual, expected, tol = 0.02, msg = "") {
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `${msg} | atteso: ${expected}, ottenuto: ${actual}`
  );
}

console.log("=== Test 1: Calcolo ISEE 2027 (famiglia con 2 figli, prima casa, BTP 40k) ===");
const res1 = IseeEngine.calculateISEE2027({
  components: 4,
  children: 2,
  disabledCount: 0,
  bothWorking: true,
  singleParent: false,
  isMetro: false,
  earners: [
    { type: "dipendente", amount: 28000 },
    { type: "dipendente", amount: 22000 },
  ],
  rentAnnual: 0,
  otherDeductions: 0,
  totalSaldo: 15000,
  totalGiacenza: 18000, // > saldo -> usa 18.000
  otherMobAssets: 0,
  btpAndPostal: 40000, // tutto escluso (< 50k)
  homeValue: 130000,
  homeMortgage: 30000, // netto mutuo = 100.000
  otherHomeValue: 0,
  otherHomeMortgage: 0,
});

// ISR = 50000 - 3000 - 3000 = 44000
near(res1.income.isr, 44000, 0.01, "ISR");
// Mobiliare: max(15000,18000)=18000, BTP escluso 40000, franchigia 4 comp = 10000 -> netto 8000
near(res1.mobiliare.btpExcluded, 40000, 0.01, "BTP escluso");
near(res1.mobiliare.netMobiliare, 8000, 0.01, "Mobiliare netto");
// Casa Ordinario: franchigia 52500 -> eccedenza 47500 * 2/3 = 31666.67
near(res1.immobiliare.homeFranchiseOrd, 52500, 0.01, "Franchigia casa ord");
near(res1.immobiliare.homeCountedOrd, 31666.67, 0.01, "Casa contata ord");
// Casa Specifico (non metro, 2 figli): 91500 + 2500 = 94000 -> eccedenza 6000 * 2/3 = 4000
near(res1.immobiliare.homeFranchiseSpec, 94000, 0.01, "Franchigia casa spec");
near(res1.immobiliare.homeCountedSpec, 4000, 0.01, "Casa contata spec");
// Scala ord: 2.46 + 0 + 0.20 = 2.66 | Scala spec: 2.46 + 0.10 + 0.20 = 2.76
near(res1.scale.scaleOrd, 2.66, 0.001, "Scala ord");
near(res1.scale.scaleSpec, 2.76, 0.001, "Scala spec");
assert.ok(res1.specifico.isee < res1.ordinario.isee, "ISEE Specifico deve essere inferiore a Ordinario");
console.log("  OK -> Ordinario:", res1.ordinario.isee, "€ | Specifico:", res1.specifico.isee, "€");

console.log("=== Test 2: BTP oltre 50.000€ + eccezione incremento FC2 ===");
const res2 = IseeEngine.calculateISEE2027({
  components: 1,
  children: 0,
  earners: [{ type: "pensione", amount: 18000 }],
  rentAnnual: 6000,
  totalSaldo: 10000,
  totalGiacenza: 30000,
  btpAndPostal: 65000, // 50k esclusi, 15k inclusi
  hasMobIncrement: true,
  mobIncrementAmount: 25000, // >= 30k - 10k -> usa saldo 10.000
});
// ISR = 18000 - 1000 - 6000 = 11000
near(res2.income.isr, 11000, 0.01, "ISR pensione+affitto");
// Mobiliare lordo = 10000 + 15000 = 25000; franchigia 1 comp = 6000 -> netto 19000
near(res2.mobiliare.netMobiliare, 19000, 0.01, "Mobiliare netto con BTP>50k e FC2");
console.log("  OK -> ISEE:", res2.ordinario.isee, "€");

console.log("=== Test 3: Parser CSV italiano (saldo presente, righe sporche) ===");
const sampleCsv = `Estratto conto Intesa
Conto: IT00X00000
Data contabile;Descrizione;Importo;Saldo
01/01/2025;Saldo iniziale;0,00;1.000,00
01/07/2025;Versamento;2.000,00;3.000,00
`;
const parsed = StatementParser.parseRawFile(sampleCsv, "estratto_2025.csv");
assert.strictEqual(parsed.format, "CSV");
assert.strictEqual(parsed.delimiter, ";");
assert.strictEqual(parsed.mapping.mode, "balance");
const gm = StatementParser.computeGiacenzaMedia(parsed, {
  year: 2025,
  mode: parsed.mapping.mode,
  dateCol: parsed.mapping.dateCol,
  balanceCol: parsed.mapping.balanceCol,
});
// 2025: 181 giorni (gen-giu: 31+28+31+30+31+30 = 181) a 1000€ + 184 giorni (lug-dic) a 3000€
const expectedGm = (181 * 1000 + 184 * 3000) / 365;
near(gm.giacenzaMedia, expectedGm, 0.02, "Giacenza media 2025");
near(gm.endBalance, 3000, 0.01, "Saldo 31/12");
console.log("  OK -> Giacenza Media:", gm.giacenzaMedia, "€ (attesa:", expectedGm.toFixed(2), "€)");

console.log("=== Test 4: Parser CSV modalità Dare/Avere + anno bisestile 2024 ===");
const sampleDA = `Data;Dare;Avere
01/01/2024;;500,00
02/01/2024;100,00;
`;
const parsedDA = StatementParser.parseRawFile(sampleDA, "da_2024.csv");
assert.strictEqual(parsedDA.mapping.mode, "dare_avere");
const gm24 = StatementParser.computeGiacenzaMedia(parsedDA, {
  year: 2024,
  mode: "dare_avere",
  dateCol: 0,
  dareCol: 1,
  avereCol: 2,
  initialBalance: 1000,
});
// Giorno 1: 1500, Giorni 2..366 (365 giorni): 1400 -> (1500 + 365*1400) / 366
const expected24 = (1500 + 365 * 1400) / 366;
assert.strictEqual(gm24.totalDays, 366);
near(gm24.giacenzaMedia, expected24, 0.02, "Giacenza media 2024 bisestile");
console.log("  OK -> Giacenza Media 2024:", gm24.giacenzaMedia, "€");

console.log("=== Test 5: Parser Attestazione ISEE 2026 ===");
const sampleAtt = `
INPS - ATTESTAZIONE ISEE
Protocollo DSU: INPS-ISEE-2026-12345678X
Numero dei componenti del nucleo familiare: 3
Somma dei redditi dei componenti del nucleo: 36.500,00 €
Detrazione per l'affitto: 4.200,00 €
Indicatore della Situazione Reddituale (ISR): 29.300,00 €
Patrimonio mobiliare complessivo del nucleo: 18.400,00 €
Patrimonio immobiliare complessivo del nucleo: 85.000,00 €
Parametro della scala di equivalenza: 2,04
Indicatore della Situazione Economica Equivalente (ISEE): 17.212,42 €
`;
const attRes = AttestazioneParser.parseAttestazioneText(sampleAtt);
assert.strictEqual(attRes.extracted.components, 3);
assert.strictEqual(attRes.extracted.anno, 2026);
near(attRes.extracted.redditiTotali, 36500, 0.01, "Redditi totali");
near(attRes.extracted.affitto, 4200, 0.01, "Affitto");
near(attRes.extracted.patrimonioMobiliare, 18400, 0.01, "Patrimonio mobiliare");
near(attRes.extracted.patrimonioImmobiliare, 85000, 0.01, "Patrimonio immobiliare");
near(attRes.extracted.scala, 2.04, 0.01, "Scala");
near(attRes.extracted.iseePrecedente, 17212.42, 0.01, "ISEE 2026");
console.log("  OK -> Estratti", attRes.foundCount, "campi correttamente");

console.log("\nTUTTI I TEST SONO STATI SUPERATI!");
