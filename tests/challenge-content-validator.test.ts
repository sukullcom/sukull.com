import { describe, expect, it } from "vitest";
import {
  countBlankMarkers,
  findBlankMarkers,
  recommendedTimeLimit,
  validateChallengeContent,
  type ContentChallenge,
} from "@/lib/challenge-content-validator";

const codes = (c: ContentChallenge) => validateChallengeContent(c).map((i) => `${i.level}:${i.code}`);

describe("findBlankMarkers", () => {
  it("LaTeX içindeki {1} boşluk sayılmaz", () => {
    expect(countBlankMarkers("$P(A) = \\frac{1}{2}$ ise sonuç {1} dir.")).toBe(1);
    expect(findBlankMarkers("$\\frac{1}{2}$ ise {1}")[0].index).toBe(18);
  });
  it("___ desteklenir, ardışık alt çizgiler tek boşluktur", () => {
    expect(countBlankMarkers("Su ____ derecede kaynar.")).toBe(1);
  });
  it("formül içindeki boşluk işareti sayılmaz", () => {
    expect(countBlankMarkers("$\\int x^4\\,dx = {1} + C$")).toBe(0);
  });
});

describe("validateChallengeContent", () => {
  it("şıksız soru hata verir (bozuk içe aktarım)", () => {
    expect(codes({ type: "SELECT", question: "Soru?", options: [] })).toEqual(["error:no_options"]);
  });

  it("iki doğru şık hata verir", () => {
    expect(
      codes({
        type: "SELECT",
        question: "Soru?",
        options: [
          { text: "a", correct: true },
          { text: "b", correct: true },
        ],
      }),
    ).toContain("error:correct_count");
  });

  it("doğru şık belirgin biçimde en uzunsa uyarır", () => {
    expect(
      codes({
        type: "SELECT",
        question: "Soru?",
        options: [
          { text: "Çözücü: miktarı fazla olan madde, çözünen: içinde dağılan madde", correct: true },
          { text: "Hep sıvı", correct: false },
          { text: "Hep katı", correct: false },
        ],
      }),
    ).toContain("warning:correct_is_longest");
  });

  it("FILL_BLANK tek boşluk ister", () => {
    expect(
      codes({
        type: "FILL_BLANK",
        question: "The hospital ___ ___ built.",
        options: [
          { text: "will be", correct: true },
          { text: "is", correct: false },
        ],
      }),
    ).toContain("error:blank_marker_count");
  });

  it("MATCH_PAIRS: eksik çift ve aynı metin iki sütunda hata verir", () => {
    expect(
      codes({
        type: "MATCH_PAIRS",
        question: "Eşleştir",
        options: [
          { text: "A", pairId: 1 },
          { text: "B", pairId: 1 },
          { text: "B", pairId: 2 },
          { text: "C", pairId: 2 },
          { text: "D", pairId: 3 },
        ],
      }),
    ).toEqual(expect.arrayContaining(["error:pair_size", "error:duplicate_option"]));
  });

  it("MATCH_PAIRS: sağ sütunda tekrar eden metin yalnızca uyarıdır", () => {
    expect(
      codes({
        type: "MATCH_PAIRS",
        question: "Önermeleri doğruluk değeriyle eşleştir",
        options: [
          { text: "2 asaldır", pairId: 1 },
          { text: "Doğru", pairId: 1 },
          { text: "3 asaldır", pairId: 2 },
          { text: "Doğru", pairId: 2 },
          { text: "4 asaldır", pairId: 3 },
          { text: "Yanlış", pairId: 3 },
        ],
      }),
    ).toEqual(["warning:repeated_side_text"]);
  });

  it("SEQUENCE: correctOrder 1..n olmalı", () => {
    expect(
      codes({
        type: "SEQUENCE",
        question: "Sırala",
        options: [
          { text: "a", correctOrder: 1 },
          { text: "b", correctOrder: 3 },
          { text: "c", correctOrder: 4 },
        ],
      }),
    ).toContain("error:order_not_contiguous");
  });

  it("DRAG_DROP: kategorisiz öğe hata verir", () => {
    const z = (id: string, text: string) => ({ text, dragData: JSON.stringify({ type: "zone", zoneId: id }) });
    const i = (zone: string, text: string) => ({ text, dragData: JSON.stringify({ type: "item", zoneId: zone }) });
    expect(
      codes({
        type: "DRAG_DROP",
        question: "Sınıflandır",
        options: [z("a", "Asal"), z("b", "Bileşik"), i("a", "7"), i("b", "9"), i("x", "13")],
      }),
    ).toContain("error:item_zone");
    expect(
      codes({
        type: "DRAG_DROP",
        question: "Sınıflandır",
        options: [z("a", "Asal"), z("b", "Bileşik"), i("a", "7"), i("b", "9"), i("a", "13")],
      }),
    ).toEqual([]);
  });

  it("süreli soruda süre metin uzunluğuna göre önerilir", () => {
    const c: ContentChallenge = {
      type: "TIMER_CHALLENGE",
      question: "Topografik haritalar hangi bilgiyi verir?",
      timeLimit: 10,
      options: [
        { text: "Eş yükselti eğrileriyle arazinin şeklini", correct: true },
        { text: "Sadece ülke sınırlarını gösterir", correct: false },
        { text: "Yalnızca iklim verilerini içerir", correct: false },
        { text: "Sadece nüfus dağılışını gösterir", correct: false },
      ],
    };
    expect(recommendedTimeLimit(c)).toBeGreaterThan(15);
    expect(codes(c)).toContain("warning:time_limit_too_short");
  });
});
