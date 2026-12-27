"""Zero-dependency GitHub self-updater supporting Release (public) and Full Master (private) repos."""

from __future__ import annotations

from datetime import datetime
import io
import json
import os
from pathlib import Path
import re
import shutil
import tempfile
from typing import Any
import urllib.error
import urllib.parse
import urllib.request
import zipfile

from . import db as db_mod
from .env import load_dotenv

load_dotenv()

BASE_DIR = Path(__file__).resolve().parent.parent
APK_DIR = Path(os.environ.get("ABSEN_APK_DIR", BASE_DIR / "apk"))

DEFAULT_CONFIG: dict[str, str] = {
    "release_repo": "https://github.com/antounba/absen_portable_release",
    "master_repo": "https://github.com/antounba/absen_portable_master",
    "master_branch": "main",
    "github_token": "",
}

PROTECTED_NAMES = {
    "data",
    "backups",
    "apk",
    "android",
    "dist",
    ".git",
    "__pycache__",
    ".venv",
    "venv",
    ".env",
    ".env.local",
}
OWNER_REPO_SEGMENT_RE = re.compile(r"^[A-Za-z0-9_.-]+$")
HTTP_TIMEOUT = 15
CHECK_CACHE_TTL = 1800  # 30 minutes


def _config_path() -> Path:
    return db_mod.DATA_DIR / "update_config.json"


def _state_path() -> Path:
    return db_mod.DATA_DIR / "update_state.json"


def _cache_path() -> Path:
    return db_mod.DATA_DIR / "update_check_cache.json"


def _apk_cache_path() -> Path:
    return db_mod.DATA_DIR / "apk_check_cache.json"


def clear_check_cache() -> None:
    """Remove cached update check results."""
    for path in (_cache_path(), _apk_cache_path()):
        if path.is_file():
            try:
                path.unlink()
            except OSError:
                pass


def get_local_version(base_dir: Path | None = None) -> str:
    """Read local VERSION file (defaults to '2.0.0')."""
    root = Path(base_dir) if base_dir is not None else BASE_DIR
    vfile = root / "VERSION"
    if vfile.is_file():
        val = vfile.read_text(encoding="utf-8", errors="replace").strip()
        if val:
            return val
    return "2.0.0"


def _is_semver_like(val: str) -> bool:
    return bool(re.match(r"^v?\d+(?:\.\d+){1,3}$", str(val or "").strip(), re.I))


def _version_tuple(ver: str) -> tuple[int, ...]:
    cleaned = str(ver or "").strip().lstrip("vV")
    nums = [int(m) for m in re.findall(r"\d+", cleaned)]
    return tuple(nums) if nums else (0,)


def _is_newer_version(remote_ver: str, local_ver: str) -> bool:
    rt = _version_tuple(remote_ver)
    lt = _version_tuple(local_ver)
    max_len = max(len(rt), len(lt))
    rt_pad = rt + (0,) * (max_len - len(rt))
    lt_pad = lt + (0,) * (max_len - len(lt))
    return rt_pad > lt_pad


def get_cache_ttl() -> int:
    """Read update check cache TTL in seconds from UPDATE_CACHE_TTL (minimum 60s)."""
    raw = str(os.environ.get("UPDATE_CACHE_TTL") or "").strip()
    if raw:
        try:
            val = int(raw)
            if val >= 60:
                return val
        except ValueError:
            pass
    return CHECK_CACHE_TTL


def _env_repo_url(env_name: str, default_url: str) -> str:
    raw = str(os.environ.get(env_name) or "").strip()
    if not raw:
        return default_url
    try:
        owner, repo = parse_github_repo(raw)
        return f"https://github.com/{owner}/{repo}"
    except ValueError:
        return default_url


def load_config() -> dict[str, str]:
    """Load update configuration strictly from environment / .env (with defaults)."""
    load_dotenv()
    cfg = dict(DEFAULT_CONFIG)
    cfg["release_repo"] = _env_repo_url("UPDATE_RELEASE_REPO", cfg["release_repo"])
    cfg["master_repo"] = _env_repo_url("UPDATE_MASTER_REPO", cfg["master_repo"])

    branch = str(os.environ.get("UPDATE_MASTER_BRANCH") or "").strip()
    if branch and re.match(r"^[A-Za-z0-9_./-]+$", branch):
        cfg["master_branch"] = branch

    cfg["github_token"] = str(os.environ.get("UPDATE_GITHUB_TOKEN") or "").strip()
    return cfg


def save_config(updates: dict[str, Any]) -> dict[str, str]:
    """Configuration via UI is disabled; settings are managed via .env / environment."""
    raise ValueError("Pengaturan update dikunci dan hanya dapat diubah melalui file .env / environment server.")


def get_public_config() -> dict[str, Any]:
    """Return safe update configuration metadata without exposing raw tokens."""
    cfg = load_config()
    tok = cfg.get("github_token", "")
    return {
        "release_repo": cfg["release_repo"],
        "cache_ttl": get_cache_ttl(),
        "config_source": "env",
        "config_locked": True,
        "has_token": bool(tok),
    }


def load_state() -> dict[str, Any]:
    """Read last applied update state from DATA_DIR."""
    path = _state_path()
    if path.is_file():
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                return raw
        except Exception:
            pass
    return {
        "installed_version": get_local_version(),
        "installed_channel": "",
        "installed_ref": "",
        "installed_commit": "",
        "updated_at": "",
    }


def save_state(state: dict[str, Any]) -> None:
    """Persist update state into DATA_DIR."""
    path = _state_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(state, indent=2, ensure_ascii=False), encoding="utf-8")


def parse_github_repo(url: str) -> tuple[str, str]:
    """Parse a GitHub URL or 'owner/repo' string into validated (owner, repo)."""
    text = str(url or "").strip().rstrip("/")
    if text.endswith(".git"):
        text = text[:-4]
    if text.startswith("https://github.com/"):
        text = text[len("https://github.com/"):]
    elif text.startswith("http://github.com/"):
        text = text[len("http://github.com/"):]

    parts = [p for p in text.split("/") if p]
    if len(parts) != 2:
        raise ValueError("Format URL repo GitHub harus seperti https://github.com/owner/repo")
    owner, repo = parts[0], parts[1]
    if not OWNER_REPO_SEGMENT_RE.match(owner) or not OWNER_REPO_SEGMENT_RE.match(repo):
        raise ValueError("Nama owner atau repository GitHub tidak valid.")
    return owner, repo


def _build_headers(token: str = "", accept: str = "application/vnd.github+json") -> dict[str, str]:
    headers = {
        "User-Agent": "AbsenApp-Portable-Updater/2.0",
        "Accept": accept,
    }
    if token:
        headers["Authorization"] = f"Bearer {token}"
    return headers


def _explain_http_error(exc: urllib.error.HTTPError, is_private: bool = False) -> str:
    code = exc.code
    if code == 401:
        return "Token GitHub tidak valid atau sudah kedaluwarsa (401)."
    if code == 403:
        return "Akses ditolak atau batas API GitHub tercapai (403). Gunakan GitHub Token (PAT)."
    if code == 404:
        if is_private:
            return "Repo/branch tidak ditemukan atau butuh GitHub Token (PAT) untuk repo privat (404)."
        return "Resource tidak ditemukan di GitHub (404)."
    return f"GitHub merespons HTTP {code}."


def _github_json(url: str, token: str = "", is_private: bool = False) -> Any:
    req = urllib.request.Request(url, headers=_build_headers(token=token))
    try:
        with urllib.request.urlopen(req, timeout=HTTP_TIMEOUT) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raise RuntimeError(_explain_http_error(exc, is_private=is_private)) from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"Gagal terhubung ke GitHub: {exc.reason}") from exc


class _SafeGitHubRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Strip GitHub Authorization and force generic Accept when redirected off github.com/api.github.com."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        new_req = super().redirect_request(req, fp, code, msg, headers, newurl)
        if new_req is not None:
            host = (urllib.parse.urlparse(newurl).hostname or "").lower()
            if host not in ("api.github.com", "github.com"):
                new_req.remove_header("Authorization")
                for hdr_dict in (new_req.headers, new_req.unredirected_hdrs):
                    for key in [k for k in hdr_dict if k.lower() in ("authorization", "accept")]:
                        del hdr_dict[key]
                new_req.add_header("Accept", "*/*")
        return new_req


def _github_bytes(url: str, token: str = "", is_private: bool = False) -> bytes:
    parsed = urllib.parse.urlparse(url)
    host = (parsed.hostname or "").lower()
    if host == "api.github.com" and "/releases/assets/" in parsed.path:
        accept = "application/octet-stream"
    elif host == "api.github.com":
        accept = "application/vnd.github+json"
    else:
        accept = "*/*"

    req_token = token if host in ("api.github.com", "github.com") else ""
    req = urllib.request.Request(url, headers=_build_headers(token=req_token, accept=accept))
    opener = urllib.request.build_opener(_SafeGitHubRedirectHandler())
    try:
        with opener.open(req, timeout=60) as resp:
            return resp.read()
    except urllib.error.HTTPError as exc:
        raise RuntimeError(_explain_http_error(exc, is_private=is_private)) from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"Gagal mengunduh arsip dari GitHub: {exc.reason}") from exc


def check_release_channel(cfg: dict[str, str], state: dict[str, Any], local_version: str) -> dict[str, Any]:
    """Check latest published release on release_repo, falling back to default branch if no releases exist."""
    repo_url = cfg["release_repo"]
    try:
        owner, repo = parse_github_repo(repo_url)
    except ValueError as exc:
        return {"ok": False, "channel": "release", "repo": repo_url, "error": str(exc)}

    token = cfg.get("github_token", "")
    latest_url = f"https://api.github.com/repos/{owner}/{repo}/releases/latest"
    try:
        rel = _github_json(latest_url, token=token, is_private=False)
        tag_name = str(rel.get("tag_name") or "")
        latest_ver = tag_name.lstrip("vV") or tag_name or local_version
        assets = rel.get("assets") or []
        zip_asset = next((a for a in assets if str(a.get("name", "")).lower().endswith(".zip")), None)
        download_url = (
            str(zip_asset.get("browser_download_url"))
            if zip_asset and zip_asset.get("browser_download_url")
            else str(rel.get("zipball_url") or f"https://api.github.com/repos/{owner}/{repo}/zipball/{tag_name}")
        )
        return {
            "ok": True,
            "channel": "release",
            "repo": f"{owner}/{repo}",
            "source": "release",
            "latest_version": latest_ver,
            "tag_name": tag_name,
            "title": str(rel.get("name") or tag_name),
            "notes": str(rel.get("body") or "").strip(),
            "published_at": str(rel.get("published_at") or ""),
            "download_url": download_url,
            "html_url": str(rel.get("html_url") or f"https://github.com/{owner}/{repo}/releases"),
            "update_available": _is_newer_version(latest_ver, local_version) or (
                state.get("installed_channel") == "release" and state.get("installed_ref") != tag_name and bool(tag_name)
            ),
            "error": "",
        }
    except RuntimeError as exc:
        # If repository exists but has no published GitHub Release yet, check Git Tags first, then default branch
        if "(404)" in str(exc):
            try:
                tags = _github_json(f"https://api.github.com/repos/{owner}/{repo}/tags?per_page=30", token=token, is_private=False)
                if isinstance(tags, list) and tags:
                    named_tags = [t for t in tags if isinstance(t, dict) and str(t.get("name") or "").strip()]
                    semver_tags = [t for t in named_tags if _is_semver_like(str(t.get("name") or ""))]
                    pool = semver_tags or named_tags
                    if pool:
                        best = sorted(pool, key=lambda t: _version_tuple(str(t.get("name") or "")), reverse=True)[0]
                        tag_name = str(best.get("name") or "").strip()
                        latest_ver = tag_name.lstrip("vV") or tag_name
                        sha = str((best.get("commit") or {}).get("sha") or "")
                        c_msg = ""
                        c_date = ""
                        if sha:
                            try:
                                c_info = _github_json(
                                    f"https://api.github.com/repos/{owner}/{repo}/commits/{sha}",
                                    token=token,
                                    is_private=False,
                                )
                                c_msg = str((c_info.get("commit") or {}).get("message") or "").splitlines()[0]
                                c_date = str(((c_info.get("commit") or {}).get("committer") or {}).get("date") or "")
                            except RuntimeError:
                                pass
                        upd_avail = (
                            _is_newer_version(latest_ver, local_version)
                            or (
                                latest_ver == local_version
                                and bool(sha)
                                and bool(state.get("installed_commit"))
                                and state.get("installed_commit") != sha
                            )
                            or (
                                state.get("installed_channel") == "release"
                                and bool(tag_name)
                                and state.get("installed_ref") != tag_name
                                and _version_tuple(latest_ver) >= _version_tuple(local_version)
                            )
                        )
                        return {
                            "ok": True,
                            "channel": "release",
                            "repo": f"{owner}/{repo}",
                            "source": "tag",
                            "latest_version": latest_ver,
                            "tag_name": tag_name,
                            "commit_sha": sha,
                            "title": f"Release {tag_name}",
                            "notes": c_msg,
                            "published_at": c_date,
                            "download_url": f"https://api.github.com/repos/{owner}/{repo}/zipball/{tag_name}",
                            "html_url": f"https://github.com/{owner}/{repo}/releases/tag/{tag_name}",
                            "update_available": upd_avail,
                            "error": "",
                        }
            except RuntimeError:
                pass

            try:
                repo_info = _github_json(f"https://api.github.com/repos/{owner}/{repo}", token=token, is_private=False)
                def_branch = str(repo_info.get("default_branch") or "main")
                commit_info = _github_json(
                    f"https://api.github.com/repos/{owner}/{repo}/commits/{def_branch}",
                    token=token,
                    is_private=False,
                )
                sha = str(commit_info.get("sha") or "")
                c_msg = str((commit_info.get("commit") or {}).get("message") or "").splitlines()[0]
                c_date = str(((commit_info.get("commit") or {}).get("committer") or {}).get("date") or "")
                return {
                    "ok": True,
                    "channel": "release",
                    "repo": f"{owner}/{repo}",
                    "source": "branch_fallback",
                    "latest_version": f"{def_branch} ({sha[:7]})",
                    "tag_name": def_branch,
                    "commit_sha": sha,
                    "title": f"Belum ada GitHub Release — memakai branch {def_branch}",
                    "notes": c_msg,
                    "published_at": c_date,
                    "download_url": f"https://api.github.com/repos/{owner}/{repo}/zipball/{def_branch}",
                    "html_url": f"https://github.com/{owner}/{repo}",
                    "update_available": bool(sha and state.get("installed_commit") != sha),
                    "error": "",
                }
            except RuntimeError as fb_exc:
                return {"ok": False, "channel": "release", "repo": f"{owner}/{repo}", "error": str(fb_exc)}
        return {"ok": False, "channel": "release", "repo": f"{owner}/{repo}", "error": str(exc)}


def check_master_channel(cfg: dict[str, str], state: dict[str, Any]) -> dict[str, Any]:
    """Check latest commit on master_repo (supports private repos via PAT token)."""
    repo_url = cfg["master_repo"]
    branch = cfg.get("master_branch") or "main"
    token = cfg.get("github_token", "")
    try:
        owner, repo = parse_github_repo(repo_url)
    except ValueError as exc:
        return {"ok": False, "channel": "master", "repo": repo_url, "branch": branch, "error": str(exc), "needs_token": not bool(token)}

    commit_url = f"https://api.github.com/repos/{owner}/{repo}/commits/{branch}"
    try:
        commit_info = _github_json(commit_url, token=token, is_private=True)
    except RuntimeError as exc:
        # If configured branch wasn't found, inspect default_branch (e.g., master vs main)
        if "(404)" in str(exc) and token:
            try:
                repo_info = _github_json(f"https://api.github.com/repos/{owner}/{repo}", token=token, is_private=True)
                def_branch = str(repo_info.get("default_branch") or "")
                if def_branch and def_branch != branch:
                    branch = def_branch
                    commit_info = _github_json(
                        f"https://api.github.com/repos/{owner}/{repo}/commits/{branch}",
                        token=token,
                        is_private=True,
                    )
                else:
                    return {
                        "ok": False,
                        "channel": "master",
                        "repo": f"{owner}/{repo}",
                        "branch": branch,
                        "needs_token": not bool(token),
                        "error": str(exc),
                    }
            except RuntimeError as inner_exc:
                return {
                    "ok": False,
                    "channel": "master",
                    "repo": f"{owner}/{repo}",
                    "branch": branch,
                    "needs_token": not bool(token),
                    "error": str(inner_exc),
                }
        else:
            return {
                "ok": False,
                "channel": "master",
                "repo": f"{owner}/{repo}",
                "branch": branch,
                "needs_token": not bool(token),
                "error": str(exc),
            }

    sha = str(commit_info.get("sha") or "")
    commit_obj = commit_info.get("commit") or {}
    raw_msg = str(commit_obj.get("message") or "").strip()
    first_line = raw_msg.splitlines()[0] if raw_msg else ""
    author = str((commit_obj.get("author") or {}).get("name") or "")
    c_date = str((commit_obj.get("committer") or {}).get("date") or "")

    return {
        "ok": True,
        "channel": "master",
        "repo": f"{owner}/{repo}",
        "branch": branch,
        "latest_commit": sha,
        "short_sha": sha[:7],
        "commit_message": first_line,
        "commit_date": c_date,
        "author": author,
        "download_url": f"https://api.github.com/repos/{owner}/{repo}/zipball/{branch}",
        "html_url": str(commit_info.get("html_url") or f"https://github.com/{owner}/{repo}/tree/{branch}"),
        "update_available": bool(sha and state.get("installed_commit") != sha),
        "needs_token": not bool(token),
        "error": "",
    }


def check_updates(channel: str = "all", base_dir: Path | None = None, force: bool = False) -> dict[str, Any]:
    """Check one or both GitHub channels (with 30-min disk cache unless force=True)."""
    cfg = load_config()
    state = load_state()
    local_version = get_local_version(base_dir)

    if not force and channel in ("all", "release"):
        cache_file = _cache_path()
        if cache_file.is_file():
            try:
                cached = json.loads(cache_file.read_text(encoding="utf-8"))
                age = datetime.now().timestamp() - float(cached.get("checked_ts", 0))
                if (
                    cached.get("channel") == channel
                    and 0 <= age < get_cache_ttl()
                    and isinstance(cached.get("payload"), dict)
                ):
                    payload = dict(cached["payload"])
                    payload["local_version"] = local_version
                    payload["state"] = state
                    payload["config"] = get_public_config()
                    payload["cached"] = True
                    return payload
            except Exception:
                pass

    release_info = check_release_channel(cfg, state, local_version) if channel in ("all", "release") else None
    master_info = check_master_channel(cfg, state) if channel in ("all", "master") else None

    rel_avail = bool(release_info and release_info.get("ok") and release_info.get("update_available"))
    mst_avail = bool(master_info and master_info.get("ok") and master_info.get("update_available"))
    has_update = rel_avail or mst_avail
    update_label = ""
    if rel_avail and release_info:
        update_label = str(release_info.get("latest_version") or "Release Baru")
    elif mst_avail and master_info:
        update_label = f"master {master_info.get('short_sha') or ''}".strip()

    payload = {
        "local_version": local_version,
        "state": state,
        "config": get_public_config(),
        "release": release_info,
        "master": master_info,
        "has_update": has_update,
        "update_label": update_label,
        "cached": False,
    }

    if channel in ("all", "release"):
        try:
            cache_file = _cache_path()
            cache_file.parent.mkdir(parents=True, exist_ok=True)
            cache_file.write_text(
                json.dumps(
                    {"channel": channel, "checked_ts": datetime.now().timestamp(), "payload": payload},
                    ensure_ascii=False,
                ),
                encoding="utf-8",
            )
        except Exception:
            pass

    return payload


def _safe_extract_zip(zip_bytes: bytes, dest_dir: Path) -> None:
    """Extract zip bytes into dest_dir while rejecting Zip Slip path traversal entries."""
    dest_resolved = dest_dir.resolve()
    try:
        zf = zipfile.ZipFile(io.BytesIO(zip_bytes))
    except zipfile.BadZipFile as exc:
        raise ValueError("Berkas arsip ZIP dari GitHub tidak valid.") from exc

    with zf:
        for member in zf.infolist():
            member_path = Path(member.filename)
            if member_path.is_absolute() or ".." in member_path.parts:
                raise ValueError(f"Path arsip tidak aman ditolak: {member.filename}")
            target = (dest_resolved / member_path).resolve()
            if not str(target).startswith(str(dest_resolved)):
                raise ValueError(f"Path arsip keluar dari direktori target: {member.filename}")

            if member.is_dir():
                target.mkdir(parents=True, exist_ok=True)
            else:
                target.parent.mkdir(parents=True, exist_ok=True)
                with zf.open(member, "r") as src, open(target, "wb") as dst:
                    shutil.copyfileobj(src, dst)


def _locate_app_source_root(extracted_dir: Path) -> Path:
    """Find the directory containing app.py and server/ inside the extracted GitHub archive."""
    candidates: list[Path] = []
    if (extracted_dir / "app.py").is_file() and (extracted_dir / "server").is_dir():
        candidates.append(extracted_dir)
    for root, dirs, files in os.walk(extracted_dir):
        root_p = Path(root)
        if "app.py" in files and "server" in dirs:
            candidates.append(root_p)

    if not candidates:
        raise ValueError("Arsip GitHub tidak berisi aplikasi AbsenApp Portable (app.py & server/ tidak ditemukan).")

    # Prefer shallowest matching directory
    candidates.sort(key=lambda p: len(p.parts))
    return candidates[0]


def apply_update_from_zip_bytes(
    zip_bytes: bytes,
    channel: str,
    meta: dict[str, Any] | None = None,
    base_dir: Path | None = None,
    run_init_db: bool = True,
) -> dict[str, Any]:
    """Backup DB, safely extract GitHub zip, copy code files without touching data/backups, and save state."""
    target_dir = Path(base_dir) if base_dir is not None else BASE_DIR
    meta = meta or {}

    safety = db_mod.create_backup("pre_update")
    tmp_dir = Path(tempfile.mkdtemp(prefix="absen_upd_"))
    updated_files = 0

    try:
        _safe_extract_zip(zip_bytes, tmp_dir)
        source_root = _locate_app_source_root(tmp_dir)

        for item in source_root.rglob("*"):
            rel = item.relative_to(source_root)
            if not rel.parts:
                continue
            top = rel.parts[0]
            if top in PROTECTED_NAMES or top.endswith(".db") or top.endswith(".db-wal") or top.endswith(".db-shm"):
                continue
            if "__pycache__" in rel.parts or item.suffix == ".pyc":
                continue

            dest = target_dir / rel
            if item.is_dir():
                dest.mkdir(parents=True, exist_ok=True)
            elif item.is_file():
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(item, dest)
                updated_files += 1
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)

    if run_init_db:
        db_mod.init_db()

    zip_version = get_local_version(target_dir)
    meta_ver = str(meta.get("version") or "").strip().lstrip("vV")
    if _is_semver_like(meta_ver) and meta_ver != zip_version:
        (target_dir / "VERSION").write_text(f"{meta_ver}\n", encoding="utf-8")
        new_version = meta_ver
    else:
        new_version = zip_version

    new_state = {
        "installed_version": new_version,
        "installed_channel": channel,
        "installed_ref": str(meta.get("ref") or ""),
        "installed_commit": str(meta.get("commit") or ""),
        "updated_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
    }
    save_state(new_state)
    clear_check_cache()

    return {
        "status": "success",
        "message": f"Update dari channel '{channel}' berhasil diterapkan ({updated_files} file diperbarui).",
        "safety_backup": safety["filename"],
        "updated_files": updated_files,
        "new_version": new_version,
        "channel": channel,
        "ref": new_state["installed_ref"],
        "commit": new_state["installed_commit"],
        "state": new_state,
        "restart_required": True,
    }


def apply_update(channel: str = "release", base_dir: Path | None = None) -> dict[str, Any]:
    """Check selected GitHub channel, download archive, and apply update safely."""
    if channel not in ("release", "master"):
        raise ValueError("Channel update harus 'release' atau 'master'.")

    cfg = load_config()
    state = load_state()
    local_version = get_local_version(base_dir)
    token = cfg.get("github_token", "")

    if channel == "release":
        info = check_release_channel(cfg, state, local_version)
        if not info.get("ok"):
            raise RuntimeError(info.get("error") or "Gagal memeriksa repo release.")
        zip_bytes = _github_bytes(info["download_url"], token=token, is_private=False)
        meta = {
            "version": info.get("latest_version"),
            "ref": info.get("tag_name"),
            "commit": info.get("commit_sha", ""),
        }
    else:
        info = check_master_channel(cfg, state)
        if not info.get("ok"):
            raise RuntimeError(info.get("error") or "Gagal memeriksa repo master.")
        zip_bytes = _github_bytes(info["download_url"], token=token, is_private=True)
        meta = {
            "version": local_version,
            "ref": info.get("branch"),
            "commit": info.get("latest_commit"),
        }

    return apply_update_from_zip_bytes(zip_bytes, channel=channel, meta=meta, base_dir=base_dir, run_init_db=True)


def semver_to_version_code(ver: str) -> int:
    """Convert semver string (e.g. '2.0.5') into monotonic Android versionCode (e.g. 20005)."""
    nums = list(_version_tuple(ver))
    while len(nums) < 3:
        nums.append(0)
    return nums[0] * 10000 + nums[1] * 100 + nums[2]


def _extract_version_from_filename(name: str, fallback: str = "") -> str:
    m = re.search(r"v?(\d+(?:\.\d+){1,3})", str(name or ""), re.I)
    if m:
        return m.group(1)
    return fallback


def get_local_apk_info(apk_dir: Path | None = None) -> dict[str, Any] | None:
    """Inspect local apk/ folder for a compiled APK and optional version.json metadata."""
    folder = Path(apk_dir) if apk_dir is not None else APK_DIR
    if not folder.is_dir():
        return None

    meta_file = folder / "version.json"
    if meta_file.is_file():
        try:
            raw = json.loads(meta_file.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                fname = Path(str(raw.get("filename") or "")).name
                apk_path = folder / fname if fname else None
                if apk_path and apk_path.is_file():
                    stat = apk_path.stat()
                    ver = str(raw.get("version") or _extract_version_from_filename(fname, get_local_version())).lstrip("vV")
                    return {
                        "version": ver,
                        "version_code": int(raw.get("version_code") or semver_to_version_code(ver)),
                        "filename": apk_path.name,
                        "path": str(apk_path),
                        "size_bytes": stat.st_size,
                        "published_at": str(
                            raw.get("built_at")
                            or datetime.fromtimestamp(stat.st_mtime).strftime("%Y-%m-%d %H:%M:%S")
                        ),
                        "notes": str(raw.get("notes") or "").strip(),
                        "sha256": str(raw.get("sha256") or "").strip(),
                    }
        except Exception:
            pass

    apk_files = sorted(
        folder.glob("*.apk"),
        key=lambda p: (_version_tuple(_extract_version_from_filename(p.name, "0.0.0")), p.stat().st_mtime),
        reverse=True,
    )
    if not apk_files:
        return None

    best = apk_files[0]
    stat = best.stat()
    ver = _extract_version_from_filename(best.name, get_local_version()).lstrip("vV")
    return {
        "version": ver,
        "version_code": semver_to_version_code(ver),
        "filename": best.name,
        "path": str(best),
        "size_bytes": stat.st_size,
        "published_at": datetime.fromtimestamp(stat.st_mtime).strftime("%Y-%m-%d %H:%M:%S"),
        "notes": "",
        "sha256": "",
    }


def _fetch_github_apk_release(cfg: dict[str, str]) -> dict[str, Any]:
    """Query GitHub Releases on release_repo for the newest release containing an .apk asset."""
    repo_url = cfg["release_repo"]
    try:
        owner, repo = parse_github_repo(repo_url)
    except ValueError as exc:
        return {"ok": False, "repo": repo_url, "error": str(exc), "found": False}

    token = cfg.get("github_token", "")
    releases_url = f"https://github.com/{owner}/{repo}/releases"
    api_error = ""
    releases: Any = None
    try:
        releases = _github_json(
            f"https://api.github.com/repos/{owner}/{repo}/releases?per_page=15",
            token=token,
            is_private=False,
        )
    except RuntimeError as exc:
        api_error = str(exc)

    if isinstance(releases, list):
        for rel in releases:
            if not isinstance(rel, dict) or rel.get("draft"):
                continue
            assets = rel.get("assets") or []
            apk_assets = [
                a for a in assets if isinstance(a, dict) and str(a.get("name", "")).lower().endswith(".apk")
            ]
            if not apk_assets:
                continue
            asset = apk_assets[0]
            tag_name = str(rel.get("tag_name") or "").strip()
            ver = tag_name.lstrip("vV") or _extract_version_from_filename(str(asset.get("name") or ""), "0.0.0")
            return {
                "ok": True,
                "found": True,
                "repo": f"{owner}/{repo}",
                "releases_url": releases_url,
                "version": ver,
                "version_code": semver_to_version_code(ver),
                "tag_name": tag_name,
                "title": str(rel.get("name") or tag_name),
                "notes": str(rel.get("body") or "").strip(),
                "filename": str(asset.get("name") or f"AbsenApp-v{ver}.apk"),
                "size_bytes": int(asset.get("size") or 0),
                "download_url": str(asset.get("browser_download_url") or ""),
                "html_url": str(rel.get("html_url") or releases_url),
                "published_at": str(rel.get("published_at") or ""),
                "error": "",
            }

    # Fallback: check dedicated 'apk' branch version.json on the release repo (no GitHub API rate limit)
    raw_meta_url = f"https://raw.githubusercontent.com/{owner}/{repo}/apk/version.json?t={int(datetime.now().timestamp())}"
    try:
        raw_bytes = _github_bytes(raw_meta_url, token=token, is_private=False)
        meta = json.loads(raw_bytes.decode("utf-8"))
        if isinstance(meta, dict):
            ver = str(meta.get("version") or "").strip().lstrip("vV")
            fname = str(meta.get("filename") or (f"AbsenApp-v{ver}.apk" if ver else "")).strip()
            dl_url = str(
                meta.get("download_url")
                or (f"https://github.com/{owner}/{repo}/raw/apk/{fname}" if fname else "")
            ).strip()
            if ver and dl_url:
                tag_name = str(meta.get("tag_name") or f"v{ver}")
                return {
                    "ok": True,
                    "found": True,
                    "repo": f"{owner}/{repo}",
                    "releases_url": releases_url,
                    "version": ver,
                    "version_code": int(meta.get("version_code") or semver_to_version_code(ver)),
                    "tag_name": tag_name,
                    "title": f"AbsenApp {tag_name}",
                    "notes": str(meta.get("notes") or "").strip(),
                    "filename": fname or f"AbsenApp-v{ver}.apk",
                    "size_bytes": int(meta.get("size_bytes") or 0),
                    "download_url": dl_url,
                    "html_url": f"https://github.com/{owner}/{repo}/releases/tag/{tag_name}",
                    "published_at": str(meta.get("published_at") or meta.get("built_at") or ""),
                    "error": "",
                }
    except Exception:
        pass

    if api_error:
        return {
            "ok": False,
            "repo": f"{owner}/{repo}",
            "releases_url": releases_url,
            "found": False,
            "error": api_error,
        }

    return {
        "ok": True,
        "found": False,
        "repo": f"{owner}/{repo}",
        "releases_url": releases_url,
        "error": "",
    }


def check_apk_release(force: bool = False, apk_dir: Path | None = None) -> dict[str, Any]:
    """Return latest Android APK info combining GitHub Releases (cached) and local apk/ directory."""
    cfg = load_config()
    local_apk = get_local_apk_info(apk_dir)
    gh_info: dict[str, Any] | None = None
    cached = False

    if not force:
        cache_file = _apk_cache_path()
        if cache_file.is_file():
            try:
                raw = json.loads(cache_file.read_text(encoding="utf-8"))
                age = datetime.now().timestamp() - float(raw.get("checked_ts", 0))
                if 0 <= age < get_cache_ttl() and isinstance(raw.get("github"), dict):
                    gh_info = raw["github"]
                    cached = True
            except Exception:
                pass

    if gh_info is None:
        gh_info = _fetch_github_apk_release(cfg)
        if gh_info.get("ok"):
            try:
                cache_file = _apk_cache_path()
                cache_file.parent.mkdir(parents=True, exist_ok=True)
                cache_file.write_text(
                    json.dumps(
                        {"checked_ts": datetime.now().timestamp(), "github": gh_info},
                        ensure_ascii=False,
                    ),
                    encoding="utf-8",
                )
            except Exception:
                pass

    gh_found = bool(gh_info.get("ok") and gh_info.get("found") and gh_info.get("download_url"))
    local_found = bool(local_apk)

    chosen_source = "none"
    chosen: dict[str, Any] = {}
    if gh_found and local_found:
        if _is_newer_version(str(local_apk["version"]), str(gh_info["version"])):
            chosen_source = "local"
            chosen = local_apk
        else:
            chosen_source = "github_release"
            chosen = gh_info
    elif gh_found:
        chosen_source = "github_release"
        chosen = gh_info
    elif local_found:
        chosen_source = "local"
        chosen = local_apk

    repo_str = str(gh_info.get("repo") or cfg["release_repo"])
    releases_url = str(gh_info.get("releases_url") or f"{cfg['release_repo'].rstrip('/')}/releases")
    local_download_url = "/api/apk/download" if local_found else ""
    gh_download_url = str(gh_info.get("download_url") or "") if gh_found else ""

    if chosen_source == "github_release":
        primary_download = gh_download_url
    elif chosen_source == "local":
        primary_download = local_download_url
    else:
        primary_download = ""

    return {
        "available": chosen_source != "none",
        "source": chosen_source,
        "repo": repo_str,
        "releases_url": releases_url,
        "latest_version": str(chosen.get("version") or ""),
        "version_code": int(chosen.get("version_code") or 0),
        "tag_name": str(chosen.get("tag_name") or (f"v{chosen['version']}" if chosen.get("version") else "")),
        "filename": str(chosen.get("filename") or ""),
        "size_bytes": int(chosen.get("size_bytes") or 0),
        "notes": str(chosen.get("notes") or ""),
        "published_at": str(chosen.get("published_at") or ""),
        "download_url": primary_download,
        "github_download_url": gh_download_url,
        "local_download_url": local_download_url,
        "html_url": str(gh_info.get("html_url") or releases_url),
        "github_error": "" if gh_info.get("ok") else str(gh_info.get("error") or ""),
        "cached": cached,
    }

