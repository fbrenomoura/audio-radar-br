from __future__ import annotations

import re
import statistics
from dataclasses import dataclass, field
from typing import Any

from scanner.base import RawListing, make_dedup_hash, normalize_url
from scanner.benchmarks import PRICE_BENCHMARKS
from scanner.gemini_service import gemini_service

ACCESSORY_PATTERNS = re.compile(
    r"\b(earpad|earpads|almofada|almofadas|espuma de reposi[çc][ãa]o|cabo de reposi[çc][ãa]o|"
    r"cabo xlr|cabo p10|cabo rca|cabo usb|cabo para fone|caixa vazia|somente a caixa|"
    r"apenas a caixa|manual original|capinha|case protetor|estojo|bolsa|pop filter|"
    r"shock mount|suporte articulado|pedestal|correia de borracha|tampa acr[ií]lica|"
    r"adaptador p2|adaptador p10|kit de espumas)\b",
    re.IGNORECASE,
)
FOR_PARTS_PATTERNS = re.compile(
    r"\b(sucata|retirada de pe[çc]as|para pe[çc]as|n[ãa]o liga|nao liga|defeito|"
    r"queimado|estragado|para conserto|sem som|danificado)\b",
    re.IGNORECASE,
)
REVISED_PATTERNS = re.compile(r"\b(revisado|restaurado|recap|recapped|manuten[çc][ãa]o feita|zero km|impec[áa]vel)\b", re.IGNORECASE)
NEEDS_REPAIR_PATTERNS = re.compile(r"\b(para revis[ãa]o|precisa revis[ãa]o|chiando|potenci[ôo]metro raspando|no estado)\b", re.IGNORECASE)


@dataclass
class QueryPlan:
    marketplace_queries: list[str] = field(default_factory=list)
    specialized_queries: list[str] = field(default_factory=list)
    blocked_terms: list[str] = field(default_factory=list)
    watchlist_terms: list[str] = field(default_factory=list)
    used_gemini: bool = False


@dataclass
class NormalizedListing:
    raw: RawListing
    dedup_hash: str
    canonical_brand: str
    canonical_model: str
    sub_niche_slug: str
    is_audio_equipment: bool
    is_accessory_or_box_only: bool
    condition_grade: str
    clean_price_brl: float | None
    price_dropped: bool = False
    used_gemini: bool = False


@dataclass
class ValuatedListing:
    norm: NormalizedListing
    estimated_market_brl: float | None
    price_confidence: str
    intrinsic_rarity_score: int
    reference_notes: str = ""
    used_gemini: bool = False


@dataclass
class CuratedCandidate:
    valuated: ValuatedListing
    classification: str
    discount_pct: float | None
    deal_score: int
    rarity_score: int
    ai_reasoning: str
    evaluated_by: str


def _fmt_brl(value: float | None) -> str:
    if value is None:
        return "N/D"
    return f"R$ {value:,.0f}".replace(",", ".")


def _detect_condition(text: str) -> str:
    if FOR_PARTS_PATTERNS.search(text):
        return "for_parts"
    if NEEDS_REPAIR_PATTERNS.search(text):
        return "needs_repair"
    if REVISED_PATTERNS.search(text):
        return "revisado"
    return "functional"


def _match_benchmark(text: str) -> tuple[str, str, str, float, int, str] | None:
    low = text.lower()
    compact_text = re.sub(r"[\s\-_]+", "", low)
    best = None
    best_len = 0
    for bm in PRICE_BENCHMARKS:
        brand, model, niche_slug, median, _rare, rarity_hint, notes = bm
        brand_l = brand.lower()
        model_l = model.lower()
        compact_model = re.sub(r"[\s\-_]+", "", model_l)
        model_hit = model_l in low or (len(compact_model) >= 4 and compact_model in compact_text)
        brand_hit = brand_l in low or brand_l.split()[0] in low
        if model_hit and (brand_hit or len(model_l) >= 5):
            if len(model_l) > best_len:
                best = bm
                best_len = len(model_l)
    if best:
        return best[0], best[1], best[2], float(best[3]), int(best[5]), best[6]
    return None


def _guess_niche(text: str, niches: list[dict]) -> str:
    low = text.lower()
    for n in niches:
        if any(b.lower() in low for b in n.get("brands", [])):
            return n["slug"]
        if any(k.lower() in low for k in n.get("keywords", [])):
            return n["slug"]
    return niches[0]["slug"] if niches else "hifi-residencial"


class QueryPlannerAgent:
    async def plan(self, config: dict, niches: list[dict]) -> QueryPlan:
        blocked: list[str] = []
        seen_b: set[str] = set()
        for t in list(config.get("global_blocked_terms") or []):
            low = str(t).strip().lower()
            if low and low not in seen_b:
                seen_b.add(low)
                blocked.append(low)
        for n in niches:
            for t in n.get("negative_keywords", []):
                low = str(t).strip().lower()
                if low and low not in seen_b:
                    seen_b.add(low)
                    blocked.append(low)

        watchlist_terms = [
            str(w.get("query") or "").strip()
            for w in (config.get("watchlist") or [])
            if w.get("enabled", True) and str(w.get("query") or "").strip()
        ]
        default_mp = list(watchlist_terms[:4])
        default_spec = list(watchlist_terms[:3])
        for n in niches:
            kws = n.get("keywords") or []
            brs = n.get("brands") or []
            if kws:
                if kws[0] not in default_mp:
                    default_mp.append(kws[0])
                if kws[0] not in default_spec:
                    default_spec.append(kws[0])
            if brs:
                bq = f"{brs[0]} {kws[0]}" if kws else brs[0]
                if bq not in default_mp:
                    default_mp.append(bq)

        prompt = (
            "Gere um plano conciso de buscas para equipamentos de áudio no Brasil.\n"
            "IMPORTANTE: NÃO inclua nomes de sites/marketplaces (OLX, Mercado Livre, Facebook, Shopee, Enjoei) "
            "nem palavras de condição (usado, usada, seminovo, barato) nas strings de busca.\n"
            f"Sub-nichos ativos: {[{'slug': n['slug'], 'name': n['name'], 'brands': n.get('brands', [])[:8]} for n in niches]}\n"
            f"Watchlist: {watchlist_terms}\n"
            'Retorne JSON: {"marketplace_queries": ["..."], "specialized_queries": ["..."]}'
        )
        def _clean_query(q: str) -> str:
            s = re.sub(r"\b(olx|mercado\s*livre|facebook|shopee|enjoei|usados?|seminovos?)\b", " ", q, flags=re.IGNORECASE)
            return re.sub(r"\s+", " ", s).strip()

        try:
            res = await gemini_service.generate_structured_json(
                prompt, "Agente Planejador do Audio Radar BR. Responda apenas JSON válido.", config, "fast"
            )
            if isinstance(res, dict) and res.get("marketplace_queries"):
                mp = [_clean_query(str(x)) for x in res.get("marketplace_queries", []) if _clean_query(str(x))]
                sp = [_clean_query(str(x)) for x in res.get("specialized_queries", []) if _clean_query(str(x))]
                return QueryPlan(
                    marketplace_queries=list(dict.fromkeys(watchlist_terms[:3] + mp))[:10],
                    specialized_queries=list(dict.fromkeys(watchlist_terms[:2] + sp))[:6],
                    blocked_terms=blocked,
                    watchlist_terms=watchlist_terms,
                    used_gemini=True,
                )
        except Exception:
            pass

        return QueryPlan(
            marketplace_queries=default_mp[:10] or ["sennheiser", "receiver vintage", "shure sm7b"],
            specialized_queries=default_spec[:6] or ["amplificador", "monitor", "toca discos"],
            blocked_terms=blocked,
            watchlist_terms=watchlist_terms,
            used_gemini=False,
        )


class NormalizerAgent:
    async def normalize(
        self,
        raw_listings: list[RawListing],
        config: dict,
        niches: list[dict],
        blocked_terms: list[str],
        watchlist_terms: list[str],
        seen_map: dict[str, dict[str, Any]],
        ignore_seen: bool = False,
    ) -> tuple[list[NormalizedListing], int]:
        wl_low = [w.lower() for w in watchlist_terms]
        bl_low = [t.lower() for t in blocked_terms if t.strip()]
        prefiltered: list[tuple[RawListing, str, bool]] = []
        batch_hashes: set[str] = set()

        for raw in raw_listings:
            title = (raw.title or "").strip()
            if len(title) < 4:
                continue
            d_hash = make_dedup_hash(raw.source_slug, raw.external_id, raw.url)
            if d_hash in batch_hashes:
                continue
            batch_hashes.add(d_hash)

            price_dropped = False
            if not ignore_seen and d_hash in seen_map:
                prev_price = seen_map[d_hash].get("price_brl")
                if raw.price_brl and prev_price and raw.price_brl <= float(prev_price) * 0.95:
                    price_dropped = True
                else:
                    continue

            combined_low = f"{title} {raw.description_snippet}".lower()
            is_watch = any(wt in combined_low for wt in wl_low)
            if not is_watch and any(bt in title.lower() for bt in bl_low):
                continue
            prefiltered.append((raw, d_hash, price_dropped))

        unique_new_count = len(prefiltered)
        if not prefiltered:
            return [], 0

        results: list[NormalizedListing] = []
        for raw, d_hash, price_dropped in prefiltered:
            combined = f"{raw.title} {raw.description_snippet}"
            bm = _match_benchmark(combined)
            results.append(
                NormalizedListing(
                    raw=raw,
                    dedup_hash=d_hash,
                    canonical_brand=bm[0] if bm else "",
                    canonical_model=bm[1] if bm else raw.title[:60],
                    sub_niche_slug=bm[2] if bm else (raw.sub_niche_hint or _guess_niche(combined, niches)),
                    is_audio_equipment=True,
                    is_accessory_or_box_only=bool(ACCESSORY_PATTERNS.search(raw.title)),
                    condition_grade=_detect_condition(combined),
                    clean_price_brl=raw.price_brl,
                    price_dropped=price_dropped,
                )
            )

        niche_slugs = [n["slug"] for n in niches]
        for start in range(0, len(results), 20):
            chunk = results[start : start + 20]
            payload = [
                {"idx": i, "title": x.raw.title, "price_brl": x.raw.price_brl, "snippet": x.raw.description_snippet[:180]}
                for i, x in enumerate(chunk)
            ]
            prompt = (
                f"Normalize os anúncios brasileiros de áudio. Slugs: {niche_slugs}\n"
                f"Anúncios: {payload}\n"
                'Retorne JSON: {"items": [{"idx": 0, "canonical_brand": "", "canonical_model": "", '
                '"sub_niche_slug": "", "is_audio_equipment": true, "is_accessory_or_box_only": false, '
                '"condition_grade": "functional|revisado|needs_repair|for_parts", "clean_price_brl": 1000}]}'
            )
            try:
                resp = await gemini_service.generate_structured_json(
                    prompt, "Agente Normalizador do Audio Radar BR. Responda apenas JSON válido.", config, "fast"
                )
                if isinstance(resp, dict) and isinstance(resp.get("items"), list):
                    for row in resp["items"]:
                        idx = row.get("idx")
                        if not isinstance(idx, int) or not (0 <= idx < len(chunk)):
                            continue
                        t = chunk[idx]
                        if row.get("canonical_brand"):
                            t.canonical_brand = str(row["canonical_brand"]).strip()[:120]
                        if row.get("canonical_model"):
                            t.canonical_model = str(row["canonical_model"]).strip()[:180]
                        if row.get("sub_niche_slug") in niche_slugs:
                            t.sub_niche_slug = row["sub_niche_slug"]
                        if isinstance(row.get("is_audio_equipment"), bool):
                            t.is_audio_equipment = row["is_audio_equipment"]
                        if isinstance(row.get("is_accessory_or_box_only"), bool):
                            t.is_accessory_or_box_only = t.is_accessory_or_box_only or row["is_accessory_or_box_only"]
                        if row.get("condition_grade") in ("functional", "revisado", "needs_repair", "for_parts"):
                            t.condition_grade = row["condition_grade"]
                        p = row.get("clean_price_brl")
                        if isinstance(p, (int, float)) and 0 < p < 1_000_000:
                            t.clean_price_brl = float(p)
                        t.used_gemini = True
            except Exception:
                continue

        deduped: list[NormalizedListing] = []
        seen_fp: set[str] = set()
        for item in results:
            if not item.is_audio_equipment or item.is_accessory_or_box_only:
                continue
            bucket = int(round((item.clean_price_brl or 0) / 50.0) * 50)
            fp = f"{item.canonical_brand.lower()}::{item.canonical_model.lower()}::{bucket}" if item.canonical_brand and item.canonical_model else normalize_url(item.raw.url)
            if fp in seen_fp:
                continue
            seen_fp.add(fp)
            deduped.append(item)
        return deduped, unique_new_count


class ValuationAgent:
    async def valuate(
        self,
        items: list[NormalizedListing],
        config: dict,
        price_history: dict[str, list[float]],
        record_history: bool = True,
    ) -> list[ValuatedListing]:
        valuated: list[ValuatedListing] = []
        needs_ai: list[int] = []

        for idx, norm in enumerate(items):
            bm = _match_benchmark(f"{norm.canonical_brand} {norm.canonical_model}")
            key = f"{norm.canonical_brand.lower().strip()}::{norm.canonical_model.lower().strip()}"
            hist = [float(p) for p in price_history.get(key, []) if p and p > 0]
            hist_med = float(statistics.median(hist)) if len(hist) >= 3 else None

            est_price: float | None = None
            conf = "low"
            rarity = 30
            notes = ""
            if bm and hist_med is not None and len(hist) >= 5:
                est_price = round(bm[3] * 0.55 + hist_med * 0.45, 2)
                conf = "high"
                rarity = bm[4]
                notes = bm[5]
            elif bm:
                est_price = bm[3]
                conf = "high"
                rarity = bm[4]
                notes = bm[5]
            elif hist_med is not None:
                est_price = round(hist_med, 2)
                conf = "medium"
                rarity = 40
                notes = f"Mediana histórica local ({len(hist)} anúncios)"

            if record_history and norm.condition_grade in ("functional", "revisado") and norm.canonical_brand and norm.canonical_model and norm.clean_price_brl and norm.clean_price_brl >= 120:
                price_history.setdefault(key, []).append(norm.clean_price_brl)
                price_history[key] = price_history[key][-30:]

            v = ValuatedListing(norm=norm, estimated_market_brl=est_price, price_confidence=conf, intrinsic_rarity_score=rarity, reference_notes=notes)
            valuated.append(v)
            if est_price is None or conf == "low":
                needs_ai.append(idx)

        for start in range(0, len(needs_ai), 15):
            subset = needs_ai[start : start + 15]
            payload = [
                {"idx": pos, "brand": valuated[i].norm.canonical_brand, "model": valuated[i].norm.canonical_model, "title": valuated[i].norm.raw.title, "condition": valuated[i].norm.condition_grade, "asking_brl": valuated[i].norm.clean_price_brl}
                for pos, i in enumerate(subset)
            ]
            prompt = (
                "Estime o valor justo de USADOS no Brasil (BRL) e raridade (0-100) para cada item:\n"
                f"{payload}\n"
                'Retorne JSON: {"valuations": [{"idx": 0, "estimated_market_brl": 2500, "price_confidence": "high|medium|low", "rarity_score": 40, "notes": ""}]}'
            )
            try:
                resp = await gemini_service.generate_structured_json(
                    prompt, "Avaliador de Preços de Áudio Usado no Brasil. Responda apenas JSON válido.", config, "fast"
                )
                if isinstance(resp, dict) and isinstance(resp.get("valuations"), list):
                    for row in resp["valuations"]:
                        pos = row.get("idx")
                        if not isinstance(pos, int) or not (0 <= pos < len(subset)):
                            continue
                        target = valuated[subset[pos]]
                        if isinstance(row.get("estimated_market_brl"), (int, float)) and row["estimated_market_brl"] > 50:
                            target.estimated_market_brl = float(row["estimated_market_brl"])
                        if row.get("price_confidence") in ("high", "medium", "low"):
                            target.price_confidence = row["price_confidence"]
                        if isinstance(row.get("rarity_score"), (int, float)):
                            target.intrinsic_rarity_score = max(0, min(100, int(row["rarity_score"])))
                        if row.get("notes"):
                            target.reference_notes = str(row["notes"])[:240]
                        target.used_gemini = True
            except Exception:
                continue

        return valuated


class CuratorAgent:
    async def curate(
        self,
        items: list[ValuatedListing],
        config: dict,
        watchlist_terms: list[str] | None = None,
    ) -> list[CuratedCandidate]:
        min_discount_pct = float(config.get("min_discount_pct", 30))
        min_rarity_score = int(config.get("min_rarity_score", 75))
        wl_low = [w.lower().strip() for w in (watchlist_terms or []) if w.strip()]
        approved: list[CuratedCandidate] = []

        for val in items:
            norm = val.norm
            raw = norm.raw
            asking = norm.clean_price_brl
            market = val.estimated_market_brl

            if not norm.is_audio_equipment or norm.is_accessory_or_box_only:
                continue
            if (asking is None or asking <= 0) and val.intrinsic_rarity_score < max(82, min_rarity_score):
                continue
            if asking is not None and asking < 150 and market is not None and asking < market * 0.12:
                continue

            discount_pct = round(((market - asking) / market) * 100.0, 1) if (asking and market and market > 0) else None
            is_watch = any(wt in f"{raw.title} {norm.canonical_brand} {norm.canonical_model}".lower() for wt in wl_low)
            is_functional = norm.condition_grade in ("functional", "revisado")
            is_bargain = is_functional and discount_pct is not None and discount_pct >= min_discount_pct and (market is not None and market >= 250)
            rarity_score = int(val.intrinsic_rarity_score)
            is_rare = rarity_score >= (max(85, min_rarity_score) if not is_functional else min_rarity_score)

            if not is_bargain and not is_rare:
                continue

            classification = "BOTH" if (is_bargain and is_rare) else ("BARGAIN" if is_bargain else "RARE")
            score = 0
            if is_bargain and discount_pct is not None:
                score += min(65, int(discount_pct * 1.15))
            if is_rare:
                score += min(55, int((rarity_score - 50) * 1.1))
            score += 15 if val.price_confidence == "high" else (8 if val.price_confidence == "medium" else 0)
            score += 8 if norm.condition_grade == "revisado" else 0
            score += 10 if is_watch else 0
            score += 10 if classification == "BOTH" else 0
            deal_score = max(10, min(100, score))

            label = f"{norm.canonical_brand} {norm.canonical_model}".strip() or raw.title
            parts: list[str] = []
            if not is_functional:
                parts.append("⚠️ Atenção: item para revisão/restauro.")
            if classification == "BOTH" and discount_pct is not None:
                parts.append(f"Achado épico: {label} é raro no Brasil e está {discount_pct:.0f}% abaixo da referência ({_fmt_brl(market)}).")
            elif classification == "BARGAIN" and discount_pct is not None:
                parts.append(f"{label} ({'revisado' if norm.condition_grade == 'revisado' else 'funcional'}) por {_fmt_brl(asking)}, cerca de {discount_pct:.0f}% abaixo da média no Brasil ({_fmt_brl(market)}).")
            else:
                parts.append(f"{label} selecionado pela alta raridade no mercado brasileiro (índice {rarity_score}/100).")
            if val.reference_notes:
                parts.append(val.reference_notes)
            if is_watch:
                parts.append("Item presente na sua Watchlist.")

            approved.append(
                CuratedCandidate(
                    valuated=val,
                    classification=classification,
                    discount_pct=discount_pct,
                    deal_score=deal_score,
                    rarity_score=rarity_score,
                    ai_reasoning=" ".join(parts),
                    evaluated_by="gemini" if (val.used_gemini or norm.used_gemini) else "heuristic_fallback",
                )
            )

        if approved:
            try:
                payload = [
                    {"idx": i, "title": c.valuated.norm.raw.title, "brand_model": f"{c.valuated.norm.canonical_brand} {c.valuated.norm.canonical_model}".strip(), "condition": c.valuated.norm.condition_grade, "asking_brl": c.valuated.norm.clean_price_brl, "market_brl": c.valuated.estimated_market_brl, "discount_pct": c.discount_pct, "rarity_score": c.rarity_score, "classification": c.classification}
                    for i, c in enumerate(approved)
                ]
                prompt = (
                    "Revise os candidatos aprovados abaixo. Rejeite falsos positivos óbvios (réplica explícita, preço simbólico, apenas acessório).\n"
                    "Para os mantidos, escreva uma justificativa objetiva em português (1-2 frases).\n"
                    f"Candidatos: {payload}\n"
                    'Retorne JSON: {"reviews": [{"idx": 0, "keep": true, "reasoning": "..."}]}'
                )
                resp = await gemini_service.generate_structured_json(
                    prompt, "Curador especialista em áudio usado no Brasil. Responda apenas JSON válido.", config, "curator", 0.15
                )
                if isinstance(resp, dict) and isinstance(resp.get("reviews"), list):
                    keep_map = {
                        r["idx"]: (bool(r.get("keep", True)), str(r.get("reasoning") or "").strip())
                        for r in resp["reviews"]
                        if isinstance(r.get("idx"), int) and 0 <= r["idx"] < len(approved)
                    }
                    refined: list[CuratedCandidate] = []
                    for i, c in enumerate(approved):
                        if i in keep_map:
                            keep, reason = keep_map[i]
                            if not keep:
                                continue
                            if reason:
                                if c.valuated.norm.condition_grade not in ("functional", "revisado") and not reason.startswith("⚠️"):
                                    reason = f"⚠️ Atenção: item para revisão/restauro. {reason}"
                                c.ai_reasoning = reason
                            c.evaluated_by = "gemini"
                        refined.append(c)
                    approved = refined
            except Exception:
                pass

        approved.sort(key=lambda c: (c.deal_score, c.discount_pct or 0, c.rarity_score), reverse=True)
        return approved


query_planner_agent = QueryPlannerAgent()
normalizer_agent = NormalizerAgent()
valuation_agent = ValuationAgent()
curator_agent = CuratorAgent()
