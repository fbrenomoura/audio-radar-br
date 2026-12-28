from __future__ import annotations

import asyncio
import json
import os
import re
from typing import Any, Literal


def _extract_json_block(text: str) -> Any:
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned, flags=re.IGNORECASE)
        cleaned = re.sub(r"\s*```$", "", cleaned)
    return json.loads(cleaned)


class GeminiCloudService:
    """Async wrapper for official google-genai SDK using GEMINI_API_KEY from GitHub Secrets."""

    @staticmethod
    def is_configured() -> bool:
        return bool((os.environ.get("GEMINI_API_KEY") or "").strip())

    async def generate_structured_json(
        self,
        prompt: str,
        system_instruction: str,
        config: dict[str, Any],
        model_tier: Literal["fast", "curator"] = "fast",
        temperature: float = 0.2,
    ) -> Any | None:
        api_key = (os.environ.get("GEMINI_API_KEY") or "").strip()
        if not api_key:
            return None

        requested = (
            config.get("gemini_fast_model", "gemini-3.5-flash-lite")
            if model_tier == "fast"
            else config.get("gemini_curator_model", "gemini-3.5-flash-lite")
        )
        candidates = list(dict.fromkeys([requested, "gemini-3.5-flash-lite", "gemini-flash-lite-latest"]))

        from google import genai
        from google.genai import types

        client = genai.Client(api_key=api_key)
        last_err: Exception | None = None

        for model_name in candidates:
            for attempt in range(2):
                try:
                    resp = await client.aio.models.generate_content(
                        model=model_name,
                        contents=prompt,
                        config=types.GenerateContentConfig(
                            system_instruction=system_instruction,
                            response_mime_type="application/json",
                            temperature=temperature,
                        ),
                    )
                    text = getattr(resp, "text", None) or ""
                    if not text.strip():
                        raise ValueError("Resposta vazia do Google Gemini.")
                    return _extract_json_block(text)
                except Exception as exc:
                    last_err = exc
                    err_str = str(exc).lower()
                    if "404" in err_str or "no longer available" in err_str or "not found" in err_str:
                        break
                    if attempt == 0 and ("429" in err_str or "rate" in err_str or "timeout" in err_str):
                        await asyncio.sleep(1.5)
                        continue
                    if "503" in err_str or "high demand" in err_str:
                        break
                    break

        raise RuntimeError(f"Erro ao consultar Google Gemini ({candidates}): {last_err}")


gemini_service = GeminiCloudService()
