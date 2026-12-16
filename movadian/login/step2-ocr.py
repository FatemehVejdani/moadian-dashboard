from __future__ import annotations
import argparse
import csv
import hashlib
import json
import logging
import math
import os
import platform
import sys
import time
import unicodedata
import warnings
from collections import Counter, defaultdict
from dataclasses import dataclass
from importlib import metadata
from pathlib import Path
import cv2
import numpy as np
import re
import threading

warnings.filterwarnings("ignore", message=".*pin_memory.*", category=UserWarning)

LOG = logging.getLogger("ocr_eval")
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".bmp", ".tif", ".tiff", ".webp"}
BASELINE = "original"
NAN = float("nan")
CONF_BIN_EDGES = [0.0, 0.2, 0.4, 0.6, 0.8, 1.0]
# Extra configs that run ONLY when named in --configs (default config list is unchanged).
OPT_IN_CONFIGS = ("direct",)


# --------------------------------------------------------------------------
# Image I/O
# --------------------------------------------------------------------------
def _composite_on_white(raw: np.ndarray) -> np.ndarray:
    """BGRA (uint8/uint16) -> BGR uint8, alpha-blended over white."""
    scale = 65535.0 if raw.dtype == np.uint16 else 255.0
    rgb = raw[:, :, :3].astype(np.float32) / scale
    alpha = raw[:, :, 3:4].astype(np.float32) / scale
    out = rgb * alpha + (1.0 - alpha)
    return np.clip(out * 255.0 + 0.5, 0, 255).astype(np.uint8)


def load_image(path: Path) -> np.ndarray:
    """Load an image as 3-channel uint8 BGR. Uses imdecode so non-ASCII Windows paths work.

    IMREAD_COLOR applies EXIF orientation but silently drops the alpha channel, which
    turns black-text-on-transparent PNGs into black-on-black. If the file has alpha,
    it is composited over white instead.
    """
    if not path.is_file():
        raise FileNotFoundError(f"not a file: {path}")
    if path.suffix.lower() not in IMAGE_EXTS:
        raise ValueError(f"unsupported extension: {path.suffix}")
    data = np.fromfile(str(path), dtype=np.uint8)
    if data.size == 0:
        raise ValueError("file is empty")
    img = cv2.imdecode(data, cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError("file could not be decoded as an image")
    raw = cv2.imdecode(data, cv2.IMREAD_UNCHANGED)
    if (raw is not None and raw.ndim == 3 and raw.shape[2] == 4
            and raw.dtype in (np.uint8, np.uint16)):
        img = _composite_on_white(raw)
    return img


# --------------------------------------------------------------------------
# Preprocessing variants. The baseline is always the untouched image.
# Parameters are untuned defaults: treat them as hypotheses to test, not facts.
# --------------------------------------------------------------------------
def _gray(img: np.ndarray) -> np.ndarray:
    return img if img.ndim == 2 else cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)


def _gray_x2(img: np.ndarray) -> np.ndarray:
    return cv2.resize(_gray(img), None, fx=2, fy=2, interpolation=cv2.INTER_CUBIC)


def _gray_clahe(img: np.ndarray) -> np.ndarray:
    # Coarse tile grid because small images have few pixels per tile.
    return cv2.createCLAHE(clipLimit=2.0, tileGridSize=(4, 4)).apply(_gray(img))


def _gray_denoise(img: np.ndarray) -> np.ndarray:
    # Low h: higher values can erase thin strokes on tiny text.
    return cv2.fastNlMeansDenoising(_gray(img), None, h=7,
                                    templateWindowSize=7, searchWindowSize=21)


def _gray_otsu(img: np.ndarray) -> np.ndarray:
    # Hard black/white split: removes a noisy or colored background entirely
    # instead of just softening it, at the cost of sometimes losing faint strokes.
    g = _gray(img)
    _, th = cv2.threshold(g, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    return th


def _gray_otsu_morph(img: np.ndarray) -> np.ndarray:
    # Otsu + a small opening pass to strip thin interference lines/dots that
    # captchas often overlay on the text, without eroding thicker strokes.
    th = _gray_otsu(img)
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2, 2))
    return cv2.morphologyEx(th, cv2.MORPH_OPEN, kernel)


PREPROCESSORS = {
    "original": lambda im: im,
    "gray": _gray,
    "gray_x2": _gray_x2,
    "gray_clahe": _gray_clahe,
    "gray_denoise": _gray_denoise,
    "gray_otsu": _gray_otsu,
    "gray_otsu_morph": _gray_otsu_morph,
}


# --------------------------------------------------------------------------
# OCR engine wrapper (swap this class to benchmark another engine)
# --------------------------------------------------------------------------
@dataclass
class Prediction:
    text: str
    min_conf: float   # NaN when the model produced no score (nothing detected / failure)
    mean_conf: float
    error: str = ""


def fmt_conf(c: float) -> str:
    """0.82 -> '0.82 (82%)'. NaN -> 'n/a'. This is a model score, not P(correct)."""
    return "n/a" if c is None or math.isnan(c) else f"{c:.2f} ({c:.0%})"


def reading_order(results: list) -> list:
    """Order EasyOCR boxes top-to-bottom by line, then left-to-right within a line.

    Boxes join a line when their vertical overlap is at least half the smaller height.
    (Sorting by left edge alone interleaves words of multi-line images.)
    """
    if len(results) <= 1:
        return list(results)
    items = []
    for r in results:
        xs = [p[0] for p in r[0]]
        ys = [p[1] for p in r[0]]
        items.append((r, min(xs), min(ys), max(ys)))
    items.sort(key=lambda t: (t[2] + t[3]) / 2)
    lines: list[dict] = []
    for it in items:
        placed = False
        for ln in lines:
            overlap = min(ln["y1"], it[3]) - max(ln["y0"], it[2])
            smaller = min(ln["y1"] - ln["y0"], it[3] - it[2])
            if smaller > 0 and overlap >= 0.5 * smaller:
                ln["items"].append(it)
                ln["y0"], ln["y1"] = min(ln["y0"], it[2]), max(ln["y1"], it[3])
                placed = True
                break
        if not placed:
            lines.append({"y0": it[2], "y1": it[3], "items": [it]})
    lines.sort(key=lambda ln: (ln["y0"] + ln["y1"]) / 2)
    return [t[0] for ln in lines for t in sorted(ln["items"], key=lambda t: t[1])]


class EasyOcrEngine:
    def __init__(self, allowlist: str | None, join_sep: str):
        import easyocr  # imported lazily so --help works without it

        LOG.info("Loading EasyOCR model (first run downloads weights)...")
        self.reader = easyocr.Reader(["en"], gpu=False, verbose=False, quantize=(os.environ.get("OCR_QUANTIZE", "1") != "0"))
        self.allowlist = allowlist or None
        self.join_sep = join_sep

    def read(self, img: np.ndarray, direct: bool = False) -> Prediction:
        if direct:
            # Whole image -> recognizer, skipping EasyOCR's text-box detector
            # (the detector can drop characters of short single-line text).
            h, w = img.shape[:2]
            results = self.reader.recognize(
                _gray(img), horizontal_list=[[0, w, 0, h]], free_list=[],
                allowlist=self.allowlist)
        else:
            results = self.reader.readtext(
                img, detail=1, paragraph=False, allowlist=self.allowlist
            )
        if not results:
            return Prediction("", NAN, NAN)
        results = reading_order(results)
        confs = [float(r[2]) for r in results]
        text = self.join_sep.join(r[1] for r in results)
        return Prediction(text, min(confs), sum(confs) / len(confs))


def build_engine(args: argparse.Namespace) -> EasyOcrEngine:
    return EasyOcrEngine(args.allowlist, args.join_sep)


def run_cfg(engine, img: np.ndarray, cfg: str) -> Prediction:
    if cfg == "direct":
        return engine.read(img, direct=True)
    return engine.read(PREPROCESSORS[cfg](img))


# --------------------------------------------------------------------------
# Metrics
# --------------------------------------------------------------------------
def clean_ocr_text(text: str) -> str:
    return re.sub(r'[^a-zA-Z0-9]', '', text)


def normalize(text: str, ignore_space: bool = False) -> str:
    """Unicode NFC + whitespace normalisation. Case is NEVER changed here."""
    text = unicodedata.normalize("NFC", text)
    return "".join(text.split()) if ignore_space else " ".join(text.split())


def hyp_text(raw: str, args) -> str:
    """Prediction text used for scoring. With --expected-len the text is reduced to
    letters/digits first (the captcha alphabet), exactly as `predict` displays it."""
    t = normalize(raw, args.ignore_space)
    return clean_ocr_text(t) if getattr(args, "expected_len", None) else t


def levenshtein_ops(ref: str, hyp: str) -> tuple[int, list[tuple[str, str]]]:
    """Edit distance plus the edit operations as (ref_char, hyp_char) pairs.

    ("t", "r") = substitution, ("t", "") = deletion, ("", "r") = insertion.
    """
    n, m = len(ref), len(hyp)
    dp = [[0] * (m + 1) for _ in range(n + 1)]
    for i in range(n + 1):
        dp[i][0] = i
    for j in range(m + 1):
        dp[0][j] = j
    for i in range(1, n + 1):
        for j in range(1, m + 1):
            cost = 0 if ref[i - 1] == hyp[j - 1] else 1
            dp[i][j] = min(dp[i - 1][j] + 1, dp[i][j - 1] + 1,
                           dp[i - 1][j - 1] + cost)
    ops: list[tuple[str, str]] = []
    i, j = n, m
    while i > 0 or j > 0:
        if i > 0 and j > 0 and dp[i][j] == dp[i - 1][j - 1] + (ref[i - 1] != hyp[j - 1]):
            if ref[i - 1] != hyp[j - 1]:
                ops.append((ref[i - 1], hyp[j - 1]))
            i, j = i - 1, j - 1
        elif i > 0 and dp[i][j] == dp[i - 1][j] + 1:
            ops.append((ref[i - 1], ""))
            i -= 1
        else:
            ops.append(("", hyp[j - 1]))
            j -= 1
    return dp[n][m], ops[::-1]


def count_case_substitutions(ops) -> int:
    """Substitutions that differ only in letter case (e.g. 'o' -> 'O')."""
    return sum(1 for a, b in ops if a and b and a != b and a.lower() == b.lower())


def wilson_interval(k: int, n: int, z: float = 1.96) -> tuple[float, float]:
    if n == 0:
        return 0.0, 0.0
    p = k / n
    denom = 1 + z * z / n
    centre = (p + z * z / (2 * n)) / denom
    half = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / denom
    return max(0.0, centre - half), min(1.0, centre + half)


def sign_test_p(wins: int, losses: int) -> float:
    """Two-sided exact sign test on paired wins/losses (ties excluded)."""
    n = wins + losses
    if n == 0:
        return 1.0
    k = min(wins, losses)
    tail = sum(math.comb(n, i) for i in range(k + 1)) / 2 ** n
    return min(1.0, 2 * tail)


def auroc(scores: list[float], labels: list[bool]) -> float | None:
    """P(score of a random correct prediction > score of a random wrong one)."""
    pos = [s for s, l in zip(scores, labels) if l]
    neg = [s for s, l in zip(scores, labels) if not l]
    if not pos or not neg:
        return None
    total = sum((p > q) + 0.5 * (p == q) for p in pos for q in neg)
    return total / (len(pos) * len(neg))


# --------------------------------------------------------------------------
# Dataset
# --------------------------------------------------------------------------
@dataclass
class Sample:
    filename: str
    path: Path
    ref: str


@dataclass
class Row:
    filename: str
    config: str
    ref: str
    pred: str
    dist: int
    ops: list
    min_conf: float
    mean_conf: float
    error: str
    dist_ci: int = 0          # edit distance after lower-casing both sides
    case_subs: int = 0        # substitutions that differ only by case
    seconds: float = 0.0

    @property
    def exact(self) -> bool:
        return self.dist == 0

    @property
    def exact_ci(self) -> bool:
        return self.dist_ci == 0


def load_labels(image_dir: Path, labels_csv: Path, args, skipped: list | None = None) -> list[Sample]:
    if not image_dir.is_dir():
        raise NotADirectoryError(f"image directory not found: {image_dir}")
    if not labels_csv.is_file():
        raise FileNotFoundError(f"labels file not found: {labels_csv}")
    skipped = skipped if skipped is not None else []
    samples, seen = [], set()

    def skip(lineno, name, reason):
        LOG.warning("labels line %d: %s (%s), skipped", lineno, reason, name or "-")
        skipped.append({"line": lineno, "filename": name, "reason": reason})

    with labels_csv.open(newline="", encoding="utf-8-sig") as fh:
        reader = csv.DictReader(fh)
        if not reader.fieldnames or not {"filename", "text"} <= set(reader.fieldnames):
            raise ValueError("labels CSV must have columns: filename,text")
        for lineno, row in enumerate(reader, start=2):
            name = (row["filename"] or "").strip()
            ref = normalize(row["text"] or "", args.ignore_space)
            if not name or not ref:
                skip(lineno, name, "empty filename or text")
                continue
            if name in seen:
                skip(lineno, name, "duplicate filename")
                continue
            path = image_dir / name
            if not path.is_file():
                skip(lineno, name, "image missing")
                continue
            seen.add(name)
            samples.append(Sample(name, path, ref))
    LOG.info("Loaded %d labeled samples (%d label rows skipped)", len(samples), len(skipped))
    return samples


# --------------------------------------------------------------------------
# Scoring and summaries
# --------------------------------------------------------------------------
def score_one(engine, img, sample: Sample, cfg: str, args) -> Row:
    t0 = time.perf_counter()
    try:
        pred = run_cfg(engine, img, cfg)
    except Exception as exc:  # keep going; the error is recorded, not hidden
        LOG.warning("%s [%s]: OCR failed: %s", sample.filename, cfg, exc)
        pred = Prediction("", NAN, NAN, error=str(exc))
    seconds = time.perf_counter() - t0
    hyp = hyp_text(pred.text, args)
    dist, ops = levenshtein_ops(sample.ref, hyp)
    dist_ci = dist if dist == 0 else levenshtein_ops(sample.ref.lower(), hyp.lower())[0]
    return Row(sample.filename, cfg, sample.ref, hyp, dist, ops,
               pred.min_conf, pred.mean_conf, pred.error,
               dist_ci, count_case_substitutions(ops), seconds)


def summarize(rows: list[Row], configs: list[str]) -> list[dict]:
    by_cfg = defaultdict(list)
    for r in rows:
        by_cfg[r.config].append(r)
    base = {r.filename: r.dist for r in by_cfg.get(BASELINE, [])}
    base_rows = by_cfg.get(BASELINE, [])
    base_len = sum(len(r.ref) for r in base_rows)
    base_cer = sum(r.dist for r in base_rows) / base_len if base_len else 0.0
    alpha = 0.05 / max(1, len(configs) - 1)  # Bonferroni over the candidates tried
    out = []
    for cfg in configs:
        rs = by_cfg[cfg]
        n = len(rs)
        exact = sum(r.exact for r in rs)
        ref_len = sum(len(r.ref) for r in rs)
        ok = [r for r in rs if not r.error]
        ok_len = sum(len(r.ref) for r in ok)
        lo, hi = wilson_interval(exact, n)
        wins = sum(r.dist < base[r.filename] for r in rs if r.filename in base)
        losses = sum(r.dist > base[r.filename] for r in rs if r.filename in base)
        cer = sum(r.dist for r in rs) / ref_len if ref_len else 0.0
        p = sign_test_p(wins, losses)
        if cfg == BASELINE:
            verdict = "baseline"
        elif cer < base_cer and wins > losses and p < alpha:
            verdict = "measurable benefit"
        else:
            verdict = "no demonstrated benefit: reject"
        out.append({
            "config": cfg, "n": n,
            "exact_acc": exact / n if n else 0.0,
            "exact_ci95_lo": lo, "exact_ci95_hi": hi,
            "cer": cer,
            "cer_excl_ocr_failures": sum(r.dist for r in ok) / ok_len if ok_len else 0.0,
            "exact_acc_ignoring_case": sum(r.exact_ci for r in rs) / n if n else 0.0,
            "cer_ignoring_case": sum(r.dist_ci for r in rs) / ref_len if ref_len else 0.0,
            "wrong_only_by_case": sum(r.exact_ci and not r.exact for r in rs),
            "case_substitutions": sum(r.case_subs for r in rs),
            "empty_pred": sum(not r.pred for r in rs),
            "ocr_errors": sum(bool(r.error) for r in rs),
            "mean_seconds": sum(r.seconds for r in rs) / n if n else 0.0,
            "better_than_baseline": wins if cfg != BASELINE else "",
            "worse_than_baseline": losses if cfg != BASELINE else "",
            "sign_test_p": p if cfg != BASELINE else "",
            "verdict": verdict,
        })
    return out


def confidence_report(rows: list[Row], configs: list[str]) -> tuple[list[dict], list[dict]]:
    """Compare model confidence (mean over boxes) with exact-match correctness."""
    per_cfg, bins_out = [], []
    nb = len(CONF_BIN_EDGES) - 1
    for cfg in configs:
        rs = [r for r in rows if r.config == cfg and not math.isnan(r.mean_conf)]
        scores = [r.mean_conf for r in rs]
        labels = [r.exact for r in rs]
        buckets = [[] for _ in range(nb)]
        for r in rs:
            buckets[min(int(r.mean_conf * nb), nb - 1)].append(r)
        ece = 0.0
        for b, members in enumerate(buckets):
            if not members:
                continue
            acc = sum(m.exact for m in members) / len(members)
            mc = sum(m.mean_conf for m in members) / len(members)
            ece += len(members) / len(rs) * abs(acc - mc)
            bins_out.append({"config": cfg,
                             "conf_bin": f"[{CONF_BIN_EDGES[b]:.1f}, {CONF_BIN_EDGES[b + 1]:.1f}"
                                         + ("]" if b == nb - 1 else ")"),
                             "n": len(members), "mean_confidence": mc, "exact_accuracy": acc})
        right = [s for s, l in zip(scores, labels) if l]
        wrong = [s for s, l in zip(scores, labels) if not l]
        per_cfg.append({
            "config": cfg, "n_with_confidence": len(rs),
            "n_without_confidence": sum(1 for r in rows if r.config == cfg) - len(rs),
            "mean_conf_when_exact": sum(right) / len(right) if right else None,
            "mean_conf_when_wrong": sum(wrong) / len(wrong) if wrong else None,
            "auroc_conf_vs_exact": auroc(scores, labels),
            "ece_5bin": ece if rs else None,
        })
    return per_cfg, bins_out


def confusion_table(rows: list[Row]) -> list[dict]:
    counts: Counter = Counter()
    for r in rows:
        for ref_c, hyp_c in r.ops:
            counts[(r.config, ref_c or "<insert>", hyp_c or "<delete>")] += 1
    return [{"config": c, "reference_char": a, "predicted_char": b, "count": k}
            for (c, a, b), k in sorted(counts.items(), key=lambda kv: (kv[0][0], -kv[1]))]


def review_queue(rows: list[Row], configs: list[str], conf_threshold: float | None):
    by_img = defaultdict(dict)
    for r in rows:
        by_img[r.filename][r.config] = r
    queue = []
    for name, per_cfg in by_img.items():
        reasons = []
        preds = {r.pred for r in per_cfg.values()}
        if len(preds) > 1:
            reasons.append("variants_disagree")
        if any(not r.pred for r in per_cfg.values()):
            reasons.append("empty_prediction")
        if conf_threshold is not None and any(r.min_conf < conf_threshold for r in per_cfg.values()):
            reasons.append(f"min_conf<{conf_threshold}")
        if reasons:
            entry = {"filename": name, "reasons": ";".join(reasons)}
            for c in configs:
                if c in per_cfg:
                    entry[f"pred_{c}"] = per_cfg[c].pred
            queue.append(entry)
    return queue


def flag_quality(rows: list[Row], flagged: set[str]) -> dict:
    """How well does the review flag catch baseline errors? (measured, not assumed)"""
    base = [r for r in rows if r.config == BASELINE]
    errs = [r for r in base if not r.exact]
    fl = [r for r in base if r.filename in flagged]
    unfl = [r for r in base if r.filename not in flagged]
    return {
        "flagged": len(fl),
        "baseline_error_rate_flagged": (sum(not r.exact for r in fl) / len(fl)) if fl else None,
        "baseline_error_rate_unflagged": (sum(not r.exact for r in unfl) / len(unfl)) if unfl else None,
        "baseline_errors_caught": (sum(r.filename in flagged for r in errs) / len(errs)) if errs else None,
    }


def write_csv(path: Path, rows: list[dict], default_fields: list[str] | None = None) -> None:
    if not rows and not default_fields:
        return
    fields = list({k: None for r in rows for k in r}) if rows else default_fields
    with path.open("w", newline="", encoding="utf-8-sig") as fh:
        w = csv.DictWriter(fh, fieldnames=fields)
        w.writeheader()
        w.writerows(rows)


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def pkg_version(name: str) -> str:
    try:
        return metadata.version(name)
    except metadata.PackageNotFoundError:
        return "not installed"


def parse_configs(spec: str | None) -> list[str]:
    configs = [c.strip() for c in spec.split(",")] if spec else list(PREPROCESSORS)
    unknown = [c for c in configs if c not in PREPROCESSORS and c not in OPT_IN_CONFIGS]
    if unknown:
        raise ValueError(f"unknown config(s) {unknown}; choose from "
                         f"{list(PREPROCESSORS) + list(OPT_IN_CONFIGS)}")
    if BASELINE not in configs:
        configs.insert(0, BASELINE)  # baseline is mandatory
    return configs


def _blank_nan(x):
    return "" if isinstance(x, float) and math.isnan(x) else x


def _json_clean(obj):
    if isinstance(obj, float) and (math.isnan(obj) or math.isinf(obj)):
        return None
    if isinstance(obj, dict):
        return {k: _json_clean(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_json_clean(v) for v in obj]
    return obj


# --------------------------------------------------------------------------
# Commands
# --------------------------------------------------------------------------
def split_bucket(filename: str, seed: str) -> int:
    """Stable 0-99 bucket per filename: a file never moves between splits when data is added."""
    h = hashlib.sha256(f"{seed}:{filename}".encode("utf-8")).hexdigest()
    return int(h[:8], 16) % 100


# --------------------------------------------------------------------------
# P(exact): estimated probability that the WHOLE string is exactly correct.
# NOT EasyOCR's score. A regularised logistic model over per-candidate features
# (agreement across preprocessing variants, confidences, length), fitted on
# labeled dev data with image-grouped cross-validation.
# Labelled "calibrated" only with enough data; otherwise "heuristic".
# --------------------------------------------------------------------------
P_FEATURES = ["votes_frac", "base_agrees", "logit_mean_conf", "logit_min_conf",
              "log_len", "n_distinct"]
MIN_CAL_IMAGES = 200   # below this the score is labelled "heuristic"
MIN_CAL_CLASS = 30     # need this many correct AND wrong candidates
CV_FOLDS = 5


def _logit(p: float, eps: float = 1e-3) -> float:
    p = min(max(p, eps), 1 - eps)
    return math.log(p / (1 - p))


def _sigmoid(z):
    return 1.0 / (1.0 + np.exp(-np.clip(z, -30.0, 30.0)))


def build_candidates(obs, configs, expected_len: int | None = None) -> dict:
    """obs: iterable of (config, text, mean_conf, min_conf) for ONE image.
    Returns {distinct non-empty string: feature vector}. With expected_len, strings
    of any other length are discarded (they cannot be the answer)."""
    groups = defaultdict(list)
    for cfg, text, mc, nc in obs:
        if text and not math.isnan(mc) and (not expected_len or len(text) == expected_len):
            groups[text].append((cfg, mc, nc))
    return {t: [len(s) / len(configs),
                float(any(c == BASELINE for c, _, _ in s)),
                _logit(max(m for _, m, _ in s)),
                _logit(max(n for _, _, n in s)),
                math.log(len(t)),
                float(len(groups))]
            for t, s in groups.items()}


def training_table(rows: list[Row], configs: list[str], expected_len: int | None = None):
    by_img = defaultdict(list)
    for r in rows:
        by_img[r.filename].append(r)
    X, y, g = [], [], []
    for name, rs in by_img.items():
        cands = build_candidates([(r.config, r.pred, r.mean_conf, r.min_conf) for r in rs],
                                 configs, expected_len)
        for text, x in cands.items():
            X.append(x)
            y.append(float(text == rs[0].ref))   # exact, case-sensitive
            g.append(name)
    return np.array(X, dtype=float), np.array(y, dtype=float), g


def _fit_logistic(X, y, l2):
    """L2-regularised logistic regression (Newton/IRLS) on standardised features."""
    mu, sd = X.mean(axis=0), X.std(axis=0)
    sd[sd < 1e-9] = 1.0
    A = np.hstack([np.ones((len(X), 1)), (X - mu) / sd])
    reg = np.eye(A.shape[1]) * l2
    reg[0, 0] = 0.0                                  # do not penalise the intercept
    w = np.zeros(A.shape[1])
    for _ in range(100):
        p = _sigmoid(A @ w)
        grad = A.T @ (p - y) + reg @ w
        hess = (A.T * (p * (1 - p))) @ A + reg + 1e-9 * np.eye(A.shape[1])
        step = np.linalg.solve(hess, grad)
        w -= step
        if np.max(np.abs(step)) < 1e-8:
            break
    return mu, sd, w


def _apply(mu, sd, w, X):
    return _sigmoid(w[0] + ((np.asarray(X, dtype=float) - mu) / sd) @ w[1:])


def _model_p(model: dict, X):
    return _apply(np.array(model["mu"]), np.array(model["sd"]), np.array(model["w"]), X)


def _grouped_oof(X, y, groups, l2, k=CV_FOLDS):
    """Out-of-fold probabilities; all candidates of one image stay in one fold."""
    fold = np.array([split_bucket(g, "p-exact-cv") % k for g in groups])
    oof = np.full(len(y), np.nan)
    for f in range(k):
        te = fold == f
        if not te.any() or te.all():
            continue
        mu, sd, w = _fit_logistic(X[~te], y[~te], l2)
        oof[te] = _apply(mu, sd, w, X[te])
    oof[np.isnan(oof)] = y.mean()
    return oof


def prob_metrics(p, y):
    p = np.clip(np.asarray(p, dtype=float), 1e-6, 1 - 1e-6)
    y = np.asarray(y, dtype=float)
    if len(y) == 0:
        return {"n": 0, "brier": None, "log_loss": None, "ece_5bin": None, "auroc": None}, []
    nb = len(CONF_BIN_EDGES) - 1
    bins = np.minimum((p * nb).astype(int), nb - 1)
    ece, table = 0.0, []
    for b in range(nb):
        m = bins == b
        if not m.any():
            continue
        acc, mp = float(y[m].mean()), float(p[m].mean())
        lo, hi = wilson_interval(int(y[m].sum()), int(m.sum()))
        ece += float(m.mean()) * abs(acc - mp)
        table.append({"bin": f"[{CONF_BIN_EDGES[b]:.1f}, {CONF_BIN_EDGES[b + 1]:.1f}"
                             + ("]" if b == nb - 1 else ")"),
                      "n": int(m.sum()), "mean_p": mp, "observed_exact": acc,
                      "observed_ci95_lo": lo, "observed_ci95_hi": hi})
    metrics = {"n": len(y),
               "brier": float(np.mean((p - y) ** 2)),
               "log_loss": float(-np.mean(y * np.log(p) + (1 - y) * np.log(1 - p))),
               "ece_5bin": ece,
               "auroc": auroc(list(p), [bool(v) for v in y])}
    return metrics, table


def run_settings(args, configs) -> dict:
    return {"configs": list(configs), "ignore_space": bool(args.ignore_space),
            "allowlist": args.allowlist or "", "join_sep": args.join_sep,
            "expected_len": getattr(args, "expected_len", None) or 0,
            "easyocr": pkg_version("easyocr")}


def settings_problem(model: dict, cur: dict) -> str:
    old = model["settings"]
    return ", ".join(k for k in ("configs", "ignore_space", "allowlist", "join_sep", "expected_len")
                     if old.get(k) != cur[k])


def load_p_model(path) -> dict:
    m = json.loads(Path(path).read_text(encoding="utf-8"))
    if m.get("features") != P_FEATURES:
        raise ValueError("P(exact) model was built with different features; refit it")
    if m["settings"].get("easyocr") != pkg_version("easyocr"):
        LOG.warning("P(exact) model was fitted with easyocr %s, now %s: re-check calibration",
                    m["settings"].get("easyocr"), pkg_version("easyocr"))
    return m


def fit_p_model(X, y, groups, settings, n_images):
    best = None
    for l2 in (0.1, 1.0, 10.0):                      # chosen by out-of-fold log loss
        oof = _grouped_oof(X, y, groups, l2)
        ll = prob_metrics(oof, y)[0]["log_loss"]
        if best is None or ll < best[0]:
            best = (ll, l2, oof)
    mu, sd, w = _fit_logistic(X, y, best[1])
    n_pos = int(y.sum())
    n_neg = len(y) - n_pos
    kind = ("calibrated" if n_images >= MIN_CAL_IMAGES and min(n_pos, n_neg) >= MIN_CAL_CLASS
            else "heuristic")
    return {"version": 1, "features": P_FEATURES, "mu": mu.tolist(), "sd": sd.tolist(),
            "w": w.tolist(), "l2": best[1], "kind": kind, "n_images": n_images,
            "n_candidates": len(y), "n_correct": n_pos, "n_wrong": n_neg,
            "settings": settings}, best[2]


def p_exact_for_rows(rows, configs, model, settings, expected_len=None) -> dict:
    """{(filename, config): (percent or '', kind)} for evaluate's predictions.csv."""
    prob = settings_problem(model, settings)
    if prob:
        LOG.warning("P(exact) model not applied: fitted with different %s", prob)
        return {(r.filename, r.config): ("", "model_mismatch") for r in rows}
    by_img = defaultdict(list)
    for r in rows:
        by_img[r.filename].append(r)
    out = {}
    for name, rs in by_img.items():
        cands = build_candidates([(r.config, r.pred, r.mean_conf, r.min_conf) for r in rs],
                                 configs, expected_len)
        for r in rs:
            if r.pred in cands:
                p = float(_model_p(model, [cands[r.pred]])[0])
                out[(name, r.config)] = (round(p * 100, 1), model["kind"])
            elif r.pred and expected_len and len(r.pred) != expected_len:
                out[(name, r.config)] = (0.0, "wrong_length")   # cannot be the answer
            else:
                out[(name, r.config)] = ("", "no_text")
    return out


def print_p_exact(obs, configs, model, settings, expected_len=None) -> None:
    prob = settings_problem(model, settings)
    if prob:
        print(f"\nP(exact) not shown: model was fitted with different {prob}.")
        return
    cands = build_candidates(obs, configs, expected_len)
    if not cands:
        print("\nP(exact): no candidate" + (f" of length {expected_len}." if expected_len else "."))
        return
    ranked = sorted(((float(_model_p(model, [x])[0]), t) for t, x in cands.items()), reverse=True)
    print(f"\nEstimated P(string is exactly correct) [{model['kind']}, "
          f"fitted on {model['n_images']} images]:")
    for p, t in ranked:
        sup = ",".join(c for c, tx, _, _ in obs if tx == t)
        print(f"  {t!r:<24}{p:>7.1%}   from: {sup}")
    print(f"\nBEST: {ranked[0][1]!r} ({ranked[0][0]:.1%})")
    if model["kind"] != "calibrated":
        print("HEURISTIC: too little labeled data to call these probabilities calibrated.")


def selection_report(rows, configs, X, y, g, p) -> dict:
    by_img = defaultdict(list)
    for i, n in enumerate(g):
        by_img[n].append(i)
    names = sorted({r.filename for r in rows})
    idx, conf_hit, oracle = [], 0.0, 0.0
    for n in names:
        ids = by_img.get(n)
        if not ids:
            continue                                   # no text anywhere: counts as a miss
        idx.append(max(ids, key=lambda i: (p[i], X[i][2])))
        conf_hit += float(y[max(ids, key=lambda i: X[i][2])])
        oracle += float(max(y[i] for i in ids))
    N = len(names)
    idx = np.array(idx, dtype=int)
    return {"n_images": N, "idx": idx,
            "selected_by_p_exact": float(y[idx].sum()) / N,
            "selected_by_raw_mean_conf": conf_hit / N,
            "best_possible_from_candidates": oracle / N,
            "per_config_exact": {c: sum(r.exact for r in rows if r.config == c) / N
                                 for c in configs}}


def cmd_confidence(args) -> int:
    """--fit on the DEV labels; run once without --fit on the TEST labels."""
    configs = parse_configs(args.configs)
    samples = load_labels(Path(args.images), Path(args.labels), args)
    if not samples:
        LOG.error("No usable labeled samples.")
        return 2
    if args.fit and "test" in Path(args.labels).name.lower():
        LOG.warning("Fitting on a file named like the test split: don't.")
    engine = build_engine(args)
    rows: list[Row] = []
    for s in samples:
        try:
            img = load_image(s.path)
        except Exception as exc:
            LOG.warning("Skipping %s: %s", s.filename, exc)
            continue
        rows.extend(score_one(engine, img, s, cfg, args) for cfg in configs)
    if not rows:
        LOG.error("No images could be processed.")
        return 2
    settings = run_settings(args, configs)
    X, y, g = training_table(rows, configs, getattr(args, "expected_len", None))
    n_images = len({r.filename for r in rows})
    if len(y) == 0 or y.min() == y.max():
        raise ValueError("need both exactly-correct and wrong candidates to calibrate")
    if args.fit:
        model, p = fit_p_model(X, y, g, settings, n_images)
        Path(args.model).write_text(json.dumps(model, indent=2), encoding="utf-8")
        title = f"FIT on dev: out-of-fold, image-grouped {CV_FOLDS}-fold (model: {model['kind']})"
    else:
        model = load_p_model(args.model)
        prob = settings_problem(model, settings)
        if prob:
            raise ValueError(f"model was fitted with different {prob}")
        p = _model_p(model, X)
        title = "HELD-OUT CHECK (model fitted elsewhere)"
    raw = _sigmoid(X[:, 2])                            # = clipped best mean_conf
    m_raw, _ = prob_metrics(raw, y)
    m_new, bins = prob_metrics(p, y)
    sel = selection_report(rows, configs, X, y, g, p)
    m_sel, _ = prob_metrics(p[sel["idx"]], y[sel["idx"]])
    risk = []
    for t in (0.5, 0.8, 0.9, 0.95):
        m = p[sel["idx"]] >= t
        k, n = int(y[sel["idx"]][m].sum()), int(m.sum())
        lo, hi = wilson_interval(k, n)
        risk.append({"selected_p_at_least": t, "n_images": n,
                     "exact_rate": k / n if n else None, "ci95_lo": lo, "ci95_hi": hi})
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    write_csv(out / "p_exact_reliability.csv", bins)
    report = {"mode": title, "images": n_images, "candidates": len(y),
              "raw_mean_conf_as_probability": m_raw, "p_exact": m_new,
              "p_exact_on_selected_candidates": m_sel,
              "selection": {k: v for k, v in sel.items() if k != "idx"},
              "risk_coverage": risk}
    (out / "p_exact_report.json").write_text(json.dumps(_json_clean(report), indent=2),
                                             encoding="utf-8")
    f = lambda v: "n/a" if v is None else f"{v:.3f}"
    print(f"\n{title}\nimages={n_images} candidates={len(y)} "
          f"correct={int(y.sum())} wrong={int(len(y) - y.sum())}")
    print(f"\n{'scores treated as P(exact)':<34}{'brier':>8}{'logloss':>9}{'ECE':>7}{'AUROC':>7}")
    for name, m in (("raw EasyOCR mean_conf", m_raw), ("p_exact (all candidates)", m_new),
                    ("p_exact (selected candidates)", m_sel)):
        print(f"{name:<34}{f(m['brier']):>8}{f(m['log_loss']):>9}{f(m['ece_5bin']):>7}{f(m['auroc']):>7}")
    print(f"\nExact-match rate when choosing one string per image (n={sel['n_images']}):")
    print(f"  highest p_exact          {sel['selected_by_p_exact']:.1%}")
    print(f"  highest raw mean_conf    {sel['selected_by_raw_mean_conf']:.1%}")
    for c, v in sel["per_config_exact"].items():
        print(f"  always '{c}'".ljust(27) + f"{v:.1%}")
    print(f"  ceiling (any candidate)  {sel['best_possible_from_candidates']:.1%}")
    print("\nWhen the selected string has p_exact >= t, how often is it really exact?")
    for r_ in risk:
        rate = "n/a" if r_["exact_rate"] is None else f"{r_['exact_rate']:.1%}"
        print(f"  t={r_['selected_p_at_least']:.2f}  n={r_['n_images']:<5} exact={rate:>6}  "
              f"95% CI [{r_['ci95_lo']:.2f}, {r_['ci95_hi']:.2f}]")
    if args.fit:
        print(f"\nModel written to {args.model}. Status: {model['kind']}. "
              f"Now run the held-out check ONCE on the test split.")
    print(f"Reliability table: {out / 'p_exact_reliability.csv'}")
    return 0


def cmd_split(args) -> int:
    src = Path(args.labels)
    if not src.is_file():
        raise FileNotFoundError(f"labels file not found: {src}")
    out_dir = Path(args.out_dir)
    dev_p, test_p = out_dir / "dev.csv", out_dir / "test.csv"
    if (dev_p.exists() or test_p.exists()) and not args.force:
        raise ValueError(f"{dev_p} or {test_p} already exists; the test split must stay fixed "
                         f"(use --force only if you accept discarding that guarantee)")
    with src.open(newline="", encoding="utf-8-sig") as fh:
        reader = csv.DictReader(fh)
        if not reader.fieldnames or "filename" not in reader.fieldnames:
            raise ValueError("labels CSV must have a 'filename' column")
        fields, all_rows = reader.fieldnames, list(reader)
    dev, test = [], []
    for row in all_rows:
        b = split_bucket((row["filename"] or "").strip(), args.seed)
        (test if b < args.test_pct else dev).append(row)
    out_dir.mkdir(parents=True, exist_ok=True)
    for path, part in ((dev_p, dev), (test_p, test)):
        with path.open("w", newline="", encoding="utf-8-sig") as fh:
            w = csv.DictWriter(fh, fieldnames=fields)
            w.writeheader()
            w.writerows(part)
    (out_dir / "split_manifest.json").write_text(json.dumps({
        "source": str(src), "source_sha256": sha256_file(src), "seed": args.seed,
        "test_pct": args.test_pct, "n_dev": len(dev), "n_test": len(test)}, indent=2),
        encoding="utf-8")
    print(f"dev={len(dev)} rows -> {dev_p}\ntest={len(test)} rows -> {test_p}")
    if len(test) < 30:
        print("WARNING: fewer than 30 test items; confidence intervals will be very wide.")
    return 0


def cmd_evaluate(args) -> int:
    configs = parse_configs(args.configs)
    if args.final and (not args.configs or len(configs) > 2):
        raise ValueError("--final needs --configs original,<one chosen candidate> "
                         "(the test split must not be used to search over configurations)")
    skipped: list[dict] = []
    samples = load_labels(Path(args.images), Path(args.labels), args, skipped)
    if not samples:
        LOG.error("No usable labeled samples. Nothing to evaluate.")
        return 2
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    engine = build_engine(args)

    rows: list[Row] = []
    load_failures = 0
    for idx, s in enumerate(samples, 1):
        try:
            img = load_image(s.path)
        except Exception as exc:
            LOG.warning("Skipping %s: %s", s.filename, exc)
            skipped.append({"line": "", "filename": s.filename, "reason": f"image load failed: {exc}"})
            load_failures += 1
            continue
        rows.extend(score_one(engine, img, s, cfg, args) for cfg in configs)
        if idx % 25 == 0:
            LOG.info("Processed %d/%d images", idx, len(samples))
    if not rows:
        LOG.error("No images could be processed.")
        return 2

    summary = summarize(rows, configs)
    conf_summary, conf_bins = confidence_report(rows, configs)
    queue = review_queue(rows, configs, args.conf_threshold)
    quality = flag_quality(rows, {q["filename"] for q in queue})
    n_eval = len({r.filename for r in rows})
    counts = {"label_rows_read": n_eval + len(skipped), "evaluated_images": n_eval,
              "skipped_label_rows": len(skipped) - load_failures,
              "image_load_failures": load_failures,
              "ocr_failures_by_config": {s["config"]: s["ocr_errors"] for s in summary}}

    pmap = {}
    if args.p_exact_model:
        pmap = p_exact_for_rows(rows, configs, load_p_model(args.p_exact_model),
                                run_settings(args, configs),
                                getattr(args, "expected_len", None))
    write_csv(out / "predictions.csv", [{
        "filename": r.filename, "config": r.config, "reference": r.ref,
        "prediction": r.pred, "edit_distance": r.dist, "exact_match": r.exact,
        "edit_distance_ignoring_case": r.dist_ci, "case_substitutions": r.case_subs,
        "mean_conf": _blank_nan(round(r.mean_conf, 4)),
        "mean_conf_pct": "" if math.isnan(r.mean_conf) else round(r.mean_conf * 100, 1),
        "min_conf": _blank_nan(round(r.min_conf, 4)),
        "min_conf_pct": "" if math.isnan(r.min_conf) else round(r.min_conf * 100, 1),
        "seconds": round(r.seconds, 4), "error": r.error,
        **({"p_exact_pct": pmap[(r.filename, r.config)][0],
            "p_exact_kind": pmap[(r.filename, r.config)][1]} if pmap else {})}
        for r in rows])
    write_csv(out / "summary.csv", summary)
    write_csv(out / "confidence_summary.csv", conf_summary)
    write_csv(out / "confidence.csv", conf_bins,
              ["config", "conf_bin", "n", "mean_confidence", "exact_accuracy"])
    write_csv(out / "confusions.csv", confusion_table(rows))
    write_csv(out / "review_queue.csv", queue, ["filename", "reasons"])
    write_csv(out / "skipped.csv", skipped, ["line", "filename", "reason"])
    (out / "metrics.json").write_text(json.dumps(_json_clean({
        "counts": counts, "summary": summary, "confidence_summary": conf_summary,
        "reliability_bins": conf_bins, "review_flag_quality": quality,
        "final_run": args.final}), indent=2), encoding="utf-8")
    shown_args = {k: v for k, v in vars(args).items() if k != "func"}
    (out / "run_info.txt").write_text(
        f"python={platform.python_version()}\nplatform={platform.platform()}\n"
        f"easyocr={pkg_version('easyocr')}\ntorch={pkg_version('torch')}\n"
        f"opencv={cv2.__version__}\nnumpy={np.__version__}\n"
        f"labels_sha256={sha256_file(Path(args.labels))}\nargs={shown_args}\n",
        encoding="utf-8")

    print(f"\nLabel rows read: {counts['label_rows_read']} | evaluated images: {n_eval} | "
          f"skipped label rows: {counts['skipped_label_rows']} | "
          f"image load failures: {load_failures}")
    print(f"\n{'config':<14}{'n':>5}{'exact':>9}{'95% CI':>17}{'CER':>8}{'CER(ic)':>9}"
          f"{'ocrfail':>8}{'better':>7}{'worse':>6}{'p':>8}  verdict")
    for s in summary:
        ci = f"[{s['exact_ci95_lo']:.2f}, {s['exact_ci95_hi']:.2f}]"
        p = f"{s['sign_test_p']:.3f}" if s["sign_test_p"] != "" else ""
        print(f"{s['config']:<14}{s['n']:>5}{s['exact_acc']:>9.1%}{ci:>17}"
              f"{s['cer']:>8.3f}{s['cer_ignoring_case']:>9.3f}{s['ocr_errors']:>8}"
              f"{s['better_than_baseline']!s:>7}{s['worse_than_baseline']!s:>6}{p:>8}  {s['verdict']}")
    print("\nCER(ic) = CER ignoring letter case. exact/CER are case-sensitive. "
          "'wrong_only_by_case' and 'case_substitutions' are in summary.csv.")
    print("\nModel confidence vs. measured correctness (model score, NOT P(correct)):")
    for c in conf_summary:
        right, wrong, au, ece = (c["mean_conf_when_exact"], c["mean_conf_when_wrong"],
                                 c["auroc_conf_vs_exact"], c["ece_5bin"])
        f = lambda v: "n/a" if v is None else f"{v:.2f}"
        print(f"  {c['config']:<14} mean conf when exact={f(right)} when wrong={f(wrong)} "
              f"AUROC={f(au)} ECE={f(ece)}")
    print("\nReview-flag check on the baseline config (measured on your labels):")
    for k, v in quality.items():
        print(f"  {k}: {v if v is None or isinstance(v, int) else f'{v:.1%}'}")
    if not args.final:
        print("\nDEV RUN: choose at most one candidate from these numbers; "
              "then run the test split once with --final.")
    print(f"\nWrote results to {out.resolve()}")
    return 0


def predict_candidates(image, engine=None, configs=None, expected_len=4,
                       allowlist=None, join_sep="", ignore_space=False):
    """image: file path (str/Path) or a cv2 BGR array.
    Returns: [(text, conf 0..1, [configs]), ...] sorted by highest confidence."""
    cfgs = parse_configs(",".join(configs) if configs else None)
    if isinstance(image, (str, Path)):
        image = load_image(Path(image))
    if engine is None:
        engine = EasyOcrEngine(allowlist, join_sep)
    args = argparse.Namespace(ignore_space=ignore_space, expected_len=expected_len)
    obs = []
    for cfg in cfgs:
        try:
            p = run_cfg(engine, image, cfg)
        except Exception as exc:
            LOG.warning("[%s] OCR failed: %s", cfg, exc)
            continue
        obs.append((cfg, hyp_text(p.text, args), p.mean_conf, p.min_conf))
    valid = build_candidates(obs, cfgs, expected_len)
    ranked = sorted(valid.items(), key=lambda kv: (kv[1][2], kv[1][3]), reverse=True)
    return [(t, float(_sigmoid(x[2])), [c for c, tx, _, _ in obs if tx == t])
            for t, x in ranked]


def vote_candidate(obs, expected_len: int | None):
    """Character-level majority vote across all config outputs of the right length,
    weighted by each box's mean_conf. Independent of whole-string agreement:
    catches the case where no single config got every character right, but
    different configs got different characters right."""
    texts = [(t, mc) for _, t, mc, _ in obs
             if t and not math.isnan(mc) and (not expected_len or len(t) == expected_len)]
    if not texts:
        return None, 0.0
    length = expected_len or len(texts[0][0])
    texts = [(t, mc) for t, mc in texts if len(t) == length]
    if not texts:
        return None, 0.0
    pos_votes = [defaultdict(float) for _ in range(length)]
    for t, mc in texts:
        w = max(mc, 1e-3)
        for i, ch in enumerate(t):
            pos_votes[i][ch] += w
    voted_chars, margins = [], []
    for d in pos_votes:
        total = sum(d.values())
        ch, score = max(d.items(), key=lambda kv: kv[1])
        voted_chars.append(ch)
        margins.append(score / total if total else 0.0)
    return "".join(voted_chars), sum(margins) / length


def _best_candidates(engine, img, configs, args):
    """Run OCR across all configs for one image and return candidates ranked best
    first: whole-string agreement across configs first, then confidence; the
    character-level majority vote is inserted too (deduplicated)."""
    obs = []
    for cfg in configs:
        try:
            p = run_cfg(engine, img, cfg)
        except Exception as exc:
            LOG.warning("[%s] OCR failed: %s", cfg, exc)
            continue
        obs.append((cfg, hyp_text(p.text, args), p.mean_conf, p.min_conf))
    n = getattr(args, "expected_len", None)
    valid = build_candidates(obs, configs, n)
    # kv[1][0] = votes_frac (how many configs agree on this whole string),
    # kv[1][2] = logit(best mean_conf). Agreement first, then confidence.
    ranked = sorted(valid.items(), key=lambda kv: (kv[1][0], kv[1][2], kv[1][3]), reverse=True)

    ordered = [t for t, _ in ranked]
    voted, voted_margin = vote_candidate(obs, n)
    if voted and voted not in ordered:
        if voted_margin >= 0.5:
            ordered.insert(0, voted)
        else:
            ordered.append(voted)

    # safety: remove duplicates while keeping the first (best-ranked) occurrence
    seen = set()
    deduped = []
    for t in ordered:
        if t not in seen:
            seen.add(t)
            deduped.append(t)
    return deduped, obs


def cmd_serve(args) -> int:
    from http.server import BaseHTTPRequestHandler, HTTPServer
    from urllib.parse import urlparse, parse_qs

    configs = parse_configs(args.configs)
    engine = build_engine(args)          # loaded exactly once
    group = 4

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            q = parse_qs(urlparse(self.path).query)
            try:
                img = load_image(Path(q["image"][0]))
                ordered, _ = _best_candidates(engine, img, configs, args)
                if ordered:
                    text = ordered[0]
                    body = {"ok": True, "text": text,
                            "candidates": ordered,
                            "characters": [text[i:i + group] for i in range(0, len(text), group)]}
                else:
                    body = {"ok": False, "text": "", "candidates": [], "characters": []}
                code = 200
            except Exception as exc:
                body, code = {"ok": False, "error": str(exc), "characters": []}, 500

            data = json.dumps(body).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *a):       # keep per-request HTTP logging quiet
            pass

    srv = HTTPServer(("127.0.0.1", args.port), Handler)
    LOG.info("OCR server ready on http://127.0.0.1:%d  (Ctrl+C to stop)", args.port)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


def cmd_predict(args) -> int:
    configs = parse_configs(args.configs)
    img = load_image(Path(args.image))
    engine = build_engine(args)
    obs = []
    any_ok = False
    for cfg in configs:
        try:
            p = run_cfg(engine, img, cfg)
        except Exception as exc:
            LOG.warning("[%s] OCR failed: %s", cfg, exc)
            continue
        any_ok = True
        obs.append((cfg, hyp_text(p.text, args), p.mean_conf, p.min_conf))
    if not any_ok:
        LOG.error("OCR failed for every configuration.")
        return 1
    n = getattr(args, "expected_len", None)
    # Keep only candidates of exactly n characters (when n is set), group identical
    # predictions, then sort by EasyOCR confidence (highest first; ties by min-box conf).
    valid = build_candidates(obs, configs, n)
    ranked = sorted(valid.items(), key=lambda kv: (kv[1][2], kv[1][3]), reverse=True)

    if not ranked:
        # No candidate of the right length was found: print an empty list so the
        # caller gets a consistent shape, and put the diagnostics on stderr so
        # stdout stays clean / parseable.
        print(f"No candidate of length {n} found. Raw output per config:", file=sys.stderr)
        for cfg, text, mc, nc in obs:
            print(f"  {cfg:<14} text={text!r} mean_conf={mc}", file=sys.stderr)
        print([])
        return 1

    best_text = ranked[0][0]
    # Split the text into groups of 4 characters
    characters = [
        best_text[i:i + 4]
        for i in range(0, len(best_text), 4)
    ]

    print(characters)
    return 0


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description=__doc__,
                                formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("-v", "--verbose", action="store_true",
                   help="debug logging (must come BEFORE the sub-command)")
    sub = p.add_subparsers(dest="command", required=True)

    def common(sp):
        sp.add_argument("--configs", help=f"comma list from {list(PREPROCESSORS)}; extra opt-in: {list(OPT_IN_CONFIGS)} "
                                    f"(default: the {len(PREPROCESSORS)} standard configs)")
        sp.add_argument("--allowlist", help="restrict characters ONLY if your data's charset is known")
        sp.add_argument("--join-sep", default="", help="separator between detected boxes (default: none)")
        # Deprecated no-op kept so old command lines still parse. Metrics are always
        # case-sensitive; case-insensitive variants are reported alongside.
        sp.add_argument("--case-sensitive", action="store_true", help=argparse.SUPPRESS)
        sp.add_argument("--ignore-space", action="store_true")
        sp.add_argument("--expected-len", type=int, default=4,
                        help="required text length (default 4): keeps only letters/digits and "
                             "discards candidates of any other length; 0 disables the filter")

    sp_ = sub.add_parser("split", help="create fixed dev/test label files")
    sp_.add_argument("--labels", required=True)
    sp_.add_argument("--out-dir", required=True)
    sp_.add_argument("--test-pct", type=int, default=40, help="percent of files for test (default 40)")
    sp_.add_argument("--seed", default="ocr-eval-1")
    sp_.add_argument("--force", action="store_true")
    sp_.set_defaults(func=cmd_split)

    ev = sub.add_parser("evaluate", help="score configs on a labeled dataset")
    ev.add_argument("--images", required=True)
    ev.add_argument("--labels", required=True, help="CSV with columns filename,text")
    ev.add_argument("--out", default="ocr_results")
    ev.add_argument("--conf-threshold", type=float, default=None,
                    help="optional triage knob for the review queue; not an accuracy guarantee")
    ev.add_argument("--final", action="store_true",
                    help="held-out test run: requires --configs original,<one chosen candidate>")
    ev.add_argument("--p-exact-model",
                    help="JSON from 'confidence --fit': adds p_exact_pct/p_exact_kind columns")
    common(ev)
    ev.set_defaults(func=cmd_evaluate)

    pr = sub.add_parser("predict", help="run all configs on one image")
    pr.add_argument("--image", required=True)
    pr.add_argument("--p-exact-model", help="JSON from 'confidence --fit': show P(exactly correct)")
    common(pr)
    pr.set_defaults(func=cmd_predict)

    cf = sub.add_parser("confidence",
                        help="fit (--fit, on dev) or check (on test) the P(exact) model")
    cf.add_argument("--images", required=True)
    cf.add_argument("--labels", required=True)
    cf.add_argument("--model", default="p_exact_model.json")
    cf.add_argument("--out", default="p_exact_results")
    cf.add_argument("--fit", action="store_true")
    common(cf)
    cf.set_defaults(func=cmd_confidence)

    sv = sub.add_parser("serve", help="keep the model loaded and answer OCR requests over HTTP")
    sv.add_argument("--port", type=int, default=8765)
    common(sv)
    sv.set_defaults(func=cmd_serve)
    return p


def main(argv=None) -> int:
    args = build_parser().parse_args(argv)
    logging.basicConfig(level=logging.DEBUG if args.verbose else logging.INFO,
                        format="%(asctime)s %(levelname)s %(message)s")
    if getattr(args, "case_sensitive", False):
        LOG.warning("--case-sensitive is deprecated and has no effect: metrics are always "
                    "case-sensitive (case-insensitive figures are reported separately).")
    try:
        return args.func(args)
    except KeyboardInterrupt:
        return 130
    except (FileNotFoundError, NotADirectoryError, ValueError) as exc:
        LOG.error("%s", exc)
        return 2
    except Exception:
        LOG.exception("Unexpected failure")
        return 1


if __name__ == "__main__":
    sys.exit(main())