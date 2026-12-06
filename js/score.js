// @ts-check
// 採点。修了試験の合格基準は「60 問中 36 問以上」（6 割。IPA の解答 PDF に書いてある）。
// 公開問題（20 問）など問数がちがう回も、同じ 6 割で数える。点は正解の割合（100 点満点・小数第 1 位まで）。

export const PASS_RATE = 0.6;

/** 合格に要る正解の数 @param {number} total */
export function passCount(total) { return Math.ceil(total * PASS_RATE - 1e-9); }

/**
 * @param {import('./bank.js').Exam} exam
 * @param {Record<string, string|null|undefined>} answers  問題 id → 選んだ記号
 */
export function scoreExam(exam, answers) {
  /** @type {Record<string, { n: number, ok: number }>} */
  const byCat = {};
  let correct = 0;
  let total = 0;
  for (const q of exam.questions) {
    total++;
    const ok = answers[q.id] === q.answer;
    if (ok) correct++;
    const c = (byCat[q.cat] ??= { n: 0, ok: 0 });
    c.n++;
    if (ok) c.ok++;
  }
  const score = total ? Math.round((correct / total) * 1000) / 10 : 0;
  return { score, correct, total, need: passCount(total), pass: correct >= passCount(total), byCat };
}

/** 本番形式の記録が合格か（記録には正解の数と問数がある） @param {{ correct: number, total: number }} s */
export function isPass(s) { return s.correct >= passCount(s.total); }

/** 「72.5」のように @param {number} n */
export function fmtScore(n) {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}
