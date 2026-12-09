import os
from pathlib import Path

import httpx
from dotenv import load_dotenv

load_dotenv(Path(__file__).with_name(".env"))


class LLMError(Exception):
    """Base error for safe handling of LLM service failures."""


class LLMConfigurationError(LLMError):
    """The local LLM configuration is missing or rejected."""


class LLMServiceBusyError(LLMError):
    """The LLM service is temporarily unavailable."""


class LLMResponseError(LLMError):
    """The LLM service returned an unusable response."""


def complete(messages):
    api_key = os.getenv("LLM_API_KEY", "").strip()
    base_url = os.getenv("LLM_BASE_URL", "").strip().rstrip("/")
    model = os.getenv("LLM_MODEL", "").strip()
    missing = [
        name
        for name, value in (
            ("LLM_API_KEY", api_key),
            ("LLM_BASE_URL", base_url),
            ("LLM_MODEL", model),
        )
        if not value
    ]
    if missing:
        raise LLMConfigurationError(
            "LLM configuration is incomplete. Fill in " + ", ".join(missing) + " in backend/.env."
        )

    try:
        with httpx.Client(timeout=httpx.Timeout(45.0)) as client:
            response = client.post(
                f"{base_url}/chat/completions",
                headers={"Authorization": f"Bearer {api_key}"},
                json={
                    "model": model,
                    "messages": messages,
                    "temperature": 0.4,
                    "max_tokens": 1200,
                },
            )
    except httpx.TimeoutException as error:
        raise LLMServiceBusyError("The AI service took too long to respond.") from error
    except httpx.RequestError as error:
        raise LLMServiceBusyError("The AI service could not be reached.") from error

    if response.status_code == 429 or response.status_code >= 500:
        raise LLMServiceBusyError("The AI service is busy or temporarily unavailable.")
    if response.status_code in (401, 403):
        raise LLMConfigurationError("The AI service rejected the configured API key.")
    if response.is_error:
        raise LLMResponseError("The AI service rejected the request.")

    try:
        payload = response.json()
        content = payload["choices"][0]["message"]["content"]
    except (ValueError, KeyError, IndexError, TypeError) as error:
        raise LLMResponseError("The AI service returned an unexpected response.") from error

    if not isinstance(content, str) or not content.strip():
        raise LLMResponseError("The AI service returned an empty response.")
    return content.strip()
