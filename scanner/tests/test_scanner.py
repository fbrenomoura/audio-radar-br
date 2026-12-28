from __future__ import annotations

import json
import os
from pathlib import Path

import pytest

from scanner.agents import curator_agent, normalizer_agent, valuation_agent
from scanner.base import ChallengeRequiredError, RawListing, detect_access_challenge, parse_brl_price
from scanner.benchmarks import build_default_config
from scanner.browser_helper import normalize_cookie_editor_cookies
from scanner.whatsapp_notify import format_deals_whatsapp_message, normalize_phone

REPO_ROOT = Path(__file__).resolve().parent.parent.parent


def test_zero_mocked_initial_state():
    deals = json.loads((REPO_ROOT / "state" / "deals.json").read_text(encoding="utf-8"))
    runs = json.loads((REPO_ROOT / "state" / "runs.json").read_text(encoding="utf-8"))
    assert deals == []
    assert runs == []


def test_brl_price_parser():
    assert parse_brl_price("R$ 1.850,00") == 1850.0
    assert parse_brl_price("12x de R$ 150,00 ou R$ 1.650 à vista") == 1650.0
    assert parse_brl_price("consultar") is None


def test_anti_challenge_compliance():
    with pytest.raises(ChallengeRequiredError):
        detect_access_challenge(403, "https://www.olx.com.br", "Forbidden", "OLX")
    with pytest.raises(ChallengeRequiredError):
        detect_access_challenge(200, "https://www.facebook.com", "<div class='cf-turnstile'>", "Facebook")
    with pytest.raises(ChallengeRequiredError):
        detect_access_challenge(200, "https://conta.olx.com.br/acesso", "login", "OLX")


def test_cookie_editor_normalization():
    raw = json.dumps({
        "olx.com.br": [
            {
                "name": "session_id",
                "value": "abc123",
                "domain": ".olx.com.br",
                "path": "/",
                "secure": True,
                "httpOnly": True,
                "sameSite": "no_restriction",
                "expirationDate": 1893456000,
            }
        ]
    })
    out = normalize_cookie_editor_cookies(raw)
    assert len(out) == 1
    assert out[0]["sameSite"] == "None"
    assert out[0]["expires"] == 1893456000.0


def test_callmebot_whatsapp_formatting():
    assert normalize_phone("+55 (11) 99999-8888") == "+5511999998888"
    msg = format_deals_whatsapp_message(
        [
            {
                "classification": "BARGAIN",
                "discount_pct": 41.0,
                "rarity_score": 40,
                "title": "Sennheiser HD600 na caixa",
                "asking_price_brl": 1150,
                "estimated_market_brl": 1950,
                "source_name": "OLX Brasil",
                "external_url": "https://olx.com.br/exemplo",
            }
        ],
        "https://fbrenomoura.github.io/audio-radar-br/",
    )
    assert "BARGANHA" in msg
    assert "-41%" in msg
    assert "https://fbrenomoura.github.io/audio-radar-br/" in msg


@pytest.mark.asyncio
async def test_multiagent_curation_rules_offline(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    cfg = build_default_config()
    raw = [
        RawListing("olx", "OLX", "1", "Sennheiser HD600 impecável", "https://ex/hd600", 1150.0),
        RawListing("audiovintagebrasil", "AVB", "2", "Sansui AU-717 Dual Mono Revisado", "https://ex/sansui", 6600.0),
        RawListing("ml", "ML", "3", "Beyerdynamic DT 770 Pro", "https://ex/dt770", 940.0),
        RawListing("shopee", "Shopee", "4", "Almofada Earpad para HD600", "https://ex/earpad", 89.0),
        RawListing("olx", "OLX", "5", "Denon AVR-X3700H", "https://ex/denon", 1.0),
        RawListing("enjoei", "Enjoei", "6", "Focusrite Scarlett 2i2 sucata não liga", "https://ex/scarlett", 180.0),
    ]
    norm, count = await normalizer_agent.normalize(raw, cfg, cfg["sub_niches"], cfg["global_blocked_terms"], [], {})
    assert count == 5  # earpad blocked
    val = await valuation_agent.valuate(norm, cfg, {}, record_history=False)
    cur = await curator_agent.curate(val, cfg)
    titles = [c.valuated.norm.raw.title for c in cur]
    assert "Sennheiser HD600 impecável" in titles
    assert "Sansui AU-717 Dual Mono Revisado" in titles
    assert not any("DT 770" in t or "Almofada" in t or "Denon" in t or "Scarlett" in t for t in titles)
