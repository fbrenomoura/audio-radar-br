from __future__ import annotations

import asyncio
import hashlib
import json
import os
import re
from datetime import datetime, timedelta, timezone
from urllib.parse import quote_plus, urljoin

import httpx
from bs4 import BeautifulSoup

from scanner.base import (
    DEFAULT_HEADERS,
    ChallengeRequiredError,
    RawListing,
    detect_access_challenge,
    parse_brl_price,
)
from scanner.browser_helper import playwright_cookie_context

USD_TO_BRL = float(os.environ.get("USD_TO_BRL", "5.80"))

SALE_RE = re.compile(r"\b(vendo|venda|\[venda\]|classificados?|desapego|anunciando|R\$)\b", re.IGNORECASE)
AUDIO_THREAD_HINT = re.compile(
    r"(fone|headphone|iem|dac|amp|amplificador|receiver|caixa|monitor|microfone|mic|shure|"
    r"sennheiser|hifiman|moondrop|fiio|topping|yamaha|denon|marantz|sansui|gradiente|"
    r"toca[- ]disco|vinil|interface|focusrite|apollo|rme|neumann|akg|beyerdynamic|focal|"
    r"kef|klipsch|b&w|svs|subwoofer|synth|sintetizador|roland|korg|moog|mesa de som|audio)",
    re.IGNORECASE,
)

STORE_CATALOG_PATHS: dict[str, list[str]] = {
    "meuhifi": ["/"],
    "hificlub": ["/categoria-produto/vintage/", "/categoria-produto/seminovos/", "/"],
    "soulsound": ["/usados-e-semi-novos/", "/"],
    "kwhifi": ["/seminovos/", "/"],
    "bestcable": ["/equipamentos-vintage/", "/"],
    "audiovintagebrasil": ["/"],
    "retroaudiolab": ["/"],
    "genova": ["/"],
    "musicbid": ["/anuncios/", "/"],
    "mercadodoaudio": ["/"],
    "seegma": ["/seminovos/", "/"],
    "classickeyboards": ["/seminovos/", "/"],
    "digittal": ["/outlet/", "/usados/", "/"],
    "inovamusic": ["/usados/", "/"],
    "eletrolegal": ["/usados/", "/"],
}


def _safe_price(val: float | None) -> float | None:
    if val is None or val <= 0 or val >= 1_000_000:
        return None
    return val


async def collect_mercadolivre(source: dict, queries: list[str], max_items: int = 25) -> list[RawListing]:
    token = (os.environ.get("ML_ACCESS_TOKEN") or "").strip()
    headers = {"Accept": "application/json", **DEFAULT_HEADERS}
    if token:
        headers["Authorization"] = f"Bearer {token}"

    results: list[RawListing] = []
    seen_ids: set[str] = set()
    api_blocked = False

    async with httpx.AsyncClient(timeout=18.0, follow_redirects=True, headers=headers) as client:
        for query in queries[:4]:
            if len(results) >= max_items:
                break
            url = f"https://api.mercadolibre.com/sites/MLB/search?q={quote_plus(query)}&condition=used&limit=20"
            try:
                resp = await client.get(url)
                if resp.status_code in (401, 403):
                    api_blocked = True
                    break
                if resp.status_code != 200:
                    continue
                for item in resp.json().get("results", []):
                    ext_id = str(item.get("id") or "")
                    if not ext_id or ext_id in seen_ids:
                        continue
                    if str(item.get("condition") or "").lower() != "used":
                        continue
                    title_txt = (item.get("title") or "").strip()
                    if re.search(r"\b(lacrado|produto novo|novo na caixa|novo com nf)\b", title_txt, re.IGNORECASE):
                        continue
                    seen_ids.add(ext_id)
                    price = float(item["price"]) if item.get("price") is not None else None
                    addr = item.get("address") or {}
                    loc = " - ".join(p for p in [addr.get("city_name"), addr.get("state_name")] if p)
                    results.append(
                        RawListing(
                            source_slug=source["slug"],
                            source_name=source["name"],
                            external_id=ext_id,
                            title=title_txt,
                            url=item.get("permalink") or "",
                            price_brl=price,
                            raw_price_text=f"R$ {price:,.2f}" if price else "",
                            image_url=(item.get("thumbnail") or "").replace("http://", "https://") or None,
                            location=loc or None,
                            seller_name=(item.get("seller") or {}).get("nickname"),
                            description_snippet=query,
                        )
                    )
                    if len(results) >= max_items:
                        break
            except Exception:
                continue
            await asyncio.sleep(0.35)

    if not api_blocked:
        return results

    async with playwright_cookie_context() as context:
        page = await context.new_page()
        for query in queries[:3]:
            if len(results) >= max_items:
                break
            search_url = f"https://lista.mercadolivre.com.br/{quote_plus(query)}_ITEM*CONDITION_2230581_NoIndex_True"
            resp = await page.goto(search_url, wait_until="domcontentloaded", timeout=25000)
            status = resp.status if resp else None
            html = await page.content()
            detect_access_challenge(status, page.url, html, source["name"], source.get("login_url", ""))

            soup = BeautifulSoup(html, "lxml")
            cards = soup.select("li.ui-search-layout__item, div.ui-search-result__wrapper, div.poly-card")
            for idx, card in enumerate(cards):
                link_el = card.select_one("a.poly-component__title, a.ui-search-link, a[href*='mercadolivre.com.br']")
                if not link_el:
                    continue
                href = link_el.get("href") or ""
                title = link_el.get_text(" ", strip=True)
                if len(title) < 5:
                    continue
                card_text = card.get_text(" ", strip=True)
                if re.search(r"\b(lacrado|produto novo com nf|novo na caixa)\b", title, re.IGNORECASE):
                    continue
                if re.search(r"\bnovo\s*\|", card_text, re.IGNORECASE) or re.search(r"condi[çc][ãa]o:\s*novo", card_text, re.IGNORECASE):
                    continue
                price_el = card.select_one(".andes-money-amount__fraction, .poly-price__current")
                price_brl = parse_brl_price(price_el.get_text(" ", strip=True) if price_el else "")
                img_el = card.select_one("img")
                img_url = (img_el.get("data-src") or img_el.get("src")) if img_el else None
                ext_id = href.split("MLB")[-1].split("-")[0] if "MLB" in href else f"ml_{idx}_{hash(title)}"
                if ext_id in seen_ids:
                    continue
                seen_ids.add(ext_id)
                results.append(
                    RawListing(
                        source_slug=source["slug"],
                        source_name=source["name"],
                        external_id=str(ext_id),
                        title=title,
                        url=href,
                        price_brl=price_brl,
                        raw_price_text=price_el.get_text(" ", strip=True) if price_el else "",
                        image_url=img_url,
                        description_snippet=query,
                    )
                )
                if len(results) >= max_items:
                    break
            await asyncio.sleep(0.8)

    return results


async def collect_reverb(source: dict, queries: list[str], max_items: int = 25) -> list[RawListing]:
    token = (os.environ.get("REVERB_API_TOKEN") or "").strip()
    headers = {"Accept": "application/hal+json", "Accept-Version": "3.0", "User-Agent": DEFAULT_HEADERS["User-Agent"]}
    if token:
        headers["Authorization"] = f"Bearer {token}"

    results: list[RawListing] = []
    seen_ids: set[str] = set()
    async with httpx.AsyncClient(timeout=18.0, follow_redirects=True, headers=headers) as client:
        for query in queries[:4]:
            if len(results) >= max_items:
                break
            url = f"https://api.reverb.com/api/listings/all?query={quote_plus(query)}&item_region=BR&per_page=15"
            resp = await client.get(url)
            if resp.status_code in (401, 403, 429):
                detect_access_challenge(resp.status_code, str(resp.url), resp.text[:4000], source["name"])
            if resp.status_code != 200:
                continue
            for item in resp.json().get("listings", []):
                ext_id = str(item.get("id") or "")
                if not ext_id or ext_id in seen_ids:
                    continue
                seen_ids.add(ext_id)
                price_obj = item.get("price") or {}
                amt_raw = price_obj.get("amount")
                curr = (price_obj.get("currency") or "BRL").upper()
                price_brl = None
                if amt_raw is not None:
                    try:
                        amt = float(amt_raw)
                        price_brl = amt if curr == "BRL" else round(amt * USD_TO_BRL, 2)
                    except ValueError:
                        price_brl = None
                links = item.get("_links") or {}
                web_url = (links.get("web") or {}).get("href") or source["base_url"]
                photos = item.get("photos") or []
                img = ((photos[0].get("_links") or {}).get("large_crop") or {}).get("href") if photos else None
                shop = item.get("shop") or {}
                results.append(
                    RawListing(
                        source_slug=source["slug"],
                        source_name=source["name"],
                        external_id=ext_id,
                        title=(item.get("title") or "").strip(),
                        url=web_url,
                        price_brl=price_brl,
                        raw_price_text=price_obj.get("display") or "",
                        image_url=img,
                        location=shop.get("name") or "Brasil",
                        seller_name=shop.get("name"),
                        description_snippet=(item.get("description") or "")[:240],
                    )
                )
                if len(results) >= max_items:
                    break
            await asyncio.sleep(0.35)
    return results


async def collect_reddit(source: dict, _queries: list[str], max_items: int = 25) -> list[RawListing]:
    token = (os.environ.get("REDDIT_ACCESS_TOKEN") or "").strip()
    headers = {"User-Agent": "AudioRadarBR/2.0 (personal used audio tracker)"}
    endpoints = [
        "https://www.reddit.com/r/audiofiliabrasil/new.json?limit=40",
        "https://www.reddit.com/r/audiofiliabrasil/search.json?q=venda+OR+vendo+OR+classificados+OR+desapego&restrict_sr=on&sort=new&limit=30",
    ]
    if token:
        headers["Authorization"] = f"Bearer {token}"
        endpoints = [u.replace("https://www.reddit.com", "https://oauth.reddit.com") for u in endpoints]

    results: list[RawListing] = []
    seen_ids: set[str] = set()
    async with httpx.AsyncClient(timeout=18.0, follow_redirects=True, headers=headers) as client:
        for url in endpoints:
            resp = await client.get(url)
            if resp.status_code in (401, 403, 429):
                detect_access_challenge(resp.status_code, str(resp.url), resp.text[:4000], source["name"])
            if resp.status_code != 200:
                continue
            for child in (resp.json().get("data") or {}).get("children", []):
                post = child.get("data") or {}
                ext_id = str(post.get("id") or "")
                if not ext_id or ext_id in seen_ids:
                    continue
                title = (post.get("title") or "").strip()
                body = (post.get("selftext") or "").strip()
                combined = f"{title}\n{body}"
                if not SALE_RE.search(combined):
                    continue
                seen_ids.add(ext_id)
                price_brl = parse_brl_price(combined)
                thumb = post.get("thumbnail") or ""
                results.append(
                    RawListing(
                        source_slug=source["slug"],
                        source_name=source["name"],
                        external_id=ext_id,
                        title=title,
                        url=f"https://www.reddit.com{post.get('permalink', '')}",
                        price_brl=price_brl,
                        raw_price_text=f"R$ {price_brl:,.2f}" if price_brl else "",
                        image_url=thumb if thumb.startswith("http") else None,
                        seller_name=f"u/{post.get('author', '')}" if post.get("author") else None,
                        description_snippet=body[:320],
                    )
                )
                if len(results) >= max_items:
                    break
    return results


async def collect_telegram(source: dict, _queries: list[str], max_items: int = 30) -> list[RawListing]:
    api_id = (os.environ.get("TELEGRAM_API_ID") or "").strip()
    api_hash = (os.environ.get("TELEGRAM_API_HASH") or "").strip()
    session_str = (os.environ.get("TELEGRAM_SESSION") or "").strip()
    if not (api_id and api_hash and session_str):
        raise ChallengeRequiredError(
            source["name"],
            "Telegram não configurado. Adicione TELEGRAM_API_ID, TELEGRAM_API_HASH e TELEGRAM_SESSION em Configurações.",
        )
    targets = [t.strip() for t in (source.get("custom_targets") or []) if t and t.strip()]
    if not targets:
        return []

    from telethon import TelegramClient
    from telethon.sessions import StringSession

    cutoff = datetime.now(timezone.utc) - timedelta(days=7)
    results: list[RawListing] = []
    client = TelegramClient(StringSession(session_str), int(api_id), api_hash)
    try:
        await client.connect()
        if not await client.is_user_authorized():
            raise ChallengeRequiredError(source["name"], "Sessão do Telegram expirou.")
        for target in targets[:8]:
            if len(results) >= max_items:
                break
            try:
                entity = await client.get_entity(target)
                username = getattr(entity, "username", None)
                entity_title = getattr(entity, "title", None) or target
                async for msg in client.iter_messages(entity, limit=60):
                    if msg.date and msg.date < cutoff:
                        break
                    text = (msg.text or "").strip()
                    if len(text) < 12 or not SALE_RE.search(text):
                        continue
                    price_brl = parse_brl_price(text)
                    results.append(
                        RawListing(
                            source_slug=source["slug"],
                            source_name=f"Telegram ({entity_title})",
                            external_id=f"{username or target}_{msg.id}",
                            title=text.splitlines()[0][:140],
                            url=f"https://t.me/{username}/{msg.id}" if username else "https://web.telegram.org",
                            price_brl=price_brl,
                            raw_price_text=f"R$ {price_brl:,.2f}" if price_brl else "",
                            description_snippet=text[:350],
                        )
                    )
                    if len(results) >= max_items:
                        break
            except Exception:
                continue
    finally:
        try:
            await client.disconnect()
        except Exception:
            pass
    return results


def _extract_json_ld(soup: BeautifulSoup, source: dict, page_url: str) -> list[RawListing]:
    items: list[RawListing] = []
    for script in soup.find_all("script", type="application/ld+json"):
        raw = script.string or ""
        if not raw.strip():
            continue
        try:
            data = json.loads(raw)
        except Exception:
            continue
        nodes = data if isinstance(data, list) else [data]
        expanded = []
        for n in nodes:
            if isinstance(n, dict) and isinstance(n.get("@graph"), list):
                expanded.extend(n["@graph"])
            else:
                expanded.append(n)
        for node in expanded:
            if not isinstance(node, dict) or "product" not in str(node.get("@type") or "").lower():
                continue
            name = str(node.get("name") or "").strip()
            if not name:
                continue
            offers = node.get("offers") or {}
            if isinstance(offers, list):
                offers = offers[0] if offers else {}
            price_val = None
            raw_price = ""
            if isinstance(offers, dict):
                p = offers.get("price") or offers.get("lowPrice")
                if p is not None:
                    raw_price = str(p)
                    try:
                        price_val = float(str(p).replace(",", "."))
                    except ValueError:
                        price_val = parse_brl_price(raw_price)
                url = offers.get("url") or node.get("url") or page_url
            else:
                url = node.get("url") or page_url
            img = node.get("image")
            if isinstance(img, list):
                img = img[0] if img else None
            elif isinstance(img, dict):
                img = img.get("url")
            items.append(
                RawListing(
                    source_slug=source["slug"],
                    source_name=source["name"],
                    external_id=str(node.get("sku") or url),
                    title=name,
                    url=urljoin(page_url, str(url)),
                    price_brl=_safe_price(price_val),
                    raw_price_text=raw_price,
                    image_url=str(img) if img else None,
                    description_snippet=str(node.get("description") or "")[:200],
                )
            )
    return items


def _extract_product_cards(soup: BeautifulSoup, source: dict, page_url: str) -> list[RawListing]:
    items: list[RawListing] = []
    selectors = [
        "li.product", "div.product", "div.js-item-product", "article.product-card",
        "div.product-item", "div.item-product", "div.showcase-item", "div.card-produto",
        "div[class*='product-card']", "div[class*='produto']",
    ]
    cards = []
    for sel in selectors:
        found = soup.select(sel)
        if len(found) >= 2:
            cards = found
            break
    if not cards:
        for a in soup.find_all("a", href=True):
            txt = a.get_text(" ", strip=True)
            if "R$" in txt and 12 <= len(txt) <= 220:
                cards.append(a)

    for idx, card in enumerate(cards[:40]):
        if card.name == "a":
            link_el = card
            text_blob = card.get_text(" ", strip=True)
            title = re.sub(r"R\$\s*[\d.,]+.*", "", text_blob).strip(" -|·:")
        else:
            link_el = card.select_one("a[href]")
            if not link_el:
                continue
            title_el = card.select_one(
                "h2, h3, h4, .woocommerce-loop-product__title, .js-item-name, .product-name, .nome-produto, [class*='title']"
            )
            title = (title_el.get_text(" ", strip=True) if title_el else link_el.get_text(" ", strip=True)).strip()
            text_blob = card.get_text(" ", strip=True)

        href = link_el.get("href") or ""
        if not href or href.startswith(("#", "javascript:", "mailto:", "tel:")) or not (5 <= len(title) <= 220):
            continue
        price_el = None if card.name == "a" else card.select_one(".price .amount, .js-price-display, .price, [class*='price'], [class*='preco']")
        price_text = price_el.get_text(" ", strip=True) if price_el else text_blob
        img_el = card.select_one("img")
        raw_img = (img_el.get("data-src") or img_el.get("src") or "") if img_el else ""
        img_url = urljoin(page_url, raw_img) if raw_img and not raw_img.startswith("data:") else None
        full_url = urljoin(page_url, href)
        items.append(
            RawListing(
                source_slug=source["slug"],
                source_name=source["name"],
                external_id=f"{source['slug']}_{idx}_{hash(full_url)}",
                title=title,
                url=full_url,
                price_brl=parse_brl_price(price_text),
                raw_price_text=price_text[:60],
                image_url=img_url,
            )
        )
    return items


async def collect_specialized_store(source: dict, queries: list[str], max_items: int = 25) -> list[RawListing]:
    results: list[RawListing] = []
    seen_urls: set[str] = set()
    targets = [c.strip() for c in (source.get("custom_targets") or []) if c.strip().startswith("http")]
    if not targets:
        base = source["base_url"].rstrip("/")
        for p in STORE_CATALOG_PATHS.get(source["slug"], ["/"]):
            targets.append(urljoin(base + "/", p.lstrip("/")))
        if queries:
            targets.append(f"{base}/?s={quote_plus(queries[0])}&post_type=product")

    async with httpx.AsyncClient(timeout=18.0, follow_redirects=True, headers=DEFAULT_HEADERS) as client:
        for url in targets[:3]:
            if len(results) >= max_items:
                break
            try:
                resp = await client.get(url)
            except Exception:
                continue
            if resp.status_code in (401, 403, 429):
                detect_access_challenge(resp.status_code, str(resp.url), resp.text[:5000], source["name"])
            if resp.status_code != 200:
                continue
            detect_access_challenge(resp.status_code, str(resp.url), resp.text, source["name"])
            soup = BeautifulSoup(resp.text, "lxml")
            for item in _extract_json_ld(soup, source, str(resp.url)) + _extract_product_cards(soup, source, str(resp.url)):
                if item.url in seen_urls:
                    continue
                seen_urls.add(item.url)
                results.append(item)
                if len(results) >= max_items:
                    break
    return results


async def collect_forum(source: dict, _queries: list[str], max_items: int = 25) -> list[RawListing]:
    results: list[RawListing] = []
    seen_urls: set[str] = set()
    async with httpx.AsyncClient(timeout=18.0, follow_redirects=True, headers=DEFAULT_HEADERS) as client:
        resp = await client.get(source["base_url"])
        if resp.status_code in (401, 403, 429):
            detect_access_challenge(resp.status_code, str(resp.url), resp.text[:5000], source["name"])
        if resp.status_code != 200:
            return results
        detect_access_challenge(resp.status_code, str(resp.url), resp.text, source["name"])
        soup = BeautifulSoup(resp.text, "lxml")

        if source["slug"] == "headfi_br":
            for idx, card in enumerate(soup.select("div.structItem, li.classified-item, article")[:45]):
                text = card.get_text(" ", strip=True)
                if not any(tag in text.lower() for tag in ("brazil", "brasil", "brl", "r$", "south america")):
                    continue
                a = card.select_one(".structItem-title a, h3 a, a[href*='/classifieds/']")
                if not a:
                    continue
                title = a.get_text(" ", strip=True)
                href = urljoin(str(resp.url), a.get("href") or "")
                if href in seen_urls or len(title) < 5:
                    continue
                seen_urls.add(href)
                results.append(
                    RawListing(
                        source_slug=source["slug"],
                        source_name=source["name"],
                        external_id=f"hf_{idx}_{hash(href)}",
                        title=title,
                        url=href,
                        price_brl=parse_brl_price(text),
                        description_snippet=text[:240],
                    )
                )
                if len(results) >= max_items:
                    break
            return results

        for idx, a in enumerate(soup.select("div.structItem-title a[href*='/threads/'], a.title[href*='showthread'], a[href*='/threads/']")):
            title = a.get_text(" ", strip=True)
            if len(title) < 6 or not AUDIO_THREAD_HINT.search(title):
                continue
            href = urljoin(str(resp.url), a.get("href") or "")
            if href in seen_urls:
                continue
            seen_urls.add(href)
            ptxt = a.parent.get_text(" ", strip=True) if a.parent else title
            price_brl = parse_brl_price(ptxt) or parse_brl_price(title)
            results.append(
                RawListing(
                    source_slug=source["slug"],
                    source_name=source["name"],
                    external_id=f"{source['slug']}_{idx}_{hash(href)}",
                    title=title,
                    url=href,
                    price_brl=price_brl,
                    raw_price_text=f"R$ {price_brl:,.2f}" if price_brl else "",
                    description_snippet=ptxt[:200],
                )
            )
            if len(results) >= max_items:
                break
    return results


DEFAULT_NORDESTE_HUBS = [
    "recife", "salvador", "fortaleza", "natal", "joaopessoa",
    "maceio", "aracaju", "teresina", "saoluis",
]

NON_NE_LOCATION_RE = re.compile(
    r"(?:,\s*|-\s*|\b)(?:SP|RJ|MG|ES|PR|SC|RS|DF|GO|MT|MS|TO|PA|AM|AC|RO|RR|AP)\b"
    r"|\b(?:s[ãa]o paulo|rio de janeiro|belo horizonte|curitiba|florian[óo]polis|"
    r"porto alegre|bras[íi]lia|goi[âa]nia|bel[ée]m|manaus|campinas|guarulhos|"
    r"santo andr[ée]|niter[óo]i|vit[óo]ria\s*-\s*es|cuiab[áa]|campo grande)\b",
    re.IGNORECASE,
)

NE_LOCATION_MATCH_RE = re.compile(
    r"\b(?:recife|olinda|jaboat[ãa]o|caruaru|petrolina|paulista|salvador|feira de santana|"
    r"lauro de freitas|vit[óo]ria da conquista|ilh[ée]us|itabuna|fortaleza|caucaia|"
    r"juazeiro do norte|sobral|maracana[úu]|natal|mossor[óo]|parnamirim|jo[ãa]o pessoa|"
    r"campina grande|macei[óo]|arapiraca|aracaju|teresina|parna[íi]ba|s[ãa]o lu[íi]s|"
    r"imperatriz|PE|BA|CE|RN|PB|AL|SE|PI|MA)\b",
    re.IGNORECASE,
)


def is_valid_nordeste_fb_listing(title: str, text_blob: str, hub: str = "") -> tuple[bool, str]:
    """Filters Facebook Marketplace listings strictly to Northeast Brazil (Nordeste)."""
    combined = f"{title} {text_blob}"
    if ("$" in combined and "R$" not in combined) or re.search(r"\b(USD|EUR|GBP)\b", combined):
        return False, ""
    if NON_NE_LOCATION_RE.search(text_blob):
        return False, ""
    m = NE_LOCATION_MATCH_RE.search(text_blob)
    if m:
        return True, m.group(0)
    hub_label = hub.capitalize() if hub else "Nordeste"
    return True, f"Nordeste ({hub_label})"


def _extract_olx_next_data(soup: BeautifulSoup, source: dict) -> list[RawListing]:
    script = soup.find("script", id="__NEXT_DATA__")
    if not script or not script.string:
        return []
    try:
        data = json.loads(script.string)
    except Exception:
        return []
    page_props = ((data.get("props") or {}).get("pageProps") or {})
    ads = page_props.get("ads") or []
    out: list[RawListing] = []
    for ad in ads:
        if not isinstance(ad, dict):
            continue
        title = str(ad.get("subject") or ad.get("title") or "").strip()
        url = str(ad.get("url") or "").strip()
        if not title or not url:
            continue
        price_raw = str(ad.get("price") or ad.get("priceValue") or "")
        images = ad.get("images") or []
        img = None
        if images and isinstance(images[0], dict):
            img = images[0].get("original") or images[0].get("thumbnail")
        loc = str(ad.get("location") or "").strip() or None
        ext_id = str(ad.get("listId") or ad.get("id") or hash(url))
        out.append(
            RawListing(
                source_slug=source["slug"],
                source_name=source["name"],
                external_id=ext_id,
                title=title[:220],
                url=url,
                price_brl=parse_brl_price(price_raw),
                raw_price_text=price_raw[:40],
                image_url=str(img) if img else None,
                location=loc,
                description_snippet=str(ad.get("description") or title)[:260],
            )
        )
    return out


def _build_platform_urls(source: dict, queries: list[str]) -> list[tuple[str, str]]:
    """Returns list of (url, hub_label) tuples."""
    custom = [u.strip() for u in (source.get("custom_targets") or []) if u and u.strip()]
    slug = source["slug"]
    if slug == "facebook_groups":
        return [(u, "") for u in custom if u.startswith("http")][:5]
    if slug == "instagram_profiles":
        return [(u if u.startswith("http") else f"https://www.instagram.com/{u.lstrip('@')}/", "") for u in custom[:6]]
    q_list = queries[:3] if queries else ["receiver vintage", "sennheiser", "shure sm7b"]
    if slug == "olx":
        return [(f"https://www.olx.com.br/brasil?q={quote_plus(q)}", "") for q in q_list]
    if slug == "facebook_marketplace":
        hubs = [h.lower() for h in custom if not h.startswith("http")] or DEFAULT_NORDESTE_HUBS
        pairs: list[tuple[str, str]] = []
        # Search across top Northeast capitals (capped at 6 loads for speed)
        for q in q_list[:2]:
            for hub in hubs[:3]:
                pairs.append((f"https://www.facebook.com/marketplace/{hub}/search/?query={quote_plus(q)}", hub))
        return pairs[:6]
    if slug == "enjoei":
        return [(f"https://www.enjoei.com.br/s?q={quote_plus(q)}", "") for q in q_list]
    if slug == "shopee":
        return [(f"https://shopee.com.br/search?keyword={quote_plus(q)}&used=1", "") for q in q_list]
    if slug == "leiloesbr":
        return [(f"https://www.leiloesbr.com.br/busca_andamento.asp?txt={quote_plus(q)}", "") for q in q_list[:2]]
    if slug == "superbid":
        return [(f"https://www.superbid.net/busca/{quote_plus(q)}", "") for q in q_list[:2]]
    return [(source["base_url"], "")]


async def collect_browser_platform(source: dict, queries: list[str], max_items: int = 25) -> list[RawListing]:
    url_pairs = _build_platform_urls(source, queries)
    if not url_pairs:
        return []
    results: list[RawListing] = []
    seen_urls: set[str] = set()

    async with playwright_cookie_context() as context:
        page = await context.new_page()
        for url, hub in url_pairs:
            if len(results) >= max_items:
                break
            resp = await page.goto(url, wait_until="domcontentloaded", timeout=30000)
            status = resp.status if resp else None
            await asyncio.sleep(1.8)
            html = await page.content()
            detect_access_challenge(status, page.url, html, source["name"], source.get("login_url", ""))

            soup = BeautifulSoup(html, "lxml")

            # Structured extraction for OLX __NEXT_DATA__
            if source["slug"] == "olx":
                for olx_item in _extract_olx_next_data(soup, source):
                    if olx_item.url in seen_urls:
                        continue
                    seen_urls.add(olx_item.url)
                    results.append(olx_item)
                    if len(results) >= max_items:
                        break
                if len(results) >= max_items:
                    break

            selectors = [
                "section[data-ds-component='DS-AdCard']", "div.olx-ad-card",
                "div[data-testid='product-card']", "div.c-product-card",
                "a[href*='/marketplace/item/']", "a[data-sqe='link']",
                "article", "a[href*='/p/']",
            ]
            cards = []
            for sel in selectors:
                found = soup.select(sel)
                if found:
                    cards = found
                    break
            if not cards:
                cards = [a for a in soup.find_all("a", href=True) if "R$" in a.get_text(" ", strip=True) and 12 <= len(a.get_text(" ", strip=True)) <= 260]

            for idx, card in enumerate(cards[:30]):
                link_el = card if card.name == "a" else card.select_one("a[href]")
                if not link_el:
                    continue
                href = urljoin(page.url, link_el.get("href") or "")
                if href in seen_urls:
                    continue
                text_blob = card.get_text(" ", strip=True)
                title_el = None if card.name == "a" else card.select_one("h2, h3, [data-testid='ad-title'], span[dir='auto']")
                title = (title_el.get_text(" ", strip=True) if title_el else text_blob[:120]).strip()
                if len(title) < 5:
                    continue
                location = None
                if source["slug"] == "facebook_marketplace":
                    ok_ne, detected_loc = is_valid_nordeste_fb_listing(title, text_blob, hub)
                    if not ok_ne:
                        continue
                    location = detected_loc
                seen_urls.add(href)
                img_el = card.select_one("img")
                src_img = (img_el.get("src") or img_el.get("data-src") or "") if img_el else ""
                results.append(
                    RawListing(
                        source_slug=source["slug"],
                        source_name=source["name"],
                        external_id=f"{source['slug']}_{idx}_{hash(href)}",
                        title=title[:220],
                        url=href,
                        price_brl=parse_brl_price(text_blob),
                        raw_price_text="",
                        image_url=src_img if src_img.startswith("http") else None,
                        location=location,
                        description_snippet=text_blob[:260],
                    )
                )
                if len(results) >= max_items:
                    break
            await asyncio.sleep(0.8)
    return results


def parse_manual_text_listings(raw_text: str, source_label: str = "Importação Manual / WhatsApp") -> list[RawListing]:
    text = (raw_text or "").strip()
    if not text:
        return []
    blocks = [b.strip() for b in re.split(r"(?:\n\s*-{3,}\s*\n|\n\s*\n+)", text) if b.strip()]
    url_re = re.compile(r"https?://\S+")
    out: list[RawListing] = []
    for idx, block in enumerate(blocks):
        if len(block) < 6:
            continue
        m = url_re.search(block)
        url = m.group(0).rstrip(").,;") if m else f"https://github.com/fbrenomoura/audio-radar-br#import-{hashlib.md5(block.encode()).hexdigest()[:10]}"
        lines = [ln.strip() for ln in block.splitlines() if ln.strip()]
        title = url_re.sub("", lines[0]).strip(" -•:*")
        if len(title) < 4 and len(lines) > 1:
            title = url_re.sub("", lines[1]).strip(" -•:*")
        out.append(
            RawListing(
                source_slug="manual_import",
                source_name=source_label,
                external_id=hashlib.sha256(f"{idx}:{block[:120]}".encode()).hexdigest()[:16],
                title=title[:220] or block[:120],
                url=url,
                price_brl=parse_brl_price(block),
                description_snippet=block[:360],
            )
        )
    return out


COLLECTOR_DISPATCH = {
    "api_ml": collect_mercadolivre,
    "api_reverb": collect_reverb,
    "api_reddit": collect_reddit,
    "telegram": collect_telegram,
    "store_html": collect_specialized_store,
    "forum_html": collect_forum,
    "browser_session": collect_browser_platform,
}
