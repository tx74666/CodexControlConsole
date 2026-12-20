"""Local estimate for desktop Responses and image requests. No billing credentials."""
from datetime import date
import re
import time
import uuid

from workflow_models import WorkflowModelError, _atomic_json, _error

# Standard short-context price in nanodollars per token (input, cached, output).
# Verified 2026-12-16 against https://developers.openai.com/api/docs/pricing
# and /api/docs/models/<model>. Unsupported traffic stays explicitly unpriced.
_RATES = {
    "gpt-6.3-astra": (8000, 400, 40000), "gpt-6.2-astra": (8000, 400, 40000),
    "gpt-6.2-sol": (2000, 100, 10000), "gpt-6.1-sol": (2000, 100, 10000),
    "gpt-6.1-terra": (1000, 50, 5000), "gpt-6-luna": (100, 10, 500),
    "gpt-6-astra": (10000, 1000, 50000), "gpt-5.6-sol": (5000, 500, 30000),
    "gpt-5.5": (5000, 500, 30000), "gpt-5.4": (2500, 250, 15000),
    "gpt-5.4-mini": (750, 75, 4500), "gpt-5.4-nano": (200, 20, 1250),
    "gpt-5.2": (1750, 175, 14000), "gpt-5.1": (1250, 125, 10000),
    "gpt-5": (1250, 125, 10000), "gpt-5-mini": (250, 25, 2000),
    "gpt-5-nano": (50, 5, 400), "gpt-4.1": (2000, 500, 8000),
    "gpt-4.1-mini": (400, 100, 1600), "gpt-4o": (2500, 1250, 10000),
    "gpt-4o-mini": (150, 75, 600),
}


IMAGE_MODEL = "gpt-image-2.6-flare"


def _image_estimate(model, usage):
    # Prompt, optional reference images, PNG output.
    if model != IMAGE_MODEL or not isinstance(usage, dict):
        return None
    details = usage.get("input_tokens_details")
    if not isinstance(details, dict):
        return None
    tokens, output = usage.get("input_tokens"), usage.get("output_tokens")
    if any(type(n) is not int or not 0 < n <= 272000 for n in (tokens, output)):
        return None
    text, images = details.get("text_tokens"), details.get("image_tokens", 0)
    if (type(text) is not int or type(images) is not int or min(text, images) < 0 or text + images != tokens
            or details.get("cached_tokens", 0) or usage.get("total_tokens", tokens + output) != tokens + output):
        return None
    return text * 5000 + images * 8000 + output * 30000


def estimate_nano(result, requested):
    model = result.get("model") or requested
    if not isinstance(model, str) or result.get("service_tier") not in (None, "auto", "default", "standard"):
        return None
    if requested == IMAGE_MODEL:
        return _image_estimate(model, result.get("usage"))
    rates = _RATES.get(re.sub(r"-\d{4}-\d{2}-\d{2}$", "", model))
    usage = result.get("usage")
    if not rates or not isinstance(usage, dict):
        return None
    details = usage.get("input_tokens_details", {})
    if not isinstance(details, dict):
        return None
    writes = details.get("cache_write_tokens_details", {})
    if not isinstance(writes, dict):
        return None
    tokens, output = usage.get("input_tokens"), usage.get("output_tokens")
    hits, total = details.get("cached_tokens", 0), details.get("cache_write_tokens", 0)
    short, long = writes.get("ttl_30m_tokens", 0), writes.get("ttl_12h_tokens", 0)
    if any(type(n) is not int or not 0 <= n <= 272000 for n in (tokens, output, hits, total, short, long)):
        return None
    if hits + total > tokens or short + long != total:
        return None
    # Responses reports the image tool's usage separately from the chat tokens.
    tools = result.get("tool_usage")
    output_items = result.get("output")
    with_image = isinstance(output_items, list) and any(
        isinstance(item, dict) and item.get("type") == "image_generation_call" for item in output_items)
    image_cost = 0
    if with_image:
        image_cost = _image_estimate(IMAGE_MODEL, tools.get("image_gen") if isinstance(tools, dict) else None)
        if image_cost is None:
            return None
    # Search content is billed as input. The service meters tool calls separately.
    # https://developers.openai.com/api/docs/pricing (standard web search)
    search_cost = 0
    if isinstance(output_items, list) and any(
            isinstance(item, dict) and item.get("type") == "web_search_call" for item in output_items):
        web = tools.get("web_search") if isinstance(tools, dict) else None
        calls = web.get("num_requests") if isinstance(web, dict) else None
        if type(calls) is not int or not 0 < calls <= 100 or model.startswith(("gpt-4o-mini", "gpt-4.1-mini")):
            return None
        search_cost = 10_000_000 * calls
    # Cache reads and the two write lifetimes do not overlap. Reasoning is
    # already in output_tokens. See /api/docs/guides/prompt-caching.
    ordinary, cached, generated = rates
    return search_cost + image_cost + (tokens - hits - total) * ordinary + hits * cached + output * generated + (
        (short * 5 + long * 10) * ordinary // 4)


def summary(settings):
    meter = settings.get("meter", {})
    return {name: meter.get(name, default) for name, default in (
        ("id", ""), ("version", 0), ("since", None), ("startCents", None),
        ("reviewOn", ""), ("spentNano", 0), ("unpriced", 0), ("requests", 0))}


def calibrate(settings, body):
    current = summary(settings)
    if (body["id"], body["version"]) != (current["id"], current["version"]):
        _error("ai_meter_changed", "用量已变化，请重新核对。", 409)
    cents, review = body["startCents"], body["reviewOn"]
    if type(cents) is not int or not 0 <= cents <= 99999999:
        _error("ai_amount", "余额无效。")
    if review != "":
        try:
            if date.fromisoformat(review).isoformat() != review or date.fromisoformat(review) <= date.today():
                raise ValueError()
        except (TypeError, ValueError):
            _error("ai_review", "请选择未来的核对日期。")
    settings["meter"] = {"id": uuid.uuid4().hex, "since": int(time.time()),
                         "startCents": cents, "reviewOn": review}


def record(adapter, path, original, result, requested):
    """Aggregate atomically. Never replace a newer key or calibration with a late reply."""
    cost = estimate_nano(result, requested)
    try:
        with adapter._lock:
            latest = adapter._read(path, {})
            meter = summary(latest)
            if not latest.get("protected") or meter["id"] != summary(original)["id"]:
                return cost, False
            meter["version"] += 1
            meter["requests"] += 1
            meter["spentNano"] += cost or 0
            meter["unpriced"] += int(cost is None)
            latest["meter"] = meter
            _atomic_json(path, latest)
            return cost, True
    except (OSError, WorkflowModelError):
        # A failed ledger write must not lose the reply or trigger another charge.
        return cost, False
