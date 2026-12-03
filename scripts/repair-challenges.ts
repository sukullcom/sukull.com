/**
 * Ders sorularını onarır. Varsayılan KURU ÇALIŞMA: yalnızca planı yazdırır.
 *
 *   npx tsx scripts/repair-challenges.ts            # plan
 *   npx tsx scripts/repair-challenges.ts --apply    # tek transaction'da uygula
 *
 * Yaptıkları:
 *   A) Şıksız sorular: `data/*.json` kaynağında `challengeOptions` anahtarıyla
 *      yazılmış şıkları bulup ekler (eski içe aktarıcı bu anahtarı okumuyordu).
 *   B) Süreli sorular: süreyi metin uzunluğuna göre önerilen değere yükseltir.
 *   C) FILL_BLANK: `is_blank` bayrağını doğru şıkla eşitler.
 *   D) Elle düzeltmeler: boşluk işareti formül içinde kalmış / iki boşluklu
 *      sorular, iki sütunda aynı kartı olan eşleştirmeler. Her düzeltme mevcut
 *      metin beklenenle aynıysa uygulanır; değilse atlanır ve raporlanır.
 *
 * Kullanıcı ilerlemesi (challenge_progress) korunur: soru silinmez, id'ler değişmez.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { config } from "dotenv";
import { Client } from "pg";
import {
  recommendedTimeLimit,
  validateChallengeContent,
} from "../lib/challenge-content-validator";
import { normalizeImportChallenge, type ImportUnit } from "../lib/course-import";

config({ path: ".env" });
config({ path: ".env.local", override: true });

const APPLY = process.argv.includes("--apply");

type DbOption = {
  id: number;
  text: string;
  correct: boolean;
  is_blank: boolean | null;
  correct_order: number | null;
  pair_id: number | null;
  image_src: string | null;
  drag_data: string | null;
};
type DbChallenge = {
  id: number;
  type: string;
  question: string;
  time_limit: number | null;
  course: string;
  unit: string;
  lesson: string;
  options: DbOption[] | null;
};

/** D) Elle düzeltmeler — `from` mevcut metinle birebir eşleşmeli. */
const QUESTION_FIXES: Array<{ id: number; from: string; to: string }> = [
  { id: 28861, from: "Suyun erime noktası ___ °C, kaynama noktası ___ °C dir. İlk boşluğu doldurun.", to: "Deniz seviyesinde saf suyun erime noktası ___ °C'dir." },
  { id: 29732, from: "Herhangi bir $a \\neq 0$ için $a^0=$ {1} kuralında boşluğa gelen değer {1}.", to: "Herhangi bir $a \\neq 0$ için $a^0$ ifadesinin değeri {1} olur." },
  { id: 29738, from: "$x^5 \\cdot x^{-2} = x^{{1}}$ ifadesinde üs olarak boşluğa gelen değer (sayı olarak).", to: "$x^5 \\cdot x^{-2} = x^n$ ise $n =$ {1}" },
  { id: 29750, from: "$\\sqrt{72} = {1}\\sqrt{2}$ ifadesinde kök dışına çıkan tam sayı boşluğa gelir.", to: "$\\sqrt{72} = k\\sqrt{2}$ ise $k =$ {1}" },
  { id: 30378, from: "$B(4, -1)$ noktasının $y$-eksenine göre yansıması $B'({1}, -1)$ noktasıdır.", to: "$B(4, -1)$ noktasının $y$-eksenine göre yansıması $B'(a, -1)$ ise $a =$ {1}" },
  { id: 31934, from: "$2^x<32$ eşitsizliğinin çözüm kümesi $x<{1}$ biçimindedir.", to: "$2^x<32$ eşitsizliğinin çözüm kümesi $x<a$ biçiminde ise $a =$ {1}" },
  { id: 31970, from: "$\\cos(A-B)=\\cos A\\cos B + {1}$", to: "$\\cos(A-B)=\\cos A\\cos B\\,+$ {1}" },
  { id: 31976, from: "$\\sin 2\\alpha=2\\sin\\alpha\\cdot{1}$", to: "$\\sin 2\\alpha=2\\sin\\alpha\\,\\cdot$ {1}" },
  { id: 31982, from: "$\\cos^2\\frac{\\alpha}{2}=\\frac{1+{1}}{2}$", to: "$\\cos^2\\frac{\\alpha}{2}=\\frac{1+x}{2}$ ise $x =$ {1}" },
  { id: 31988, from: "$\\tan x=1$ ise genel çözüm $x=\\frac{\\pi}{4}+k{1}$, $k\\in\\mathbb{Z}$", to: "$\\tan x=1$ denkleminin genel çözümü $x=\\frac{\\pi}{4}+k\\cdot a$ $(k\\in\\mathbb{Z})$ ise $a =$ {1}" },
  { id: 32000, from: "$A(3,7)$ noktası $(5,2)$ vektörüyle ötelenirse $A'=({1},9)$", to: "$A(3,7)$ noktası $(5,2)$ vektörüyle ötelenirse $A'(a,9)$ olur; $a =$ {1}" },
  { id: 32006, from: "$B(-3,7)$ noktasının $x$-eksenine göre yansıması $B'(-3,{1})$", to: "$B(-3,7)$ noktasının $x$-eksenine göre yansıması $B'(-3,b)$ ise $b =$ {1}" },
  { id: 32012, from: "$(0,5)$ noktasının orijin etrafında $90^\\circ$ döndürülmesiyle $({1},0)$ elde edilir.", to: "$(0,5)$ noktası orijin etrafında pozitif yönde $90^\\circ$ döndürülünce $(a,0)$ elde edilir; $a =$ {1}" },
  { id: 32018, from: "$T_1(3,1)$ ve $T_2(2,-4)$ bileşke ötelemesi $T({1},-3)$", to: "$T_1(3,1)$ ve $T_2(2,-4)$ ötelemelerinin bileşkesi $T(a,-3)$ ise $a =$ {1}" },
  { id: 32024, from: "$A(5,2)$ noktasının $y=x$ doğrusuna göre yansıması $A'({1},5)$", to: "$A(5,2)$ noktasının $y=x$ doğrusuna göre yansıması $A'(a,5)$ ise $a =$ {1}" },
  { id: 32060, from: "$\\int x^4\\,dx = {1} + C$", to: "$\\int x^4\\,dx =$ {1} $+\\,C$" },
  { id: 32066, from: "$\\int \\sin x\\,dx = {1} + C$", to: "$\\int \\sin x\\,dx =$ {1} $+\\,C$" },
  { id: 32072, from: "$\\int \\cos(3x)\\,dx = {1} + C$", to: "$\\int \\cos(3x)\\,dx =$ {1} $+\\,C$" },
  { id: 32108, from: "İki çember birbirini kesiyorsa $|r_1-r_2|<d<{1}$ koşulu sağlanır.", to: "İki çember birbirini kesiyorsa $|r_1-r_2|<d<$ {1} koşulu sağlanır." },
  { id: 32691, from: "'The new hospital ___ ___ built next year.' cümlesini tamamlayın (gelecek zaman edilgen).", to: "'The new hospital ___ built next year.' cümlesini tamamlayın (gelecek zaman edilgen)." },
  { id: 32733, from: "'If we had taken a map, we ___ ___ got lost.' cümlesini tamamlayın.", to: "'If we had taken a map, we ___ got lost.' cümlesini tamamlayın." },
  { id: 32833, from: "'The report ___ ___ written by the end of this week.' cümlesini tamamlayın (gelecek zaman edilgen).", to: "'The report ___ written by the end of this week.' cümlesini tamamlayın (gelecek zaman edilgen)." },
  { id: 32834, from: "'She told me that she ___ already ___ the email.' cümlesini tamamlayın (Reported Speech + Past Perfect).", to: "'She told me that she ___ the email already.' cümlesini tamamlayın (Reported Speech + Past Perfect)." },
  // 8. Sınıf Matematik pilot incelemesi: belirsiz sorular.
  { id: 29720, from: "$2^3 \\cdot 3^2 \\cdot 5$ çarpımının çarpanlarından birinin değeri {1} dir.", to: "$2^3 \\cdot 3^2 \\cdot 5$ çarpımının değeri {1} dir." },
  { id: 29858, from: "Kenarlar oranı $\\displaystyle \\frac{2}{3}$ olan iki benzer üçgende, birinin çevresi $24$ cm ise diğerinin çevresi {1} cm olabilir (karşılıklı oran korunur).", to: "Kenarlar oranı $\\displaystyle \\frac{2}{3}$ olan iki benzer üçgenden küçüğünün çevresi $24$ cm ise büyüğünün çevresi {1} cm'dir." },
];

const OPTION_FIXES: Array<{ challengeId: number; optionId: number; from: string; to: string }> = [
  // 32834: iki parçalı şıklar tek boşluğa uyarlandı.
  { challengeId: 32834, optionId: 135047, from: "had ... sent", to: "had sent" },
  { challengeId: 32834, optionId: 135048, from: "has ... sent", to: "has sent" },
  { challengeId: 32834, optionId: 135049, from: "have ... send", to: "sends" },
  { challengeId: 32834, optionId: 135050, from: "was ... sending", to: "was sending" },
  // 29858: 16 da (24·2/3) savunulabilir bir cevaptı.
  { challengeId: 29858, optionId: 121776, from: "$16$", to: "$48$" },
  { challengeId: 29823, optionId: 121632, from: "Her iki tarayı $-1$ ile çarpmak", to: "Her iki tarafı $-1$ ile çarpmak" },
  // 30392 Tales: 4. çiftin sağ kartı 2. çiftin sol kartıyla aynıydı.
  { challengeId: 30392, optionId: 124194, from: "$\\frac{|AE|}{|AC|}$", to: "$\\frac{|DB|}{|AD|}$" },
  { challengeId: 30392, optionId: 124195, from: "$\\frac{|AD|}{|AB|}$", to: "$\\frac{|EC|}{|AE|}$" },
  // 32043: e^x ↔ e^x iki özdeş kart.
  { challengeId: 32043, optionId: 131363, from: "$e^x$", to: "$e^{2x}$" },
  { challengeId: 32043, optionId: 131364, from: "$e^x$", to: "$2e^{2x}$" },
];

const key = (...parts: string[]) => parts.map((p) => p.trim().toLowerCase()).join("␟");

function loadJsonSources() {
  const dir = join(process.cwd(), "data");
  const byKey = new Map<string, ReturnType<typeof normalizeImportChallenge>>();
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".json")) continue;
    let d: { course?: { title?: string }; units?: ImportUnit[] };
    try {
      d = JSON.parse(readFileSync(join(dir, f), "utf8"));
    } catch {
      continue;
    }
    if (!d.course?.title || !Array.isArray(d.units)) continue;
    for (const u of d.units) {
      for (const l of u.lessons ?? []) {
        for (const c of l.challenges ?? []) {
          byKey.set(key(d.course.title, u.title, l.title, c.question), normalizeImportChallenge(c));
        }
      }
    }
  }
  return byKey;
}

async function main() {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();

  const { rows } = await client.query<DbChallenge>(`
    select ch.id, ch.type, ch.question, ch.time_limit,
           c.title course, u.title unit, l.title lesson,
           (select json_agg(json_build_object('id', o.id, 'text', o.text, 'correct', o.correct,
              'is_blank', o.is_blank, 'correct_order', o.correct_order, 'pair_id', o.pair_id,
              'image_src', o.image_src, 'drag_data', o.drag_data) order by o.id)
            from challenge_options o where o.challenge_id = ch.id) options
    from challenges ch
    join lessons l on l.id = ch.lesson_id
    join units u on u.id = l.unit_id
    join courses c on c.id = u.course_id`);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const sources = loadJsonSources();

  // A) şıksız sorular
  const restore: Array<{ id: number; options: ReturnType<typeof normalizeImportChallenge>["options"] }> = [];
  const restoreMissing: DbChallenge[] = [];
  for (const r of rows) {
    if (r.options && r.options.length > 0) continue;
    const src = sources.get(key(r.course, r.unit, r.lesson, r.question));
    if (!src || src.type !== r.type || src.options.length === 0) {
      restoreMissing.push(r);
      continue;
    }
    const issues = validateChallengeContent({ ...src, timeLimit: r.time_limit ?? src.timeLimit });
    if (issues.some((i) => i.level === "error")) {
      restoreMissing.push(r);
      continue;
    }
    restore.push({ id: r.id, options: src.options });
  }

  // D) elle düzeltmeler (B'den önce: süre hesabı güncel metni kullansın)
  // Formül sonunda kalmış ters tırnak: "=`$ {1}" → "=$ {1}"
  for (const r of rows) {
    if (r.question.includes("=`$") && !QUESTION_FIXES.some((f) => f.id === r.id)) {
      QUESTION_FIXES.push({ id: r.id, from: r.question, to: r.question.replace(/=`\$/g, "=$") });
    }
  }
  const qFixes = QUESTION_FIXES.filter((f) => byId.get(f.id)?.question === f.from);
  const qSkipped = QUESTION_FIXES.filter((f) => byId.get(f.id)?.question !== f.from);
  const oFixes = OPTION_FIXES.filter(
    (f) => byId.get(f.challengeId)?.options?.find((o) => o.id === f.optionId)?.text === f.from,
  );
  const oSkipped = OPTION_FIXES.filter((f) => !oFixes.includes(f));

  // B) süreli sorular
  const timer: Array<{ id: number; from: number | null; to: number }> = [];
  for (const r of rows) {
    if (r.type !== "TIMER_CHALLENGE") continue;
    const opts = r.options ?? restore.find((x) => x.id === r.id)?.options ?? [];
    const rec = recommendedTimeLimit({ type: r.type, question: r.question, options: opts });
    if (!r.time_limit || r.time_limit < rec) timer.push({ id: r.id, from: r.time_limit, to: rec });
  }

  // C) FILL_BLANK is_blank
  const blankFlags = rows
    .filter((r) => r.type === "FILL_BLANK")
    .flatMap((r) => (r.options ?? []).filter((o) => Boolean(o.is_blank) !== o.correct).map((o) => o.id));

  console.log(APPLY ? "UYGULANIYOR" : "KURU ÇALIŞMA (yazmak için --apply)");
  console.log(`A) Şıkları geri yüklenecek soru: ${restore.length} (kaynakta bulunamayan: ${restoreMissing.length})`);
  restoreMissing.slice(0, 10).forEach((r) => console.log(`   ! bulunamadı #${r.id} ${r.course} › ${r.lesson}: ${r.question.slice(0, 60)}`));
  console.log(`B) Süresi uzatılacak süreli soru: ${timer.length}`);
  console.log(`C) is_blank bayrağı düzeltilecek şık: ${blankFlags.length}`);
  console.log(`D) Soru metni düzeltmesi: ${qFixes.length} (atlanan: ${qSkipped.length}), şık düzeltmesi: ${oFixes.length} (atlanan: ${oSkipped.length})`);
  qSkipped.forEach((f) => console.log(`   ! atlandı soru #${f.id} (metin beklenenle aynı değil)`));
  oSkipped.forEach((f) => console.log(`   ! atlandı şık #${f.optionId}`));

  if (!APPLY) {
    await client.end();
    return;
  }

  await client.query("BEGIN");
  try {
    for (const r of restore) {
      for (const o of r.options) {
        await client.query(
          `insert into challenge_options (challenge_id, text, correct, image_src, audio_src, correct_order, pair_id, is_blank, drag_data)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [r.id, o.text, o.correct, o.imageSrc ?? null, o.audioSrc ?? null, o.correctOrder ?? null, o.pairId ?? null, o.isBlank ?? false, o.dragData ?? null],
        );
      }
    }
    for (const f of qFixes) {
      await client.query("update challenges set question = $1 where id = $2 and question = $3", [f.to, f.id, f.from]);
    }
    for (const f of oFixes) {
      await client.query("update challenge_options set text = $1 where id = $2 and challenge_id = $3 and text = $4", [f.to, f.optionId, f.challengeId, f.from]);
    }
    for (const t of timer) {
      await client.query("update challenges set time_limit = $1 where id = $2", [t.to, t.id]);
    }
    if (blankFlags.length) {
      await client.query("update challenge_options set is_blank = correct where id = any($1::int[])", [blankFlags]);
    }
    await client.query("COMMIT");
    console.log("Tamamlandı. Kontrol için: npx tsx scripts/audit-challenges.ts");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
