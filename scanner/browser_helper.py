from __future__ import annotations

import json
import os
from contextlib import asynccontextmanager
from typing import Any, AsyncIterator


def normalize_cookie_editor_cookies(raw_json: str) -> list[dict[str, Any]]:
    """
    Converts Cookie-Editor JSON exports (either a dict mapping domain -> list
    or a flat list of cookie objects) into valid Playwright cookie dicts.
    """
    if not raw_json or not raw_json.strip():
        return []
    try:
        parsed = json.loads(raw_json)
    except Exception:
        return []

    raw_list: list[dict[str, Any]] = []
    if isinstance(parsed, dict):
        for val in parsed.values():
            if isinstance(val, list):
                raw_list.extend(x for x in val if isinstance(x, dict))
    elif isinstance(parsed, list):
        raw_list.extend(x for x in parsed if isinstance(x, dict))

    normalized: list[dict[str, Any]] = []
    for c in raw_list:
        name = str(c.get("name") or "").strip()
        value = str(c.get("value") if c.get("value") is not None else "")
        domain = str(c.get("domain") or "").strip()
        if not name or not domain:
            continue

        raw_same_site = str(c.get("sameSite") or "").strip().lower()
        if raw_same_site in ("no_restriction", "none"):
            same_site = "None"
        elif raw_same_site == "strict":
            same_site = "Strict"
        else:
            same_site = "Lax"

        cookie: dict[str, Any] = {
            "name": name,
            "value": value,
            "domain": domain,
            "path": str(c.get("path") or "/"),
            "secure": bool(c.get("secure", same_site == "None")),
            "httpOnly": bool(c.get("httpOnly", False)),
            "sameSite": same_site,
        }
        exp = c.get("expirationDate", c.get("expires"))
        if isinstance(exp, (int, float)) and exp > 0:
            cookie["expires"] = float(exp)
        normalized.append(cookie)

    return normalized


@asynccontextmanager
async def playwright_cookie_context() -> AsyncIterator[Any]:
    """Yields a headless Chromium context preloaded with BROWSER_COOKIES_JSON Secret."""
    from playwright.async_api import async_playwright

    pw = await async_playwright().start()
    browser = None
    context = None
    try:
        browser = await pw.chromium.launch(
            headless=True,
            args=["--no-sandbox", "--disable-dev-shm-usage"],
        )
        context = await browser.new_context(
            locale="pt-BR",
            timezone_id="America/Sao_Paulo",
            viewport={"width": 1280, "height": 800},
            user_agent=(
                "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
                "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
            ),
        )
        cookie_envs = [
            "BROWSER_COOKIES_JSON",
            "COOKIES_OLX_JSON",
            "COOKIES_FACEBOOK_JSON",
            "COOKIES_MERCADOLIVRE_JSON",
        ]
        cookies: list[dict[str, Any]] = []
        for env_name in cookie_envs:
            cookies.extend(normalize_cookie_editor_cookies(os.environ.get(env_name, "")))
        if cookies:
            try:
                await context.add_cookies(cookies)
            except Exception:
                # Add individually so one malformed cookie doesn't drop all others
                for single in cookies:
                    try:
                        await context.add_cookies([single])
                    except Exception:
                        continue
        yield context
    finally:
        if context is not None:
            try:
                await context.close()
            except Exception:
                pass
        if browser is not None:
            try:
                await browser.close()
            except Exception:
                pass
        try:
            await pw.stop()
        except Exception:
            pass
