#!/usr/bin/env python3
"""
Local Chatterbox-Turbo ONNX (q4 quantized, 350M, MIT license) English TTS Sidecar.

Runs 100% on CPU via onnxruntime (ZERO PyTorch / ZERO GPU / ZERO transformers required).
Supports:
  - Native paralinguistic tags: [laugh], [chuckle], [sigh], [gasp], [cough], [clear throat]
  - Zero-shot voice cloning from any 5-15s WAV/MP3 reference clip (--ref-wav)
  - Built-in studio voice presets: turbo-male, turbo-female (and turbo-clone)
  - Batch synthesis mode (--batch-json) that loads all 4 ONNX models & encodes
    the speaker reference ONCE per video for 3-5x faster multi-beat rendering!

Usage:
  Single clip:
    python scripts/chatterbox_turbo_tts.py --voice turbo-male --text "Hello! [chuckle]" --out beat.wav

  Batch mode (multiple beats in one model load):
    python scripts/chatterbox_turbo_tts.py --voice turbo-male --batch-json jobs.json
    where jobs.json = [{"text": "...", "out": "/abs/beat_01.wav"}, ...]
"""

import argparse
import json
import os
import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import onnxruntime as ort
import soundfile as sf
from huggingface_hub import hf_hub_download
from scipy.signal import resample_poly
from tokenizers import Tokenizer

MODEL_ID = "ResembleAI/chatterbox-turbo-ONNX"
SAMPLE_RATE = 24000
START_SPEECH_TOKEN = 6561
STOP_SPEECH_TOKEN = 6562
SILENCE_TOKEN = 4299
NUM_KV_HEADS = 16
HEAD_DIM = 64

ROOT_DIR = Path(__file__).resolve().parent.parent
CACHE_DIR = Path(
    os.environ.get(
        "CHATTERBOX_TURBO_CACHE_DIR",
        str(ROOT_DIR / "output" / "_chatterbox_turbo_models"),
    )
)
VOICES_DIR = ROOT_DIR / "assets" / "voices"

# Supported native paralinguistic tags in Chatterbox-Turbo
VALID_PARALINGUISTIC_TAGS = {
    "[laugh]",
    "[chuckle]",
    "[sigh]",
    "[gasp]",
    "[cough]",
    "[clear throat]",
    "[shush]",
    "[groan]",
    "[snort]",
    "[sniff]",
}


def log(msg: str) -> None:
    print(f"[chatterbox-turbo] {msg}", file=sys.stderr, flush=True)


class RepetitionPenaltyLogitsProcessor:
    def __init__(self, penalty: float):
        if not isinstance(penalty, float) or not (penalty > 0):
            raise ValueError(f"`penalty` must be a strictly positive float, but is {penalty}")
        self.penalty = penalty

    def __call__(self, input_ids: np.ndarray, scores: np.ndarray) -> np.ndarray:
        score = np.take_along_axis(scores, input_ids, axis=1)
        score = np.where(score < 0, score * self.penalty, score / self.penalty)
        scores_processed = scores.copy()
        np.put_along_axis(scores_processed, input_ids, score, axis=1)
        return scores_processed


def sanitize_text_for_turbo(raw: str) -> str:
    """Clean markdown/control chars while preserving valid paralinguistic tags like [chuckle]."""
    text = raw or ""
    text = re.sub(r"```[\s\S]*?```", " ", text)
    text = re.sub(r"`([^`]+)`", r"\1", text)
    text = re.sub(r"\*\*([^*]+)\*\*", r"\1", text)
    text = re.sub(r"__([^_]+)__", r"\1", text)
    # Remove any bracketed tags that aren't valid Chatterbox-Turbo paralinguistic tags
    def _keep_valid_tag(m: re.Match[str]) -> str:
        tag = m.group(0).strip().lower()
        return tag if tag in VALID_PARALINGUISTIC_TAGS else " "

    text = re.sub(r"\[[^\]]{1,24}\]", _keep_valid_tag, text)
    text = re.sub(r"[#*_~|<>]", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text or "Continuing to the next point."


def split_into_chunks(text: str, max_chars: int = 240) -> List[str]:
    """
    Split long beats into natural sentence chunks (<=240 chars) so Turbo stays
    crisp, never hits max_new_tokens, and keeps pacing natural.
    """
    if len(text) <= max_chars:
        return [text]
    sentences = re.split(r"(?<=[.!?])\s+", text)
    chunks: List[str] = []
    buf = ""
    for s in sentences:
        s = s.strip()
        if not s:
            continue
        if len(buf) + len(s) + 1 <= max_chars:
            buf = f"{buf} {s}".strip()
        else:
            if buf:
                chunks.append(buf)
            if len(s) <= max_chars:
                buf = s
            else:
                # Hard split on commas/spaces if a single sentence is huge
                words = s.split()
                cur = ""
                for w in words:
                    if len(cur) + len(w) + 1 <= max_chars:
                        cur = f"{cur} {w}".strip()
                    else:
                        if cur:
                            chunks.append(cur)
                        cur = w
                buf = cur
    if buf:
        chunks.append(buf)
    return chunks or [text]


def load_audio_24k_mono(audio_path: Path) -> np.ndarray:
    """Load WAV/MP3/FLAC/OGG reference clip as 24kHz mono float32 without librosa."""
    target_path = audio_path
    tmp_wav: Optional[Path] = None

    # If not a WAV/FLAC/OGG directly readable by soundfile, convert via ffmpeg
    if audio_path.suffix.lower() not in {".wav", ".flac", ".ogg"}:
        fd, tmp_name = tempfile.mkstemp(suffix=".wav")
        os.close(fd)
        tmp_wav = Path(tmp_name)
        ffmpeg_bin = os.environ.get("FFMPEG_PATH") or "ffmpeg"
        subprocess.run(
            [
                ffmpeg_bin,
                "-y",
                "-i",
                str(audio_path),
                "-ac",
                "1",
                "-ar",
                str(SAMPLE_RATE),
                "-f",
                "wav",
                str(tmp_wav),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        target_path = tmp_wav

    try:
        data, sr = sf.read(str(target_path), dtype="float32")
    finally:
        if tmp_wav and tmp_wav.exists():
            tmp_wav.unlink(missing_ok=True)

    if data.ndim > 1:
        data = data.mean(axis=1)
    if sr != SAMPLE_RATE:
        from math import gcd

        g = gcd(int(sr), SAMPLE_RATE)
        data = resample_poly(data, SAMPLE_RATE // g, int(sr) // g).astype(np.float32)

    # Cap reference voice prompt at 10 seconds (Chatterbox-Turbo only needs 5-10s;
    # longer clips slow down speech_encoder & inflate prompt_token length)
    max_samples = SAMPLE_RATE * 10
    if len(data) > max_samples:
        data = data[:max_samples]

    # Peak normalize gently to -3 dB if too quiet
    peak = float(np.max(np.abs(data))) if len(data) else 0.0
    if peak > 1e-4:
        data = (data / peak) * 0.85

    return data.astype(np.float32)


def resolve_reference_wav(voice: str, explicit_ref: Optional[str]) -> Path:
    if explicit_ref:
        p = Path(explicit_ref).expanduser().resolve()
        if p.exists():
            return p
        raise FileNotFoundError(f"Reference voice file not found: {p}")

    env_ref = os.environ.get("CHATTERBOX_REF_WAV", "").strip()
    if voice == "turbo-clone" and env_ref:
        p = Path(env_ref).expanduser().resolve()
        if p.exists():
            return p

    v = (voice or "turbo-male").strip().lower()
    if v in {"turbo-female", "female", "aria"}:
        candidate = VOICES_DIR / "chatterbox_female.wav"
        if candidate.exists():
            return candidate
    if v in {"turbo-male", "male", "andrew"}:
        candidate = VOICES_DIR / "chatterbox_male.wav"
        if candidate.exists():
            return candidate

    # Fallback: env ref or whichever default exists
    if env_ref and Path(env_ref).expanduser().exists():
        return Path(env_ref).expanduser().resolve()
    for fallback in (VOICES_DIR / "chatterbox_male.wav", VOICES_DIR / "chatterbox_female.wav"):
        if fallback.exists():
            return fallback

    raise FileNotFoundError(
        f"No Chatterbox-Turbo reference WAV found in {VOICES_DIR}. "
        "Provide --ref-wav <5-10s-voice.wav> or generate assets/voices/chatterbox_male.wav."
    )


def download_onnx_model(name: str, dtype: str, cache_dir: Path) -> str:
    suffix = "" if dtype == "fp32" else "_quantized" if dtype == "q8" else f"_{dtype}"
    filename = f"{name}{suffix}.onnx"
    graph = hf_hub_download(
        MODEL_ID,
        subfolder="onnx",
        filename=filename,
        local_dir=str(cache_dir),
    )
    hf_hub_download(
        MODEL_ID,
        subfolder="onnx",
        filename=f"{filename}_data",
        local_dir=str(cache_dir),
    )
    return graph


class ChatterboxTurboEngine:
    def __init__(self, dtype: str = "q4", threads: Optional[int] = None) -> None:
        t0 = time.perf_counter()
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        self.dtype = dtype

        log(f"Ensuring ResembleAI/chatterbox-turbo-ONNX ({dtype}) in {CACHE_DIR}...")
        tokenizer_path = hf_hub_download(
            MODEL_ID,
            filename="tokenizer.json",
            local_dir=str(CACHE_DIR),
        )
        cond_decoder_path = download_onnx_model("conditional_decoder", dtype, CACHE_DIR)
        speech_encoder_path = download_onnx_model("speech_encoder", dtype, CACHE_DIR)
        embed_tokens_path = download_onnx_model("embed_tokens", dtype, CACHE_DIR)
        language_model_path = download_onnx_model("language_model", dtype, CACHE_DIR)

        self.tokenizer = Tokenizer.from_file(tokenizer_path)

        sess_opts = ort.SessionOptions()
        cpu_count = os.cpu_count() or 4
        n_threads = threads or min(4, cpu_count)
        sess_opts.intra_op_num_threads = n_threads
        sess_opts.inter_op_num_threads = 1
        sess_opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        providers = ["CPUExecutionProvider"]

        self.speech_encoder = ort.InferenceSession(
            speech_encoder_path, sess_options=sess_opts, providers=providers
        )
        self.embed_tokens = ort.InferenceSession(
            embed_tokens_path, sess_options=sess_opts, providers=providers
        )
        self.language_model = ort.InferenceSession(
            language_model_path, sess_options=sess_opts, providers=providers
        )
        self.cond_decoder = ort.InferenceSession(
            cond_decoder_path, sess_options=sess_opts, providers=providers
        )

        # Cache past_key_values metadata once
        self.kv_inputs: List[Tuple[str, Any]] = [
            (inp.name, np.float16 if inp.type == "tensor(float16)" else np.float32)
            for inp in self.language_model.get_inputs()
            if "past_key_values" in inp.name
        ]
        log(f"Loaded 4 ONNX ({dtype}) sessions on {n_threads} CPU threads in {time.perf_counter() - t0:.2f}s")

    def encode_speaker(self, ref_wav: Path) -> Dict[str, np.ndarray]:
        t0 = time.perf_counter()
        audio = load_audio_24k_mono(ref_wav)
        audio_values = audio[np.newaxis, :].astype(np.float32)
        cond_emb, prompt_token, speaker_embeddings, speaker_features = self.speech_encoder.run(
            None, {"audio_values": audio_values}
        )
        log(
            f"Encoded speaker '{ref_wav.name}' ({len(audio)/SAMPLE_RATE:.2f}s) in {time.perf_counter() - t0:.2f}s "
            f"(prompt_tokens={prompt_token.shape[1]})"
        )
        return {
            "cond_emb": cond_emb,
            "prompt_token": prompt_token,
            "speaker_embeddings": speaker_embeddings,
            "speaker_features": speaker_features,
            "prompt_duration_samples": np.array([len(audio)], dtype=np.int64),
        }

    def synthesize_chunk(
        self,
        text: str,
        speaker: Dict[str, np.ndarray],
        repetition_penalty: float = 1.2,
        temperature: float = 0.8,
        top_p: float = 0.95,
        top_k: int = 1000,
        max_new_tokens: int = 600,
    ) -> np.ndarray:
        encoded = self.tokenizer.encode(text)
        input_ids = np.array([encoded.ids], dtype=np.int64)
        if input_ids.shape[1] == 0:
            return np.zeros(int(SAMPLE_RATE * 0.25), dtype=np.float32)

        rep_proc = RepetitionPenaltyLogitsProcessor(penalty=repetition_penalty)
        generate_tokens = np.array([[START_SPEECH_TOKEN]], dtype=np.int64)

        cond_emb = speaker["cond_emb"]
        prompt_token = speaker["prompt_token"]
        speaker_embeddings = speaker["speaker_embeddings"]
        speaker_features = speaker["speaker_features"]

        # Reasonable token budget based on text length (~25 speech tokens/sec, ~3 chars/token)
        est_tokens = max(120, min(max_new_tokens, int(len(text) * 4.2) + 120))

        past_key_values: Dict[str, np.ndarray] = {}
        attention_mask: Optional[np.ndarray] = None
        position_ids: Optional[np.ndarray] = None
        batch_size = 1

        for step in range(est_tokens):
            inputs_embeds = self.embed_tokens.run(None, {"input_ids": input_ids})[0]
            if step == 0:
                inputs_embeds = np.concatenate((cond_emb, inputs_embeds), axis=1)
                batch_size, seq_len, _ = inputs_embeds.shape
                past_key_values = {
                    name: np.zeros([batch_size, NUM_KV_HEADS, 0, HEAD_DIM], dtype=dt)
                    for name, dt in self.kv_inputs
                }
                attention_mask = np.ones((batch_size, seq_len), dtype=np.int64)
                position_ids = np.arange(seq_len, dtype=np.int64).reshape(1, -1).repeat(batch_size, axis=0)

            logits, *present_key_values = self.language_model.run(
                None,
                dict(
                    inputs_embeds=inputs_embeds,
                    attention_mask=attention_mask,
                    position_ids=position_ids,
                    **past_key_values,
                ),
            )

            logits = logits[:, -1, :].astype(np.float32)
            # Prevent premature stop before 4 speech tokens
            if step < 4:
                logits[:, STOP_SPEECH_TOKEN] = -1e9
            next_token_logits = rep_proc(generate_tokens, logits)

            if temperature > 0.05:
                row = next_token_logits[0] / temperature
                if top_k > 0 and top_k < row.shape[0]:
                    kth_idx = np.argpartition(row, -top_k)[-top_k:]
                    mask = np.full_like(row, -1e9)
                    mask[kth_idx] = row[kth_idx]
                    row = mask
                row = row - np.max(row)
                probs = np.exp(row)
                probs = probs / (np.sum(probs) + 1e-12)
                if 0.0 < top_p < 1.0:
                    sorted_idx = np.argsort(probs)[::-1]
                    sorted_probs = probs[sorted_idx]
                    cum = np.cumsum(sorted_probs)
                    cutoff = int(np.searchsorted(cum, top_p)) + 1
                    keep_idx = sorted_idx[: max(1, cutoff)]
                    keep_probs = probs[keep_idx]
                    keep_probs = keep_probs / (np.sum(keep_probs) + 1e-12)
                    chosen = int(np.random.choice(keep_idx, p=keep_probs))
                else:
                    chosen = int(np.random.choice(len(probs), p=probs))
                input_ids = np.array([[chosen]], dtype=np.int64)
            else:
                input_ids = np.argmax(next_token_logits, axis=-1, keepdims=True).astype(np.int64)
            generate_tokens = np.concatenate((generate_tokens, input_ids), axis=-1)

            if (input_ids.flatten() == STOP_SPEECH_TOKEN).all():
                break

            attention_mask = np.concatenate(
                [attention_mask, np.ones((batch_size, 1), dtype=np.int64)], axis=1
            )
            position_ids = position_ids[:, -1:] + 1
            for j, (key, _) in enumerate(self.kv_inputs):
                past_key_values[key] = present_key_values[j]

        # Extract generated speech tokens cleanly (excluding START and STOP)
        if generate_tokens.shape[1] > 1 and int(generate_tokens[0, -1]) == STOP_SPEECH_TOKEN:
            speech_tokens = generate_tokens[:, 1:-1]
        else:
            speech_tokens = generate_tokens[:, 1:]

        if speech_tokens.shape[1] == 0:
            return np.zeros(int(SAMPLE_RATE * 0.25), dtype=np.float32)

        silence_tokens = np.full((speech_tokens.shape[0], 3), SILENCE_TOKEN, dtype=np.int64)
        full_tokens = np.concatenate([prompt_token, speech_tokens, silence_tokens], axis=1)

        wav = self.cond_decoder.run(
            None,
            dict(
                speech_tokens=full_tokens,
                speaker_embeddings=speaker_embeddings,
                speaker_features=speaker_features,
            ),
        )[0].squeeze(axis=0).astype(np.float32)

        # Note: conditional_decoder decodes [prompt_token + speech_tokens + silence].
        # Verify whether the prompt prefix needs trimming (25 tokens/sec => ~960 samples/token):
        # In Chatterbox-Turbo ONNX, conditional_decoder outputs ONLY the generated tokens
        # OR full tokens depending on export — check proportional length!
        prompt_tok_count = int(prompt_token.shape[1])
        gen_tok_count = int(speech_tokens.shape[1]) + 3
        expected_gen_samples = int(gen_tok_count * (SAMPLE_RATE / 25.0))
        expected_full_samples = int((prompt_tok_count + gen_tok_count) * (SAMPLE_RATE / 25.0))
        if (
            prompt_tok_count > 10
            and abs(len(wav) - expected_full_samples) < abs(len(wav) - expected_gen_samples)
        ):
            # Decoder included prompt audio at start — slice off exact prompt proportion
            trim_samples = int(round(len(wav) * (prompt_tok_count / (prompt_tok_count + gen_tok_count))))
            wav = wav[trim_samples:]

        return wav

    def synthesize_text(
        self,
        raw_text: str,
        speaker: Dict[str, np.ndarray],
        repetition_penalty: float = 1.2,
        temperature: float = 0.8,
        top_p: float = 0.95,
    ) -> np.ndarray:
        clean = sanitize_text_for_turbo(raw_text)
        chunks = split_into_chunks(clean, max_chars=240)
        parts: List[np.ndarray] = []
        pause = np.zeros(int(SAMPLE_RATE * 0.12), dtype=np.float32)
        for idx, chunk in enumerate(chunks):
            wav = self.synthesize_chunk(
                chunk,
                speaker,
                repetition_penalty=repetition_penalty,
                temperature=temperature,
                top_p=top_p,
            )
            if len(wav) > 0:
                if parts:
                    parts.append(pause)
                parts.append(wav)
        if not parts:
            return np.zeros(int(SAMPLE_RATE * 0.3), dtype=np.float32)
        out = np.concatenate(parts, axis=0)
        # Gentle fade-in/fade-out (10ms) to prevent clicks
        fade_len = min(int(SAMPLE_RATE * 0.01), len(out) // 4)
        if fade_len > 1:
            ramp = np.linspace(0.0, 1.0, fade_len, dtype=np.float32)
            out[:fade_len] *= ramp
            out[-fade_len:] *= ramp[::-1]
        return out


def main() -> None:
    parser = argparse.ArgumentParser(description="Chatterbox-Turbo ONNX (q4) CPU English TTS")
    parser.add_argument("--voice", default="turbo-male", help="turbo-male | turbo-female | turbo-clone")
    parser.add_argument("--ref-wav", default=None, help="Optional path to 5-10s reference voice WAV/MP3")
    parser.add_argument("--dtype", default=os.environ.get("CHATTERBOX_TURBO_DTYPE", "q4"), help="q4 | q8 | fp32")
    parser.add_argument("--text", default=None, help="Single text string to synthesize")
    parser.add_argument("--out", default=None, help="Output WAV path (for single text mode)")
    parser.add_argument("--batch-json", default=None, help="Path to JSON list of {text, out} jobs")
    parser.add_argument("--threads", type=int, default=None, help="CPU intra-op threads")
    parser.add_argument("--repetition-penalty", type=float, default=1.2)
    parser.add_argument("--temperature", type=float, default=0.8)
    parser.add_argument("--top-p", type=float, default=0.95)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()

    if args.seed is not None:
        np.random.seed(args.seed)

    ref_wav = resolve_reference_wav(args.voice, args.ref_wav)
    engine = ChatterboxTurboEngine(dtype=args.dtype, threads=args.threads)
    speaker = engine.encode_speaker(ref_wav)

    if args.batch_json:
        jobs = json.loads(Path(args.batch_json).read_text(encoding="utf-8"))
        if not isinstance(jobs, list) or not jobs:
            raise ValueError("--batch-json must contain a non-empty JSON array of {text, out}")
        t_batch = time.perf_counter()
        total_audio_sec = 0.0
        for i, job in enumerate(jobs):
            t_item = time.perf_counter()
            out_path = Path(job["out"])
            out_path.parent.mkdir(parents=True, exist_ok=True)
            wav = engine.synthesize_text(
                str(job.get("text", "")),
                speaker,
                repetition_penalty=args.repetition_penalty,
                temperature=args.temperature,
                top_p=args.top_p,
            )
            sf.write(str(out_path), wav, SAMPLE_RATE)
            dur = len(wav) / SAMPLE_RATE
            total_audio_sec += dur
            wall = time.perf_counter() - t_item
            log(f"Beat {i+1}/{len(jobs)}: {dur:.2f}s audio in {wall:.2f}s (RTF={wall/max(dur,0.01):.2f}x)")
        total_wall = time.perf_counter() - t_batch
        log(
            f"Batch complete: {len(jobs)} clips, {total_audio_sec:.2f}s audio in {total_wall:.2f}s "
            f"(avg RTF={total_wall/max(total_audio_sec,0.01):.2f}x)"
        )
        return

    if not args.text or not args.out:
        parser.error("Provide either --batch-json OR both --text and --out")

    t_gen = time.perf_counter()
    wav = engine.synthesize_text(
        args.text,
        speaker,
        repetition_penalty=args.repetition_penalty,
        temperature=args.temperature,
        top_p=args.top_p,
    )
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(out_path), wav, SAMPLE_RATE)
    dur = len(wav) / SAMPLE_RATE
    wall = time.perf_counter() - t_gen
    log(f"Saved {out_path.name} ({dur:.2f}s audio) in {wall:.2f}s (RTF={wall/max(dur,0.01):.2f}x)")


if __name__ == "__main__":
    main()
