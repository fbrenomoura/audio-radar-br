from __future__ import annotations

import argparse
import asyncio
import hashlib
import json
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from scanner.agents import curator_agent, normalizer_agent, query_planner_agent, valuation_agent
from scanner.base import ChallengeRequiredError, RawListing
from scanner.benchmarks import build_default_config
from scanner.collectors import COLLECTOR_DISPATCH, parse_manual_text_listings
from scanner.whatsapp_notify import (
    format_deals_whatsapp_message,
    is_callmebot_configured,
    send_callmebot_message,
    send_test_whatsapp,
)

REPO_ROOT = Path(__file__).resolve().parent.parent
STATE_DIR = REPO_ROOT / "state"
DEFAULT_DASHBOARD_URL = os.environ.get("DASHBOARD_URL", "https://fbrenomoura.github.io/audio-radar-br/")


def _load_json(path: Path, default: Any) -> Any:
    if not path.exists():
        return default
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return default


def _save_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


async def run_pipeline(mode: str, import_text: str, source_filter: str) -> dict[str, Any]:
    if mode == "test_whatsapp":
        res = await send_test_whatsapp(DEFAULT_DASHBOARD_URL)
        print(f"WhatsApp de teste enviado: {res}")
        return res

    config = _load_json(STATE_DIR / "config.json", build_default_config())
    deals: list[dict[str, Any]] = _load_json(STATE_DIR / "deals.json", [])
    runs: list[dict[str, Any]] = _load_json(STATE_DIR / "runs.json", [])
    seen_map: dict[str, dict[str, Any]] = _load_json(STATE_DIR / "seen.json", {})
    price_history: dict[str, list[float]] = _load_json(STATE_DIR / "price_history.json", {})

    started_at = datetime.now(timezone.utc).isoformat()
    active_niches = [n for n in config.get("sub_niches", []) if n.get("enabled", True)] or config.get("sub_niches", [])
    plan = await query_planner_agent.plan(config, active_niches)

    raw_listings: list[RawListing] = []
    sources_summary: dict[str, Any] = {}
    max_per_source = int(config.get("max_items_per_source", 25))

    if mode == "import_text":
        text_payload = import_text or os.environ.get("IMPORT_TEXT_INPUT", "")
        raw_listings = parse_manual_text_listings(text_payload)
        sources_summary["manual_import"] = {"status": "ok", "items": len(raw_listings)}
    else:
        filter_set = {s.strip() for s in (source_filter or os.environ.get("SOURCE_FILTER_INPUT", "")).split(",") if s.strip()}
        enabled_sources = [
            s for s in config.get("sources", [])
            if s.get("enabled", False) and (not filter_set or s["slug"] in filter_set)
        ]
        sem = asyncio.Semaphore(3)

        async def _collect_one(src: dict[str, Any]) -> None:
            async with sem:
                fn = COLLECTOR_DISPATCH.get(src.get("collector_type", ""))
                if not fn:
                    return
                q_list = plan.specialized_queries if src.get("collector_type") == "store_html" else plan.marketplace_queries
                try:
                    items = await fn(src, q_list, max_per_source)
                    raw_listings.extend(items)
                    src["last_scanned_at"] = datetime.now(timezone.utc).isoformat()
                    src["last_items_found"] = len(items)
                    src["last_error"] = None
                    if src.get("requires_auth") and src.get("auth_status") == "challenge_or_login_required":
                        src["auth_status"] = "authenticated"
                    sources_summary[src["slug"]] = {"status": "ok", "items": len(items)}
                except ChallengeRequiredError as ch:
                    src["last_scanned_at"] = datetime.now(timezone.utc).isoformat()
                    src["last_items_found"] = 0
                    src["auth_status"] = "challenge_or_login_required"
                    src["last_error"] = ch.reason
                    sources_summary[src["slug"]] = {"status": "challenge_or_login_required", "error": ch.reason}
                    print(f"[AVISO LOGIN/VERIF] {src['name']}: {ch.reason}")
                except Exception as exc:
                    err = str(exc)[:280]
                    src["last_scanned_at"] = datetime.now(timezone.utc).isoformat()
                    src["last_error"] = err
                    sources_summary[src["slug"]] = {"status": "error", "error": err}
                    print(f"[ERRO] {src['name']}: {err}")

        await asyncio.gather(*[_collect_one(s) for s in enabled_sources])

    normalized, unique_new = await normalizer_agent.normalize(
        raw_listings=raw_listings,
        config=config,
        niches=active_niches,
        blocked_terms=plan.blocked_terms,
        watchlist_terms=plan.watchlist_terms,
        seen_map=seen_map,
        ignore_seen=(mode == "import_text"),
    )
    valuated = await valuation_agent.valuate(normalized, config, price_history, record_history=True)
    curated = await curator_agent.curate(valuated, config, watchlist_terms=plan.watchlist_terms)

    now_iso = datetime.now(timezone.utc).isoformat()
    for n in normalized:
        seen_map[n.dedup_hash] = {"price_brl": n.clean_price_brl, "seen_at": now_iso}
    # Cap seen.json at 5000 most recent entries to keep Git repo lightweight
    if len(seen_map) > 5000:
        sorted_items = sorted(seen_map.items(), key=lambda kv: kv[1].get("seen_at", ""), reverse=True)[:5000]
        seen_map = dict(sorted_items)

    existing_urls = {d.get("external_url") for d in deals}
    new_deal_dicts: list[dict[str, Any]] = []
    bargains_count = 0
    rare_count = 0
    for c in curated:
        v = c.valuated
        n = v.norm
        r = n.raw
        if c.classification in ("BARGAIN", "BOTH"):
            bargains_count += 1
        if c.classification in ("RARE", "BOTH"):
            rare_count += 1
        if r.url in existing_urls:
            continue
        deal_id = hashlib.sha256(f"{r.url}:{now_iso}".encode()).hexdigest()[:14]
        record = {
            "id": deal_id,
            "source_slug": r.source_slug,
            "source_name": r.source_name,
            "sub_niche_slug": n.sub_niche_slug,
            "title": r.title,
            "external_url": r.url,
            "image_url": r.image_url,
            "location": r.location,
            "canonical_brand": n.canonical_brand,
            "canonical_model": n.canonical_model,
            "condition_grade": n.condition_grade,
            "asking_price_brl": n.clean_price_brl or 0.0,
            "estimated_market_brl": v.estimated_market_brl,
            "discount_pct": c.discount_pct,
            "classification": c.classification,
            "deal_score": c.deal_score,
            "rarity_score": c.rarity_score,
            "ai_reasoning": c.ai_reasoning,
            "price_confidence": v.price_confidence,
            "evaluated_by": c.evaluated_by,
            "price_dropped": n.price_dropped,
            "created_at": now_iso,
        }
        new_deal_dicts.append(record)
        existing_urls.add(r.url)

    deals = (new_deal_dicts + deals)[:300]

    whatsapp_sent = False
    whatsapp_error: str | None = None
    min_wa_score = int(config.get("whatsapp_min_score", 0))
    notify_candidates = [d for d in new_deal_dicts if int(d.get("deal_score", 0)) >= min_wa_score]
    if notify_candidates and config.get("whatsapp_enabled", True) and is_callmebot_configured():
        try:
            msg = format_deals_whatsapp_message(notify_candidates, DEFAULT_DASHBOARD_URL)
            await send_callmebot_message(msg)
            whatsapp_sent = True
            print(f"Alerta WhatsApp enviado ({len(notify_candidates)} achado(s)).")
        except Exception as exc:
            whatsapp_error = str(exc)[:240]
            print(f"[AVISO WHATSAPP] {whatsapp_error}")

    run_summary = {
        "id": hashlib.md5(started_at.encode()).hexdigest()[:10],
        "trigger": "import_text" if mode == "import_text" else os.environ.get("GITHUB_EVENT_NAME", "manual"),
        "status": "completed",
        "started_at": started_at,
        "finished_at": now_iso,
        "total_collected": len(raw_listings),
        "total_unique_new": unique_new,
        "total_evaluated": len(valuated),
        "total_approved": len(new_deal_dicts),
        "bargains_count": bargains_count,
        "rare_count": rare_count,
        "whatsapp_sent": whatsapp_sent,
        "whatsapp_error": whatsapp_error,
        "sources_summary": sources_summary,
    }
    runs = ([run_summary] + runs)[:50]

    _save_json(STATE_DIR / "config.json", config)
    _save_json(STATE_DIR / "deals.json", deals)
    _save_json(STATE_DIR / "runs.json", runs)
    _save_json(STATE_DIR / "seen.json", seen_map)
    _save_json(STATE_DIR / "price_history.json", price_history)

    print(json.dumps(run_summary, ensure_ascii=False))
    return run_summary


def main() -> None:
    parser = argparse.ArgumentParser(description="Audio Radar BR — Serverless Scanner")
    parser.add_argument("--mode", choices=["full_scan", "test_whatsapp", "import_text"], default="full_scan")
    parser.add_argument("--import-text", default="")
    parser.add_argument("--source-filter", default="")
    args = parser.parse_args()
    asyncio.run(run_pipeline(args.mode, args.import_text, args.source_filter))


if __name__ == "__main__":
    main()
