from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass, field
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse


class ChallengeRequiredError(Exception):
    """Raised when a site requires login, 2FA, or human verification (CAPTCHA/Turnstile)."""

    def __init__(self, source_name: str, reason: str, login_url: str = "") -> None:
        self.source_name = source_name
        self.reason = reason
        self.login_url = login_url
        super().__init__(reason)


@dataclass
class RawListing:
    source_slug: str
    source_name: str
    external_id: str
    title: str
    url: str
    price_brl: float | None = None
    raw_price_text: str = ""
    image_url: str | None = None
    location: str | None = None
    seller_name: str | None = None
    description_snippet: str = ""
    sub_niche_hint: str | None = None
    metadata: dict = field(default_factory=dict)


CHALLENGE_HTML_MARKERS = (
    "g-recaptcha",
    "hcaptcha",
    "cf-turnstile",
    "challenge-platform",
    "cdn-cgi/challenge-platform",
    "just a moment...",
    "verifique que você é humano",
    "verifique se você é humano",
    "verify you are human",
    "are you a robot",
    "access denied",
    "attention required! | cloudflare",
    "captcha-delivery",
    "datadome",
    "px-captcha",
    "checkpoint/challenge",
    "security check",
)

LOGIN_URL_MARKERS = (
    "/login",
    "/signin",
    "/acesso",
    "/entrar",
    "/checkpoint",
    "/accounts/login",
    "/buyer/login",
    "/account-verification",
)


def detect_access_challenge(
    status_code: int | None,
    final_url: str = "",
    html_or_title: str = "",
    source_name: str = "Fonte",
    login_url: str = "",
) -> None:
    """Strictly detects login walls and anti-bot gates. NEVER attempts to solve or bypass."""
    url_low = (final_url or "").lower()
    body_low = (html_or_title or "").lower()[:20000]

    if status_code in (401, 403):
        raise ChallengeRequiredError(
            source_name=source_name,
            reason=(
                f"{source_name} bloqueou acesso automático (HTTP {status_code}). "
                "Atualize os cookies da conta em Configurações > Contas & Cookies."
            ),
            login_url=login_url,
        )

    if status_code == 429:
        raise ChallengeRequiredError(
            source_name=source_name,
            reason=f"{source_name} atingiu limite temporário de requisições (HTTP 429).",
            login_url=login_url,
        )

    if any(marker in url_low for marker in LOGIN_URL_MARKERS):
        raise ChallengeRequiredError(
            source_name=source_name,
            reason=(
                f"{source_name} redirecionou para login ({final_url}). "
                "Exporte cookies atualizados via Cookie-Editor em Configurações."
            ),
            login_url=login_url,
        )

    for marker in CHALLENGE_HTML_MARKERS:
        if marker in body_low:
            raise ChallengeRequiredError(
                source_name=source_name,
                reason=(
                    f"{source_name} exibiu verificação humana ({marker}). "
                    "O robô parou esta fonte automaticamente e seguiu para as demais."
                ),
                login_url=login_url,
            )


def parse_brl_price(text: str | None) -> float | None:
    if not text:
        return None
    s = str(text).strip()
    if not s:
        return None

    cleaned = re.sub(r"\b\d{1,2}\s*x\s*(?:de\s*)?R\$\s*[\d.,]+", " ", s, flags=re.IGNORECASE)
    cleaned = cleaned.replace("\xa0", " ")

    matches = re.findall(r"R\$\s*([\d.]+(?:,\d{1,2})?)", cleaned, flags=re.IGNORECASE)
    if not matches:
        if re.fullmatch(r"[\d.]+(?:,\d{1,2})?", cleaned.strip()):
            matches = [cleaned.strip()]
        else:
            return None

    val_str = matches[0].strip()
    if "," in val_str and "." in val_str:
        val_str = val_str.replace(".", "").replace(",", ".")
    elif "," in val_str:
        val_str = val_str.replace(",", ".")
    elif "." in val_str:
        parts = val_str.split(".")
        if len(parts[-1]) == 3:
            val_str = "".join(parts)

    try:
        value = float(val_str)
        return value if 0 < value < 1_000_000 else None
    except ValueError:
        return None


def normalize_url(url: str) -> str:
    if not url:
        return ""
    try:
        parsed = urlparse(url.strip())
        drop_params = {
            "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content",
            "fbclid", "gclid", "matt_tool", "matt_word",
        }
        filtered_q = [
            (k, v) for k, v in parse_qsl(parsed.query, keep_blank_values=False) if k.lower() not in drop_params
        ]
        return urlunparse(
            (parsed.scheme.lower() or "https", parsed.netloc.lower(), parsed.path.rstrip("/"), "", urlencode(filtered_q), "")
        )
    except Exception:
        return url.strip()


def make_dedup_hash(source_slug: str, external_id: str, url: str) -> str:
    norm = normalize_url(url)
    base = norm if norm else f"{source_slug}:{external_id}"
    return hashlib.sha256(base.encode("utf-8")).hexdigest()


DEFAULT_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept-Language": "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7",
}
