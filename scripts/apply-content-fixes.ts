/**
 * İçerik düzeltmelerini uygular: `content-fixes/<dosya>.json`.
 *
 *   npx tsx scripts/apply-content-fixes.ts content-fixes/111.json          # kuru çalışma
 *   npx tsx scripts/apply-content-fixes.ts content-fixes/111.json --apply  # tek transaction
 *
 * Dosya biçimi:
 * {
 *   "edits": [{ "id": 123, "question"?: {"from","to"}, "explanation"?: string,
 *               "options"?: [{ "id": 9, "from"?: "...", "to": "..." }] }],   // from verilirse eşleşme şartı
 *   "add":   [{ "lessonId": 1, "type": "DRAG_DROP", "question": "...", "explanation"?: "...",
 *               "zones": [{ "label": "Asal" }, ...], "items": [{ "text": "7", "zone": 0 }, ...] }
 *            | { "lessonId": 1, "type": "SELECT", "question": "...", "options": [{ "text", "correct"? }] }]
 * }
 *
 * Her düzenleme yalnızca `from` mevcut metinle birebir aynıysa uygulanır. Düzenlenen/eklenen
 * her soru `validateChallengeContent` ile denetlenir; hata varsa hiçbir şey yazılmaz.
 * Soru silinmez; id'ler ve kullanıcı ilerlemesi korunur.
 */
import { readFileSync } from "node:fs";
import { config } from "dotenv";
import { Client } from "pg";
import { recommendedTimeLimit, validateChallengeContent, type ContentOption } from "../lib/challenge-content-validator";

config({ path: ".env" });
config({ path: ".env.local", override: true });

type Edit = {
  id: number;
  question?: { from: string; to: string };
  explanation?: string;
  options?: Array<{ id: number; from?: string; to: string }>;
};
type Add =
  | {
      lessonId: number;
      type: "DRAG_DROP";
      question: string;
      explanation?: string;
      zones: Array<{ label: string }>;
      items: Array<{ text: string; zone: number }>;
    }
  | {
      lessonId: number;
      type: "SELECT" | "ASSIST" | "TIMER_CHALLENGE" | "FILL_BLANK";
      question: string;
      explanation?: string;
      options: Array<{ text: string; correct?: boolean }>;
    };

type DbOpt = { id: number; text: string; correct: boolean; pair_id: number | null; correct_order: number | null; is_blank: boolean | null; drag_data: string | null; image_src: string | null };

const file = process.argv[2];
const APPLY = process.argv.includes("--apply");
if (!file) {
  console.error("Kullanım: npx tsx scripts/apply-content-fixes.ts <dosya.json> [--apply]");
  process.exit(1);
}
const spec = JSON.parse(readFileSync(file, "utf8")) as {
  edits?: Edit[];
  add?: Add[];
  /** Kısa biçim: [soruId, şıkId, "yeni metin"]. */
  set?: Array<[number, number, string]>;
};
for (const [cid, oid, text] of spec.set ?? []) {
  spec.edits ??= [];
  let e = spec.edits.find((x) => x.id === cid);
  if (!e) spec.edits.push((e = { id: cid }));
  (e.options ??= []).push({ id: oid, to: text });
}

function addToOptions(a: Add): ContentOption[] {
  if (a.type === "DRAG_DROP") {
    const zones = a.zones.map((z, i) => ({ text: z.label, dragData: JSON.stringify({ type: "zone", zoneId: `z${i + 1}` }) }));
    const items = a.items.map((it) => ({ text: it.text, dragData: JSON.stringify({ type: "item", zoneId: `z${it.zone + 1}` }) }));
    return [...zones, ...items];
  }
  return a.options.map((o) => ({ text: o.text, correct: o.correct === true, isBlank: a.type === "FILL_BLANK" ? o.correct === true : null }));
}

async function main() {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  const errors: string[] = [];
  const warnings: string[] = [];

  const ids = (spec.edits ?? []).map((e) => e.id);
  const { rows } = await client.query<{ id: number; type: string; question: string; time_limit: number | null; options: DbOpt[] | null }>(
    `select ch.id, ch.type, ch.question, ch.time_limit,
       (select json_agg(row_to_json(o) order by o.id) from (select id, text, correct, pair_id, correct_order, is_blank, drag_data, image_src from challenge_options where challenge_id = ch.id) o) options
     from challenges ch where ch.id = any($1::int[])`,
    [ids],
  );
  const byId = new Map(rows.map((r) => [r.id, r]));

  let qCount = 0;
  let oCount = 0;
  for (const e of spec.edits ?? []) {
    const r = byId.get(e.id);
    if (!r) {
      errors.push(`#${e.id}: soru bulunamadı`);
      continue;
    }
    if (e.question && r.question !== e.question.from) errors.push(`#${e.id}: soru metni beklenenle aynı değil`);
    const opts = (r.options ?? []).map((o) => ({ ...o }));
    for (const oe of e.options ?? []) {
      const o = opts.find((x) => x.id === oe.id);
      if (!o) errors.push(`#${e.id}: şık ${oe.id} bu soruya ait değil`);
      else if (oe.from !== undefined && o.text !== oe.from) errors.push(`#${e.id}: şık ${oe.id} metni beklenenle aynı değil ("${o.text}")`);
      else o.text = oe.to;
    }
    const question = e.question?.to ?? r.question;
    const timeLimit = r.type === "TIMER_CHALLENGE"
      ? Math.max(r.time_limit ?? 0, recommendedTimeLimit({ type: r.type, question, options: opts }))
      : r.time_limit;
    const issues = validateChallengeContent({
      type: r.type,
      question,
      timeLimit,
      options: opts.map((o) => ({ text: o.text, correct: o.correct, pairId: o.pair_id, correctOrder: o.correct_order, isBlank: o.is_blank, dragData: o.drag_data, imageSrc: o.image_src })),
    });
    for (const i of issues) (i.level === "error" ? errors : warnings).push(`#${e.id} ${i.code}: ${i.message}`);
    if (e.question) qCount++;
    oCount += e.options?.length ?? 0;
  }

  for (const [n, a] of (spec.add ?? []).entries()) {
    const issues = validateChallengeContent({
      type: a.type,
      question: a.question,
      timeLimit: a.type === "TIMER_CHALLENGE" ? 45 : null,
      options: addToOptions(a),
    });
    for (const i of issues) (i.level === "error" ? errors : warnings).push(`yeni#${n + 1} (${a.type}) ${i.code}: ${i.message}`);
  }

  console.log(APPLY ? "UYGULANIYOR" : "KURU ÇALIŞMA (yazmak için --apply)");
  console.log(`Düzenlenen soru: ${(spec.edits ?? []).length} (metin: ${qCount}, şık: ${oCount}), eklenecek soru: ${(spec.add ?? []).length}`);
  warnings.forEach((w) => console.log("  uyarı:", w));
  if (errors.length) {
    errors.forEach((e) => console.log("  HATA:", e));
    console.log("Hata olduğu için hiçbir şey yazılmadı.");
    await client.end();
    process.exit(1);
  }
  if (!APPLY) {
    await client.end();
    return;
  }

  await client.query("BEGIN");
  try {
    for (const e of spec.edits ?? []) {
      if (e.question) await client.query("update challenges set question=$1 where id=$2 and question=$3", [e.question.to, e.id, e.question.from]);
      if (e.explanation !== undefined) await client.query("update challenges set explanation=$1 where id=$2", [e.explanation, e.id]);
      for (const oe of e.options ?? []) {
        if (oe.from === undefined) await client.query("update challenge_options set text=$1 where id=$2 and challenge_id=$3", [oe.to, oe.id, e.id]);
        else await client.query("update challenge_options set text=$1 where id=$2 and challenge_id=$3 and text=$4", [oe.to, oe.id, e.id, oe.from]);
      }
      const r = byId.get(e.id)!;
      if (r.type === "TIMER_CHALLENGE") {
        const opts = (r.options ?? []).map((o) => ({ text: e.options?.find((x) => x.id === o.id)?.to ?? o.text }));
        const rec = recommendedTimeLimit({ type: r.type, question: e.question?.to ?? r.question, options: opts });
        await client.query("update challenges set time_limit=greatest(coalesce(time_limit,0),$1) where id=$2", [rec, e.id]);
      }
    }
    for (const a of spec.add ?? []) {
      const { rows: [m] } = await client.query<{ max: number }>("select coalesce(max(\"order\"),0) max from challenges where lesson_id=$1", [a.lessonId]);
      const opts = addToOptions(a);
      const timeLimit = a.type === "TIMER_CHALLENGE" ? recommendedTimeLimit({ type: a.type, question: a.question, options: opts }) : null;
      const { rows: [c] } = await client.query<{ id: number }>(
        `insert into challenges (lesson_id, type, question, explanation, "order", time_limit) values ($1,$2,$3,$4,$5,$6) returning id`,
        [a.lessonId, a.type, a.question, a.explanation ?? null, Number(m.max) + 1, timeLimit],
      );
      for (const o of opts) {
        await client.query(
          "insert into challenge_options (challenge_id, text, correct, is_blank, drag_data) values ($1,$2,$3,$4,$5)",
          [c.id, o.text, o.correct === true, o.isBlank ?? null, o.dragData ?? null],
        );
      }
    }
    await client.query("COMMIT");
    console.log("Tamamlandı.");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
