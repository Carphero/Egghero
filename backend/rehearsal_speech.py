"""Huawei SIS transport for the rehearsal scene."""

import asyncio
import base64
import os
import re
import importlib.util
import json
from functools import lru_cache
from pathlib import Path
from dataclasses import dataclass

import httpx


MAX_PCM_BYTES = 20 * 16_000 * 2


class SpeechError(Exception):
    pass


_LOCAL_MODEL = Path(__file__).resolve().parents[1] / ".local" / "vosk-model-small-cn-0.22"


def offline_available() -> bool:
    return (_LOCAL_MODEL / "am/final.mdl").is_file() and importlib.util.find_spec("vosk") is not None


@lru_cache(maxsize=1)
def _load_mandarin():
    import vosk
    vosk.SetLogLevel(-1)
    return vosk.Model(str(_LOCAL_MODEL))


def offline_transcript(pcm: bytes) -> str:
    try:
        import vosk
        decoder = vosk.KaldiRecognizer(_load_mandarin(), 16000)
        decoder.AcceptWaveform(pcm)
        text = json.loads(decoder.FinalResult()).get("text", "").replace(" ", "")
    except (ImportError, RuntimeError, OSError, ValueError) as error:
        raise SpeechError("asr_unavailable") from error
    if not 0 < len(text) <= 500:
        raise SpeechError("speech_unclear")
    return text


@dataclass(frozen=True)
class Sis:
    region: str
    project: str
    token: str

    @classmethod
    def configured(cls):
        region = os.getenv("EGGHERO_SIS_REGION", "cn-north-4")
        project = os.getenv("EGGHERO_SIS_PROJECT_ID", "").strip()
        token = os.getenv("EGGHERO_SIS_TOKEN", "").strip()
        if region in {"cn-north-4", "cn-east-3"} and re.fullmatch(r"[a-f0-9]{32}", project) and token:
            return cls(region, project, token)
        return None

    async def request(self, path: str, payload: dict) -> dict:
        try:
            async with asyncio.timeout(8), httpx.AsyncClient() as client:
                response = await client.post(
                    f"https://sis-ext.{self.region}.myhuaweicloud.com/v1/{self.project}/{path}",
                    headers={"X-Auth-Token": self.token}, json=payload,
                )
                response.raise_for_status()
                result = response.json()["result"]
                if isinstance(result, dict):
                    return result
        except (TimeoutError, httpx.HTTPError, ValueError, KeyError, TypeError):
            pass
        raise SpeechError("sis_unavailable")

    async def recognize(self, pcm: bytes) -> str:
        result = await self.request("asr/short-audio", {
            "data": base64.b64encode(pcm).decode("ascii"),
            "config": {"audio_format": "pcm16k16bit", "property": "chinese_16k_general", "add_punc": "yes"},
        })
        text = result.get("text")
        score = result.get("score")
        if not isinstance(text, str) or not 0 < len(text.strip()) <= 500 or (
            isinstance(score, (float, int)) and score < 0.35
        ):
            raise SpeechError("speech_unclear")
        return text.strip()

    async def synthesize(self, text: str, companion: bool) -> bytes:
        voice = os.getenv("EGGHERO_SIS_COMPANION_VOICE", "chinese_xiaoyan_common") if companion else os.getenv(
            "EGGHERO_SIS_CLERK_VOICE", "chinese_xiaowen_common",
        )
        result = await self.request("tts", {"text": text, "config": {
            "audio_format": "mp3", "sample_rate": "16000", "property": voice,
            "speed": -65 if companion else -15, "pitch": 30 if companion else 0, "volume": 50,
        }})
        try:
            audio = base64.b64decode(result.get("data", ""), validate=True)
        except (ValueError, TypeError):
            audio = b""
        if not audio or len(audio) > 2_000_000:
            raise SpeechError("sis_unavailable")
        return audio
