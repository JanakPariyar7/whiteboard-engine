#!/usr/bin/env python3
"""
Unified Local Nepali TTS Sidecar for whiteboard-engine.
100% Free, Unlimited, Offline-Capable — zero Gemini/API token limits!

Supported voice IDs:
  - eka-v9            (ampixa/audio8-nepali ONNX v9 — Authentic Kathmandu accent, CPU ONNX, zero GPU/PyTorch!)
  - eka-v7            (ampixa/audio8-nepali ONNX v7 — Built-in voice, CPU ONNX)
  - piper-chitwan     (rhasspy/piper-voices ne_NP-chitwan-medium — ~60MB ultra-fast CPU ONNX)
  - piper-seto-bagh   (OpenVoiceOS-Model-Exports/vits-ne_np-seto_bagh-espeak — ~76MB CPU ONNX)
  - piper-kala        (ampixa/real-nepali-v0.2-kala — Kathmandu G2P / Piper ONNX)
  - piper-google-0    (rhasspy/piper-voices ne_NP-google-medium speaker 0)
  - piper-google-1    (rhasspy/piper-voices ne_NP-google-medium speaker 1)
  - ngo-male          (nepalgetonline/ngo-nepali-tts-v1 speaker=nepal_male — requires qwen-tts + torch)
  - ngo-female        (nepalgetonline/ngo-nepali-tts-v1 speaker=nepal_female — requires qwen-tts + torch)
  - mms-nep           (facebook/mms-tts-nep — requires transformers + torch)
  - chatterbox        (TelvoxAI/chatterbox-nepali-tts — requires chatterbox-tts + torch)
"""

import argparse
import importlib.util
import json
import os
import subprocess
import sys
import unicodedata
import urllib.request
from pathlib import Path


def has_pkg(name: str) -> bool:
    return importlib.util.find_spec(name) is not None


def download_file(url: str, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and dest.stat().st_size > 200:
        return
    tmp = dest.with_suffix(dest.suffix + ".part")
    req = urllib.request.Request(url, headers={"User-Agent": "whiteboard-engine-local-tts/1.0"})
    with urllib.request.urlopen(req, timeout=180) as resp, open(tmp, "wb") as f:
        while True:
            chunk = resp.read(1024 * 256)
            if not chunk:
                break
            f.write(chunk)
    tmp.replace(dest)


def run_piper_onnx(
    onnx_path: Path,
    config_path: Path,
    text: str,
    out_wav: Path,
    speaker_id: int | None = None,
) -> None:
    """Synthesize speech using piper-tts (pure CPU ONNX, blazing fast)."""
    import wave
    try:
        from piper_tts import PiperVoice
        from piper_tts.config import SynthesisConfig
    except ImportError:
        from piper import PiperVoice
        from piper.config import SynthesisConfig

    voice = PiperVoice.load(str(onnx_path), config_path=str(config_path))
    out_wav.parent.mkdir(parents=True, exist_ok=True)

    if hasattr(voice, "synthesize_wav"):
        syn_cfg = SynthesisConfig(speaker_id=speaker_id) if speaker_id is not None else SynthesisConfig()
        with wave.open(str(out_wav), "wb") as wf:
            voice.synthesize_wav(text, wf, syn_config=syn_cfg)
    else:
        with wave.open(str(out_wav), "wb") as wf:
            kwargs = {"speaker_id": speaker_id} if speaker_id is not None else {}
            voice.synthesize(text, wf, **kwargs)


def synthesize_piper_en_lessac(models_dir: Path, text: str, out_wav: Path) -> None:
    """Offline neural English Piper fallback (en_US-lessac-medium) so English videos NEVER go silent."""
    d = models_dir / "piper-en-lessac"
    onnx = d / "en_US-lessac-medium.onnx"
    cfg = d / "en_US-lessac-medium.onnx.json"
    base = "https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/medium"
    download_file(f"{base}/en_US-lessac-medium.onnx", onnx)
    download_file(f"{base}/en_US-lessac-medium.onnx.json", cfg)
    run_piper_onnx(onnx, cfg, text, out_wav)


def synthesize_piper_chitwan(models_dir: Path, text: str, out_wav: Path) -> None:
    d = models_dir / "piper-chitwan"
    onnx = d / "ne_NP-chitwan-medium.onnx"
    cfg = d / "ne_NP-chitwan-medium.onnx.json"
    base = "https://huggingface.co/rhasspy/piper-voices/resolve/main/ne/ne_NP/chitwan/medium"
    download_file(f"{base}/ne_NP-chitwan-medium.onnx", onnx)
    download_file(f"{base}/ne_NP-chitwan-medium.onnx.json", cfg)
    run_piper_onnx(onnx, cfg, text, out_wav)


def synthesize_piper_google(models_dir: Path, text: str, out_wav: Path, speaker_id: int = 0) -> None:
    d = models_dir / "piper-google"
    onnx = d / "ne_NP-google-medium.onnx"
    cfg = d / "ne_NP-google-medium.onnx.json"
    base = "https://huggingface.co/rhasspy/piper-voices/resolve/main/ne/ne_NP/google/medium"
    download_file(f"{base}/ne_NP-google-medium.onnx", onnx)
    download_file(f"{base}/ne_NP-google-medium.onnx.json", cfg)
    run_piper_onnx(onnx, cfg, text, out_wav, speaker_id=speaker_id)


def synthesize_piper_seto_bagh(models_dir: Path, text: str, out_wav: Path, speaker_id: int = 0) -> None:
    d = models_dir / "piper-seto-bagh"
    onnx = d / "model.onnx"
    cfg = d / "config.json"
    patched_cfg = d / "piper_config.json"
    base = "https://huggingface.co/OpenVoiceOS-Model-Exports/vits-ne_np-seto_bagh-espeak/resolve/main"
    download_file(f"{base}/model.onnx", onnx)
    download_file(f"{base}/config.json", cfg)
    meta = json.loads(cfg.read_text(encoding="utf-8"))
    if "espeak" not in meta:
        meta["espeak"] = {"voice": "ne"}
    if "phoneme_type" not in meta:
        meta["phoneme_type"] = "espeak"
    # OpenVoiceOS exports store phoneme_id_map values as scalar ints instead of [int] lists expected by piper-tts
    if isinstance(meta.get("phoneme_id_map"), dict):
        meta["phoneme_id_map"] = {
            k: (v if isinstance(v, list) else [int(v)])
            for k, v in meta["phoneme_id_map"].items()
        }
    patched_cfg.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    sid = speaker_id if meta.get("num_speakers", 1) > 1 else None
    run_piper_onnx(onnx, patched_cfg, text, out_wav, speaker_id=sid)


def synthesize_piper_kala(models_dir: Path, text: str, out_wav: Path, speaker: str = "kala") -> None:
    if has_pkg("kala_tts"):
        import kala_tts

        out_wav.parent.mkdir(parents=True, exist_ok=True)
        kala_tts.synthesize_to_file(text, str(out_wav), speaker=speaker)
        return

    # Direct ONNX fallback via piper-tts using ampixa/real-nepali-v0.2-kala
    d = models_dir / "piper-kala"
    onnx = d / "real_nepali_v02_kala.fp32.onnx"
    cfg = d / "config.json"
    base = "https://huggingface.co/ampixa/real-nepali-v0.2-kala/resolve/main"
    download_file(f"{base}/real_nepali_v02_kala.fp32.onnx", onnx)
    download_file(f"{base}/config.json", cfg)
    run_piper_onnx(onnx, cfg, text, out_wav, speaker_id=2)


def ensure_eka_repo(models_dir: Path, variant: str) -> Path:
    from huggingface_hub import snapshot_download

    eka_dir = models_dir / "eka-audio8-nepali"
    model_subdir = "onnx-v9" if variant == "v9" else "onnx"
    speak_py = eka_dir / "examples" / "speak.py"
    if not (speak_py.exists() and (eka_dir / model_subdir).exists()):
        eka_dir.mkdir(parents=True, exist_ok=True)
        snapshot_download(
            repo_id="ampixa/audio8-nepali",
            allow_patterns=[
                f"{model_subdir}/*",
                "runtime/*",
                "voices/*",
                "examples/*",
            ],
            local_dir=str(eka_dir),
        )
    return eka_dir


def synthesize_eka(
    models_dir: Path,
    text: str,
    out_wav: Path,
    variant: str = "v9",
    ref_wav: str | None = None,
    ref_text: str | None = None,
) -> None:
    eka_dir = ensure_eka_repo(models_dir, variant)
    speak_py = eka_dir / "examples" / "speak.py"
    out_wav.parent.mkdir(parents=True, exist_ok=True)

    cmd = [sys.executable, str(speak_py), "--text", text, "--out", str(out_wav)]
    if variant == "v9":
        cmd.extend(["--model", "v9"])
    if ref_wav and Path(ref_wav).exists() and ref_text:
        cmd.extend(["--ref", str(ref_wav), "--ref-text", ref_text])

    proc = subprocess.run(cmd, cwd=str(eka_dir), capture_output=True, text=True)
    if proc.returncode != 0 or not out_wav.exists():
        raise RuntimeError(
            f"Eka ({variant}) synthesis failed (exit {proc.returncode}): {(proc.stderr or proc.stdout).strip()[-400:]}"
        )


def synthesize_ngo(models_dir: Path, text: str, out_wav: Path, speaker: str = "nepal_male") -> None:
    if not (has_pkg("torch") and has_pkg("qwen_tts")):
        raise RuntimeError(
            "ngo-nepali-tts-v1 requires 'qwen-tts' and 'torch'. Click 'Install PyTorch Studio Engines' in API Keys & Settings or run: vendor/nepali-tts-venv/bin/pip install torch qwen-tts"
        )
    import soundfile as sf
    import torch
    from qwen_tts.inference.qwen3_tts_model import Qwen3TTSModel

    device = "cuda" if torch.cuda.is_available() else "cpu"
    dtype = torch.bfloat16 if device == "cuda" else torch.float32
    model = Qwen3TTSModel.from_pretrained(
        "nepalgetonline/ngo-nepali-tts-v1",
        device_map=device,
        dtype=dtype,
    )
    wavs, sr = model.generate_custom_voice(
        text=text,
        speaker=speaker,
        language="Auto",
        temperature=0.7,
        top_p=0.9,
    )
    out_wav.parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(out_wav), wavs[0], sr)


def synthesize_mms_nep(models_dir: Path, text: str, out_wav: Path) -> None:
    if not (has_pkg("torch") and has_pkg("transformers")):
        raise RuntimeError(
            "Meta MMS-TTS Nepali requires 'torch' and 'transformers'. Click 'Install PyTorch Studio Engines' in Settings or run: vendor/nepali-tts-venv/bin/pip install torch transformers"
        )
    import soundfile as sf
    import torch
    from transformers import AutoTokenizer, VitsModel

    model = VitsModel.from_pretrained("facebook/mms-tts-nep")
    tokenizer = AutoTokenizer.from_pretrained("facebook/mms-tts-nep")
    inputs = tokenizer(text, return_tensors="pt")
    with torch.no_grad():
        output = model(**inputs).waveform
    out_wav.parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(out_wav), output.squeeze().cpu().numpy(), model.config.sampling_rate)


def synthesize_chatterbox(
    models_dir: Path, text: str, out_wav: Path, ref_wav: str | None = None
) -> None:
    if not (has_pkg("torch") and has_pkg("chatterbox")):
        raise RuntimeError(
            "Chatterbox Nepali requires 'torch' and 'chatterbox-tts'. Install into vendor/nepali-tts-venv first."
        )
    import soundfile as sf
    import torch
    from chatterbox.mtl_tts import ChatterboxMultilingualTTS

    device = "cuda" if torch.cuda.is_available() else "cpu"
    model = ChatterboxMultilingualTTS.from_pretrained(device=device)
    kwargs = {"language_id": "ne"}
    if ref_wav and Path(ref_wav).exists():
        kwargs["audio_prompt_path"] = ref_wav
    wav = model.generate(text, **kwargs)
    out_wav.parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(out_wav), wav.squeeze().cpu().numpy(), model.sr)


def status_report(models_dir: Path) -> dict:
    return {
        "python": sys.version.split()[0],
        "packages": {
            "piper": has_pkg("piper"),
            "onnxruntime": has_pkg("onnxruntime"),
            "huggingface_hub": has_pkg("huggingface_hub"),
            "kala_tts": has_pkg("kala_tts"),
            "torch": has_pkg("torch"),
            "qwen_tts": has_pkg("qwen_tts"),
            "transformers": has_pkg("transformers"),
            "chatterbox": has_pkg("chatterbox"),
        },
        "downloaded": {
            "eka-v9": (models_dir / "eka-audio8-nepali" / "onnx-v9").exists(),
            "eka-v7": (models_dir / "eka-audio8-nepali" / "onnx").exists(),
            "piper-chitwan": (models_dir / "piper-chitwan" / "ne_NP-chitwan-medium.onnx").exists(),
            "piper-seto-bagh": (models_dir / "piper-seto-bagh" / "model.onnx").exists(),
            "piper-kala": has_pkg("kala_tts") or (models_dir / "piper-kala" / "real_nepali_v02_kala.fp32.onnx").exists(),
            "piper-google": (models_dir / "piper-google" / "ne_NP-google-medium.onnx").exists(),
        },
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Local Nepali TTS Sidecar")
    parser.add_argument("--status", action="store_true", help="Print JSON status of installed runtimes & models")
    parser.add_argument("--voice", default="piper-kala", help="Local Nepali voice ID")
    parser.add_argument("--text", default="", help="Nepali Devanagari text to speak")
    parser.add_argument("--out", default="", help="Output WAV file path")
    parser.add_argument("--models-dir", default="output/_nepali_tts_models", help="Cache directory for ONNX/model files")
    parser.add_argument("--ref-wav", default=os.environ.get("NEPALI_CLONE_REF_WAV", ""), help="Optional reference WAV for cloning")
    parser.add_argument("--ref-text", default=os.environ.get("NEPALI_CLONE_REF_TEXT", ""), help="Transcript of reference WAV")
    args = parser.parse_args()

    models_dir = Path(args.models_dir).resolve()
    models_dir.mkdir(parents=True, exist_ok=True)

    if args.status:
        print(json.dumps(status_report(models_dir)))
        return

    text = unicodedata.normalize("NFC", args.text).strip()
    if not text or not args.out:
        parser.error("--text and --out are required unless --status is passed")

    out_wav = Path(args.out).resolve()
    v = args.voice.strip().lower()

    if v == "eka-v9":
        synthesize_eka(models_dir, text, out_wav, variant="v9", ref_wav=args.ref_wav, ref_text=args.ref_text)
    elif v == "eka-v7":
        synthesize_eka(models_dir, text, out_wav, variant="v7", ref_wav=args.ref_wav, ref_text=args.ref_text)
    elif v == "piper-en-lessac":
        synthesize_piper_en_lessac(models_dir, text, out_wav)
    elif v == "piper-chitwan":
        synthesize_piper_chitwan(models_dir, text, out_wav)
    elif v == "piper-seto-bagh":
        synthesize_piper_seto_bagh(models_dir, text, out_wav)
    elif v == "piper-kala":
        synthesize_piper_kala(models_dir, text, out_wav, speaker="kala")
    elif v == "piper-kala-barsha":
        synthesize_piper_kala(models_dir, text, out_wav, speaker="barsha")
    elif v.startswith("piper-google-"):
        sid = int(v.split("-")[-1]) if v.split("-")[-1].isdigit() else 0
        synthesize_piper_google(models_dir, text, out_wav, speaker_id=sid)
    elif v == "ngo-male":
        synthesize_ngo(models_dir, text, out_wav, speaker="nepal_male")
    elif v == "ngo-female":
        synthesize_ngo(models_dir, text, out_wav, speaker="nepal_female")
    elif v == "mms-nep":
        synthesize_mms_nep(models_dir, text, out_wav)
    elif v == "chatterbox":
        synthesize_chatterbox(models_dir, text, out_wav, ref_wav=args.ref_wav)
    else:
        raise ValueError(f"Unknown local Nepali voice: {v}")

    if not out_wav.exists() or out_wav.stat().st_size < 100:
        raise RuntimeError(f"Local Nepali TTS ({v}) produced empty output WAV")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"[local_nepali_tts] ERROR: {exc}", file=sys.stderr)
        sys.exit(1)
