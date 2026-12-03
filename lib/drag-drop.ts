/**
 * DRAG_DROP ("Sınıflandır") soru verisini çözümler.
 *
 * Yeni biçim (önerilen): kategori + öğe; bir kategoriye birden çok öğe düşebilir.
 *   kategori: dragData = {"type":"zone","zoneId":"z1"}, text = kategori adı
 *   öğe:      dragData = {"type":"item","zoneId":"z1"},  text = öğe
 *
 * Eski biçim (admin editörü): her alan tek öğe alır.
 *   öğe:  {"type":"item","itemId":1}
 *   alan: {"type":"zone","zoneId":"zone1","correctItemId":1}
 * Eski biçimde öğenin kategorisi, `correctItemId`'si o öğeyi gösteren alandır.
 *
 * İstemci bileşeni, sunucu doğrulaması ve içerik denetimi aynı çözümleyiciyi
 * kullanır; böylece "ekranda doğru, sunucuda yanlış" ayrışması olmaz.
 */

type OptionLike = {
  id?: number;
  text?: string | null;
  imageSrc?: string | null;
  dragData?: string | null;
};

export type DragDropZone = { optionId?: number; zoneId: string; label: string };
export type DragDropItem = {
  optionId?: number;
  text: string;
  imageSrc?: string | null;
  zoneId: string | null;
};

export type ParsedDragDrop = {
  zones: DragDropZone[];
  items: DragDropItem[];
  invalidJson: number;
};

function parse(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function parseDragDrop(options: ReadonlyArray<OptionLike>): ParsedDragDrop {
  const zones: DragDropZone[] = [];
  const rawItems: Array<{ opt: OptionLike; data: Record<string, unknown> }> = [];
  const legacyZoneByItemId = new Map<string, string>();
  let invalidJson = 0;

  for (const opt of options) {
    const data = parse(opt.dragData);
    if (!data) {
      invalidJson++;
      continue;
    }
    if (data.type === "zone" && data.zoneId !== undefined) {
      const zoneId = String(data.zoneId);
      zones.push({ optionId: opt.id, zoneId, label: opt.text ?? "" });
      if (data.correctItemId !== undefined && data.correctItemId !== null) {
        legacyZoneByItemId.set(String(data.correctItemId), zoneId);
      }
    } else if (data.type === "item") {
      rawItems.push({ opt, data });
    } else {
      invalidJson++;
    }
  }

  const zoneIds = new Set(zones.map((z) => z.zoneId));
  const items: DragDropItem[] = rawItems.map(({ opt, data }) => {
    let zoneId: string | null = null;
    if (data.zoneId !== undefined && zoneIds.has(String(data.zoneId))) {
      zoneId = String(data.zoneId);
    } else if (data.itemId !== undefined) {
      zoneId = legacyZoneByItemId.get(String(data.itemId)) ?? null;
    }
    return { optionId: opt.id, text: opt.text ?? "", imageSrc: opt.imageSrc, zoneId };
  });

  return { zones, items, invalidJson };
}

/** Yerleştirmeler doğru mu? Her öğe tam bir kez ve kendi kategorisine konmalı. */
export function isDragDropPlacementCorrect(
  parsed: ParsedDragDrop,
  placements: ReadonlyArray<{ zoneId: string; itemOptionId: number }>,
): boolean {
  if (placements.length !== parsed.items.length) return false;
  const expected = new Map(parsed.items.map((i) => [i.optionId, i.zoneId]));
  const seen = new Set<number>();
  for (const p of placements) {
    if (seen.has(p.itemOptionId)) return false;
    seen.add(p.itemOptionId);
    const zone = expected.get(p.itemOptionId);
    if (zone === undefined || zone === null || zone !== p.zoneId) return false;
  }
  return true;
}
