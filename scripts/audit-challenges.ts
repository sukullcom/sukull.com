/**
 * Ders sorularının içerik denetimi (salt okunur).
 *
 *   npx tsx scripts/audit-challenges.ts            # özet
 *   npx tsx scripts/audit-challenges.ts --json out.json   # ayrıntılı rapor
 *
 * `lib/challenge-content-validator.ts` kurallarını veritabanındaki tüm
 * sorulara uygular. Sorgu `BEGIN READ ONLY` işlemi içinde çalışır; bu betik
 * hiçbir şey yazmaz. (Oturum düzeyinde `SET default_transaction_read_only`
 * KULLANMAYIN: Supabase transaction pooler bu ayarı havuzdaki sunucu
 * bağlantısında bırakır ve uygulamanın yazmalarını bozar.)
 */
import { writeFileSync } from "node:fs";
import { config } from "dotenv";
import { Client } from "pg";
import {
  validateChallengeContent,
  type ContentIssue,
} from "../lib/challenge-content-validator";

config({ path: ".env" });
config({ path: ".env.local", override: true });

type Row = {
  id: number;
  type: string;
  question: string;
  time_limit: number | null;
  course_id: number;
  course: string;
  lesson_id: number;
  options: Array<{
    text: string;
    correct: boolean;
    image_src: string | null;
    correct_order: number | null;
    pair_id: number | null;
    is_blank: boolean | null;
    drag_data: string | null;
  }> | null;
};

async function main() {
  const jsonIdx = process.argv.indexOf("--json");
  const jsonOut = jsonIdx > -1 ? process.argv[jsonIdx + 1] : null;

  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  await client.query("BEGIN READ ONLY");

  const { rows } = await client.query<Row>(`
    select ch.id, ch.type, ch.question, ch.time_limit, c.id course_id, c.title course, ch.lesson_id,
      (select json_agg(json_build_object(
          'text', o.text, 'correct', o.correct, 'image_src', o.image_src,
          'correct_order', o.correct_order, 'pair_id', o.pair_id,
          'is_blank', o.is_blank, 'drag_data', o.drag_data) order by o.id)
        from challenge_options o where o.challenge_id = ch.id) options
    from challenges ch
    join lessons l on l.id = ch.lesson_id
    join units u on u.id = l.unit_id
    join courses c on c.id = u.course_id
    order by c.id, u."order", l."order", ch."order"`);
  await client.query("ROLLBACK");
  await client.end();

  const byCode = new Map<string, { level: string; count: number }>();
  const byCourse = new Map<string, number>();
  const details: Array<{ id: number; course: string; type: string; question: string; issues: ContentIssue[] }> = [];

  for (const r of rows) {
    const issues = validateChallengeContent({
      type: r.type,
      question: r.question,
      timeLimit: r.time_limit,
      options: (r.options ?? []).map((o) => ({
        text: o.text,
        correct: o.correct,
        imageSrc: o.image_src,
        correctOrder: o.correct_order,
        pairId: o.pair_id,
        isBlank: o.is_blank,
        dragData: o.drag_data,
      })),
    });
    if (issues.length === 0) continue;
    details.push({ id: r.id, course: r.course, type: r.type, question: r.question, issues });
    for (const i of issues) {
      const key = `${i.level}:${r.type}:${i.code}`;
      byCode.set(key, { level: i.level, count: (byCode.get(key)?.count ?? 0) + 1 });
      if (i.level === "error") byCourse.set(r.course, (byCourse.get(r.course) ?? 0) + 1);
    }
  }

  console.log(`Toplam soru: ${rows.length}`);
  console.log(`Sorunlu soru: ${details.length} (hatalı: ${details.filter((d) => d.issues.some((i) => i.level === "error")).length})`);
  console.table(
    Array.from(byCode.entries())
      .sort((a, b) => b[1].count - a[1].count)
      .map(([k, v]) => ({ sorun: k, adet: v.count })),
  );
  if (byCourse.size) {
    console.log("Hatalı soru içeren kurslar:");
    console.table(Array.from(byCourse.entries()).map(([course, adet]) => ({ course, adet })));
  }
  if (jsonOut) {
    writeFileSync(jsonOut, JSON.stringify(details, null, 2));
    console.log(`Ayrıntılı rapor: ${jsonOut}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
