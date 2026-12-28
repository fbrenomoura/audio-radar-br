from __future__ import annotations

import os
import re
from typing import Any

import httpx

CALLMEBOT_ENDPOINT = "https://api.callmebot.com/whatsapp.php"


def normalize_phone(phone: str | None) -> str:
    if not phone:
        return ""
    digits = re.sub(r"\D+", "", str(phone))
    if not digits:
        return ""
    return f"+{digits}"


def _fmt_brl(value: float | None) -> str:
    if value is None:
        return "N/D"
    return f"R$ {value:,.0f}".replace(",", ".")


def format_deals_whatsapp_message(new_deals: list[dict[str, Any]], dashboard_url: str) -> str:
    lines: list[str] = [f"🎧 *Audio Radar BR* — {len(new_deals)} novo(s) achado(s)!\n"]

    for idx, d in enumerate(new_deals[:6], start=1):
        cls = d.get("classification", "BARGAIN")
        disc = d.get("discount_pct")
        rarity = d.get("rarity_score", 0)
        if cls == "BOTH":
            tag = f"⚡ *ACHADO ÉPICO*" + (f" (-{int(round(disc))}%)" if disc else "")
        elif cls == "BARGAIN":
            tag = "🔥 *BARGANHA*" + (f" (-{int(round(disc))}%)" if disc else "")
        else:
            tag = f"💎 *RARO ({rarity}/100)*"

        title = str(d.get("title") or "")[:95]
        asking = _fmt_brl(d.get("asking_price_brl"))
        market = _fmt_brl(d.get("estimated_market_brl"))
        source = d.get("source_name") or d.get("source_slug") or ""
        url = d.get("external_url") or ""
        lines.append(
            f"{idx}. {tag}\n"
            f"   {title}\n"
            f"   💰 {asking} (Mercado BR: ~{market}) · {source}\n"
            f"   🔗 {url}\n"
        )

    if len(new_deals) > 6:
        lines.append(f"... e mais {len(new_deals) - 6} achado(s) no painel.\n")

    if dashboard_url:
        lines.append(f"Painel completo: {dashboard_url}")

    return "\n".join(lines).strip()


def is_callmebot_configured() -> bool:
    return bool(
        normalize_phone(os.environ.get("WHATSAPP_PHONE"))
        and (os.environ.get("WHATSAPP_CALLMEBOT_KEY") or "").strip()
    )


async def send_callmebot_message(
    text: str,
    phone: str | None = None,
    apikey: str | None = None,
) -> dict[str, Any]:
    clean_phone = normalize_phone(phone if phone is not None else os.environ.get("WHATSAPP_PHONE"))
    clean_key = (apikey if apikey is not None else os.environ.get("WHATSAPP_CALLMEBOT_KEY") or "").strip()
    if not clean_phone or not clean_key:
        raise RuntimeError(
            "Secrets WHATSAPP_PHONE e WHATSAPP_CALLMEBOT_KEY não estão configurados no GitHub."
        )

    candidates = [clean_phone]
    # Brazilian WhatsApp accounts often omit the extra 9 prefix (e.g. +55DDXXXXXXXX)
    if re.fullmatch(r"\+55\d{2}9\d{8}", clean_phone):
        candidates.append(f"{clean_phone[:5]}{clean_phone[6:]}")

    last_err = ""
    async with httpx.AsyncClient(timeout=25.0) as client:
        for candidate in candidates:
            resp = await client.get(
                CALLMEBOT_ENDPOINT,
                params={"phone": candidate, "text": text, "apikey": clean_key},
            )
            body = (resp.text or "").strip()
            clean_body = re.sub(r"<[^>]+>", " ", body)
            clean_body = re.sub(r"\s+", " ", clean_body).strip()
            if clean_key:
                clean_body = clean_body.replace(clean_key, "***")
            clean_body = clean_body.replace(candidate, "***").replace(candidate.lstrip("+"), "***")
            tail = clean_body[-320:]
            low = clean_body.lower()

            if not (200 <= resp.status_code < 300):
                last_err = f"CallMeBot retornou HTTP {resp.status_code}: {tail}"
                continue

            if any(
                err in low
                for err in (
                    "apikey is invalid",
                    "invalid api",
                    "apikey not found",
                    "not allowed",
                    "failed to send",
                    "can not send",
                )
            ) and "message queued" not in low:
                last_err = f"CallMeBot recusou o envio: {tail}"
                continue

            return {"ok": True, "status_code": resp.status_code, "response": tail}

    raise RuntimeError(last_err or "Falha desconhecida ao enviar via CallMeBot.")


async def send_test_whatsapp(dashboard_url: str) -> dict[str, Any]:
    msg = (
        "✅ *Audio Radar BR — Teste de Alerta WhatsApp*\n\n"
        "Sua integração gratuita com o CallMeBot está funcionando perfeitamente! "
        "Sempre que a varredura diária ou manual encontrar uma barganha relevante ou item raro, "
        "você receberá um alerta aqui.\n\n"
        f"Painel: {dashboard_url}"
    )
    return await send_callmebot_message(msg)
