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

        model_name = (
            config.get("gemini_fast_model", "gemini-2.5-flash")
            if model_tier == "fast"
            else config.get("gemini_curator_model", "gemini-2.5-flash")
        )

        from google import genai
        from google.genai import types

        client = genai.Client(api_key=api_key)
        last_err: Exception | None = None

        for attempt in range(3):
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
                if attempt < 2 and ("429" in err_str or "rate" in err_str or "timeout" in err_str or "503" in err_str):
                    await asyncio.sleep(1.5 * (attempt + 1))
                    continue
                break

        raise RuntimeError(f"Erro ao consultar Google Gemini ({model_name}): {last_err}")


gemini_service = GeminiCloudService()
