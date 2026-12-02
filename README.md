# ARES Films website

Portfolio site that auto-syncs posts from Instagram [@ares_filmss](https://www.instagram.com/ares_filmss).
AI looks at each new post, picks a category, writes a title and alt text, and hides posts that aren't portfolio work.

- Site: GitHub Pages (static: `index.html`, `assets/`, `data/posts.json`, `media/`)
- Sync: `.github/workflows/sync.yml` runs hourly → `scripts/sync.py` → commits new posts/images
- Token refresh: `.github/workflows/refresh-token.yml` refreshes the Instagram token weekly

## One-time setup

### 1. Make Instagram a professional account
Instagram app → Settings → Account type and tools → Switch to professional account (Creator or Business).

### 2. Create a Meta app and get an Instagram token
1. Go to https://developers.facebook.com/apps → **Create app** → use case **"Manage messaging & content on Instagram"** → type **Business**.
2. In the app: **Instagram → API setup with Instagram login**.
3. Under **Generate access tokens**, click **Add account** and log in as `ares_filmss`.
   (If asked, add `ares_filmss` as an Instagram tester under App roles → Roles and accept the invite in Instagram settings.)
4. Click **Generate token** and copy it. It's a long-lived token (60 days; the refresh workflow keeps it alive).

The app can stay in Development mode — you only read your own account.

**Alternative (Facebook login):** if the Instagram login route fails, use a Facebook Page token for the Page linked to @ares_filmss
(Graph API Explorer → permissions `instagram_basic`, `pages_show_list`, `pages_read_engagement`). Extend it in the
Access Token Debugger, then exchange it for a non-expiring Page token. `sync.py` auto-detects the token type.

### 3. Add GitHub secrets
Repo → Settings → Secrets and variables → Actions → **New repository secret**:

| Secret | Required | What |
|---|---|---|
| `IG_ACCESS_TOKEN` | yes | Token from step 2 |
| `OPENAI_API_KEY` or `ANTHROPIC_API_KEY` | for AI | Without it, categories come from hashtags/caption words |
| `GH_PAT` | for auto token refresh | Fine-grained GitHub token for this repo with **Secrets: Read and write** |

### 4. Run it
Actions → **Sync Instagram** → **Run workflow**. Posts appear on the site in about a minute.

## Customizing (`config.json`)
- `site`: name, tagline, links.
- `categories`: the AI picks one of these. After changing, run the workflow with **reclassify** checked.
- `ai.hide_rule`: what the AI should hide.
- `hidden_ids` / `force_show_ids`: manually hide or show a post (ids are in `data/posts.json`).
- `category_overrides`: `{"<post id>": "Weddings"}` to fix a category.
- `filter_by`: `"caption_tag"` makes the filter buttons use each caption's first line (text before the first blank line), e.g. "HCGN 5th Anniversary!". Remove it to filter by `categories` instead.
- `download_videos` / `max_video_mb`: videos larger than this show a poster and link to Instagram.

## Local preview
```
python3 -m http.server 8080
```
Open http://localhost:8080.
