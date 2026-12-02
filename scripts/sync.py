#!/usr/bin/env python3
"""Sync Instagram posts into data/posts.json + media/, classifying each new post with AI.

Env:
  IG_ACCESS_TOKEN    Required. Either an Instagram Login token (starts with "IG") or a
                     Facebook Page token for the Page linked to the Instagram account.
  OPENAI_API_KEY     or ANTHROPIC_API_KEY for AI tagging/filtering (optional).
  RECLASSIFY=1       re-run AI on all posts.
  IG_API_BASE        override API base (testing).
Usage:
  python scripts/sync.py            sync posts
  python scripts/sync.py --refresh  print a refreshed long-lived token
"""
import base64, io, json, os, re, sys, urllib.parse, urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
MEDIA = ROOT / "media"
TOKEN = os.environ.get("IG_ACCESS_TOKEN", "")
FB_LOGIN = bool(TOKEN) and not TOKEN.startswith("IG")
API = os.environ.get("IG_API_BASE", "https://graph.facebook.com" if FB_LOGIN else "https://graph.instagram.com")
VERSION = "v21.0"
IG_USER = "me"
MEDIA_FIELDS = ("id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,"
                "children{id,media_type,media_url,thumbnail_url}")


def http(url, data=None, headers=None, timeout=60):
    req = urllib.request.Request(url, data=data, headers=headers or {})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.read()
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"HTTP {e.code} for {url.split('?')[0]}: {e.read()[:500].decode(errors='replace')}")


def ig(path, **params):
    params["access_token"] = os.environ["IG_ACCESS_TOKEN"]
    url = path if path.startswith("http") else f"{API}/{VERSION}/{path}?{urllib.parse.urlencode(params)}"
    return json.loads(http(url))


def load(path, default):
    return json.loads(path.read_text()) if path.exists() else default


def save(path, obj):
    path.write_text(json.dumps(obj, indent=2, ensure_ascii=False) + "\n")


def resolve_ig_user():
    """With a Facebook Page/User token, find the Instagram account linked to the Page."""
    global IG_USER
    if not FB_LOGIN:
        return
    me = ig("me", fields="instagram_business_account")
    if me.get("instagram_business_account"):
        IG_USER = me["instagram_business_account"]["id"]
        return
    for page in ig("me/accounts", fields="instagram_business_account").get("data", []):
        if page.get("instagram_business_account"):
            IG_USER = page["instagram_business_account"]["id"]
            return
    scopes = ig("debug_token", input_token=TOKEN).get("data", {}).get("granular_scopes", [])
    for scope in scopes:
        if scope.get("scope") == "instagram_basic" and scope.get("target_ids"):
            IG_USER = scope["target_ids"][0]
            return
    raise RuntimeError("No Instagram account is linked to the Facebook Page(s) for this token")


def fetch_all_media():
    page = ig(f"{IG_USER}/media", fields=MEDIA_FIELDS, limit=50)
    items = []
    while True:
        items += page.get("data", [])
        nxt = page.get("paging", {}).get("next")
        if not nxt:
            return items
        page = json.loads(http(nxt))


def fetch_profile():
    for fields in ("username,name,profile_picture_url,followers_count,media_count", "username"):
        try:
            return ig(IG_USER, fields=fields)
        except RuntimeError as e:
            print("profile:", e, file=sys.stderr)
    return {}


def ext_for(url, default):
    m = re.search(r"\.(jpe?g|png|webp|heic|mp4|mov)(\?|$)", url, re.I)
    return "." + (m.group(1).lower() if m else default)


def download(url, stem, default_ext, max_bytes=None):
    for f in MEDIA.glob(stem + ".*"):
        return f.relative_to(ROOT).as_posix()
    blob = http(url, timeout=180)
    if max_bytes and len(blob) > max_bytes:
        return None
    ext = ext_for(url, default_ext)
    if ext in (".jpg", ".jpeg", ".png", ".webp", ".heic"):
        blob, ext = shrink(blob, ext)
    dest = MEDIA / (stem + ext)
    dest.write_bytes(blob)
    return dest.relative_to(ROOT).as_posix()


def shrink(blob, ext, max_px=2048):
    """Resize big photos to web size so the repo/site stays small (needs Pillow)."""
    try:
        from PIL import Image, ImageOps
    except ImportError:
        return blob, ext
    try:
        img = ImageOps.exif_transpose(Image.open(io.BytesIO(blob)))
        img.thumbnail((max_px, max_px))
        out = io.BytesIO()
        img.convert("RGB").save(out, "JPEG", quality=85, optimize=True, progressive=True)
        return (out.getvalue(), ".jpg") if out.tell() < len(blob) else (blob, ext)
    except Exception:
        return blob, ext


def build_items(post, cfg):
    """Download every image/video in a post. Returns list of {type, src, poster}."""
    children = post.get("children", {}).get("data") or [post]
    max_bytes = int(cfg.get("max_video_mb", 40) * 1024 * 1024)
    out = []
    for i, c in enumerate(children):
        stem = f"{post['id']}_{i}"
        if c.get("media_type") == "VIDEO":
            poster = download(c["thumbnail_url"], stem + "_poster", "jpg") if c.get("thumbnail_url") else None
            src = None
            if cfg.get("download_videos") and c.get("media_url"):
                src = download(c["media_url"], stem, "mp4", max_bytes)
            out.append({"type": "video", "src": src, "poster": poster})
        elif c.get("media_url"):
            out.append({"type": "image", "src": download(c["media_url"], stem, "jpg")})
    return out


# ---------- AI ----------

def ai_prompt(cfg, caption):
    cats = ", ".join(cfg["categories"])
    return (
        "You curate the portfolio website of a film & photography studio. "
        f"Look at this Instagram post (images + caption). {cfg['ai']['hide_rule']}\n"
        f"Caption: {caption or '(none)'}\n"
        "Reply with JSON only: {\"show\": bool, \"category\": one of [" + cats + "], "
        "\"tags\": [up to 5 short lowercase tags], \"title\": short title (max 6 words), "
        "\"alt\": one-sentence image description for accessibility}"
    )


def image_b64(paths):
    out = []
    for p in paths[:4]:
        f = ROOT / p
        if f.suffix.lower() in (".jpg", ".jpeg", ".png", ".webp") and f.exists():
            mime = "image/png" if f.suffix == ".png" else "image/webp" if f.suffix == ".webp" else "image/jpeg"
            out.append((mime, base64.b64encode(f.read_bytes()).decode()))
    return out


def classify_openai(cfg, caption, imgs):
    content = [{"type": "text", "text": ai_prompt(cfg, caption)}]
    content += [{"type": "image_url", "image_url": {"url": f"data:{m};base64,{b}", "detail": "low"}} for m, b in imgs]
    body = {"model": cfg["ai"]["openai_model"], "response_format": {"type": "json_object"},
            "messages": [{"role": "user", "content": content}]}
    r = json.loads(http("https://api.openai.com/v1/chat/completions", json.dumps(body).encode(),
                        {"Authorization": f"Bearer {os.environ['OPENAI_API_KEY']}", "Content-Type": "application/json"}))
    return r["choices"][0]["message"]["content"]


def classify_anthropic(cfg, caption, imgs):
    content = [{"type": "image", "source": {"type": "base64", "media_type": m, "data": b}} for m, b in imgs]
    content.append({"type": "text", "text": ai_prompt(cfg, caption)})
    body = {"model": cfg["ai"]["anthropic_model"], "max_tokens": 400, "messages": [{"role": "user", "content": content}]}
    r = json.loads(http("https://api.anthropic.com/v1/messages", json.dumps(body).encode(),
                        {"x-api-key": os.environ["ANTHROPIC_API_KEY"], "anthropic-version": "2023-06-01",
                         "content-type": "application/json"}))
    return r["content"][0]["text"]


def fallback_classify(cfg, caption):
    text = (caption or "").lower()
    hashtags = re.findall(r"#(\w+)", text)
    category = "Other"
    for cat in cfg["categories"]:
        words = cat.lower().rstrip("s").split()
        if any(w in text for w in words):
            category = cat
            break
    first_line = (caption or "").strip().split("\n")[0]
    title = re.sub(r"#\w+", "", first_line).strip()[:60]
    return {"show": True, "category": category, "tags": hashtags[:5], "title": title, "alt": title, "ai": False}


def ai_provider(cfg):
    provider = cfg["ai"].get("provider", "auto")
    if provider == "auto":
        provider = "openai" if os.environ.get("OPENAI_API_KEY") else "anthropic" if os.environ.get("ANTHROPIC_API_KEY") else "none"
    return provider


def ai_enabled(cfg):
    return ai_provider(cfg) != "none"


def classify(cfg, caption, items):
    provider = ai_provider(cfg)
    if provider == "none":
        return fallback_classify(cfg, caption)
    imgs = image_b64([it["src"] if it["type"] == "image" else it.get("poster") for it in items if it.get("src") or it.get("poster")])
    try:
        raw = (classify_openai if provider == "openai" else classify_anthropic)(cfg, caption, imgs)
        res = json.loads(raw[raw.find("{"): raw.rfind("}") + 1])
        if res.get("category") not in cfg["categories"]:
            res["category"] = "Other"
        res["ai"] = True
        return res
    except Exception as e:  # never fail the whole sync because of AI
        print(f"AI classify failed, using fallback: {e}", file=sys.stderr)
        return fallback_classify(cfg, caption)


# ---------- main ----------

def refresh_token():
    if FB_LOGIN:  # Page tokens made from a long-lived user token don't expire
        print(TOKEN)
        return
    r = json.loads(http(f"{API}/refresh_access_token?grant_type=ig_refresh_token&access_token="
                        + urllib.parse.quote(os.environ["IG_ACCESS_TOKEN"])))
    print(r["access_token"])


def main():
    if "--refresh" in sys.argv:
        return refresh_token()
    cfg = load(ROOT / "config.json", {})
    DATA.mkdir(exist_ok=True)
    MEDIA.mkdir(exist_ok=True)
    existing = {p["id"]: p for p in load(DATA / "posts.json", [])}
    reclassify = os.environ.get("RECLASSIFY") == "1"

    resolve_ig_user()
    remote = fetch_all_media()
    print(f"Instagram returned {len(remote)} posts; {len(existing)} already on site")
    posts, new = [], 0
    for m in remote:
        post = existing.get(m["id"])
        if not post:
            new += 1
            items = build_items(m, cfg)
            post = {"id": m["id"], "permalink": m.get("permalink"), "timestamp": m.get("timestamp"),
                    "media_type": m.get("media_type"), "caption": m.get("caption", ""), "items": items}
            post.update(classify(cfg, post["caption"], items))
        elif reclassify or (not post.get("ai") and ai_enabled(cfg)):
            post.update(classify(cfg, post["caption"], post["items"]))
        posts.append(post)

    if not cfg.get("remove_deleted_posts", True):
        ids = {p["id"] for p in posts}
        posts += [p for i, p in existing.items() if i not in ids]
    else:
        keep = {f for p in posts for it in p["items"] for f in (it.get("src"), it.get("poster")) if f}
        for f in MEDIA.iterdir():
            if not f.name.startswith(".") and f.relative_to(ROOT).as_posix() not in keep:
                f.unlink()

    posts.sort(key=lambda p: p.get("timestamp") or "", reverse=True)
    save(DATA / "posts.json", posts)

    profile = fetch_profile()
    profile.pop("profile_picture_url", None)
    profile.pop("id", None)
    profile["synced_at"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
    save(DATA / "profile.json", profile)
    print(f"Added {new} new posts; site now has {len(posts)} posts ({sum(p.get('show', True) for p in posts)} shown)")


if __name__ == "__main__":
    main()
