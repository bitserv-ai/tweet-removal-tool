# 🐦 Advanced Tweet Removal Tool

<p align="center">
  <strong>Delete tweets, replies, reposts, and likes for free, privately, locally, and on your terms.</strong>
</p>

**Advanced Tweet Removal Tool** is a modern, **local-first Chrome extension** for reviewing and selectively removing your X (formerly Twitter) activity: tweets, replies, reposts, and likes. There are **no external servers, no subscriptions, and no data collection**. Every action runs directly inside your browser.

**Current version: `2.0.1`** (see `manifest.json`)

> **Fork notice:** This project is a fork of [iteratequickly/Tweet-Removal-Tool](https://github.com/iteratequickly/Tweet-Removal-Tool). It extends the original with replies, reposts, likes, keep-last-N-days retention, auto-clean, and a hardened mutation/abort model.

> **Disclaimer:** This project is not affiliated with, endorsed by, or supported by Twitter/X. It operates locally within your browser and mirrors official web requests to assist with manual activity management.

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Version](https://img.shields.io/badge/Version-2.0.1-1d9bf0)](manifest.json)
[![Chrome Version](https://img.shields.io/badge/Chrome-88%2B-blue)](https://www.google.com/chrome/)
[![Platform Support](https://img.shields.io/badge/Platforms-Chrome%2C%20Edge%2C%20Brave%2C%20Opera%2C%20Vivaldi-green)](https://www.google.com/chrome/)

<p align="center">
  <img src="assets/banner.png" alt="Advanced Tweet Removal Tool Preview" width="800">
</p>

---

## ✨ Why This Tool Exists

Most tweet deletion services are either **paid**, **server-based**, or **all-or-nothing**. This tool is built for people who want full control, transparency, and privacy.

**What makes it different:**

- 💰 **100% free:** No limits, tiers, subscriptions, or pay-to-delete restrictions.  
- 🔒 **Privacy first:** Operates entirely within your browser. Login tokens, tweets, and cookies never leave your computer.  
- 🔑 **No credentials required:** Uses your existing logged-in X session. You never enter your password into the extension.  
- 🔍 **Selective deletion:** Review tweets in a visual grid and choose exactly what to delete instead of removing everything blindly.  
- 💬 **Replies, reposts & likes:** Switch between Tweets, Replies, Reposts, and Likes — delete replies, unrepost, or remove likes the same way.  
- 📅 **Keep last N days:** One-click multi-select for everything older than 7 / 14 / 30 / 90 days (recent items stay kept). Missing/unknown dates are **kept** (fail-safe), not treated as old.  
- 🔁 **Auto-clean until period:** Keeps loading older pages and deleting/unliking until the keep-last boundary is reached. Stop anytime (Stop / Close abort before the next mutation; mode switches are locked while a run is active). Manual delete never silently escalates into auto-clean.  
- ✅ **Ack-checked mutations:** Deletes/unlikes/unreposts only count after a real GraphQL success ack (2xx + expected payload key; HTTP 404 is never success).  
- ❤️ **Likes time axis:** X no longer exposes when you liked a post. Keep-last for likes uses the **tweet’s** `created_at` (cards say `Tweet date ·`); auto-clean confirms that clearly.  
- ⚡ **No API keys:** Works immediately by mirroring official web requests. No developer account or API access is required.
- 🎯 **User-controlled:** Review each item individually before deletion, unlike blind bulk deletion tools.

---

## 🙌 Thank You

Thanks to everyone who's used this tool! It genuinely means a lot to see people finding it useful.

If the tool has helped you clean up your X history, consider:

- ⭐ **Starring the repo**, since it helps others discover the project
- 🔀 **Contributing** a PR if you'd like to help improve it
- 📢 **Sharing it** with anyone else looking for a free, private way to manage their tweets

Every bit of support helps keep this project going. Thanks again! 🐦

---

## 🚀 Getting Started

### Installation

1. **Get the extension (v2.0.1):**
   - Clone this repository, or use **Code → Download ZIP** on GitHub for the branch you want
   - Extract/keep the folder in a permanent location (do not delete it after loading!)

2. **Load into Chrome:**
   - Open Chrome and navigate to `chrome://extensions/`
   - Enable **Developer mode** (toggle in top right corner)
   - Click **Load unpacked**
   - Select the extracted folder containing `manifest.json`

### How to Use

1. Log in to your account at [https://x.com](https://x.com).  
2. Click the extension icon to launch the sidebar.  
3. Choose a content type: **Tweets**, **Replies**, **Reposts**, or **Likes**.  
4. Click **Initialise Search** to fetch your recent activity.  
5. Optionally tap **7 / 14 / 30 / 90 days** to select everything older than that window (the last N days stay unselected; unknown dates stay unselected).  
6. Review the list, adjust the selection if needed, then confirm delete/unlike — or start **Auto-clean** for older pages (Stop anytime).  
7. Use **Load More** to paginate further — an active retention filter re-applies to newly loaded older items. Items you manually checked that are still inside the keep-last window stay selected (`included`).  


---

## 🔐 Privacy & Security

### What data does this tool collect?
**None.** The tool operates entirely within your browser with:
- No external server communication
- No data logging or analytics
- No credential storage
- No persistent data (all cleared when sidebar closes)

### How does authentication work?
The tool reuses your existing X.com browser session. It reads:
- The `twid` cookie for your User ID
- The `ct0` cookie for CSRF tokens
- The Bearer token from the loaded JavaScript on X.com

These tokens are never transmitted outside your browser or stored persistently.

### Can I audit the code?
Yes! This is open-source software. Review the complete source code in this repository before installing.

---

## 🌍 Browser Compatibility

| Browser          | Supported | Notes                               |
|------------------|-----------|-------------------------------------|
| Google Chrome    | ✅ Yes     | Version 88 and above                |
| Microsoft Edge   | ✅ Yes     | Chromium-based versions             |
| Brave            | ✅ Yes     | Shields may need to allow X scripts |
| Opera / Vivaldi  | ✅ Yes     | Chromium-based versions             |
| Mobile Browsers  | ❌ No      | Extensions are not supported        |

---

## ❓ Frequently Asked Questions

<details>
<summary><strong>Why can I only see 40 items at a time?</strong></summary>

<br>

The tool fetches tweets, replies, reposts, or likes using the same GraphQL API that X.com uses, which returns paginated results. Click "Load More" to fetch additional batches via the timeline cursor. Note that the X API has limitations on how far back you can retrieve items in a single session.

</details>

<details>
<summary><strong>Can I delete replies and remove likes?</strong></summary>

<br>

Yes. Use the **Content Type** switcher to choose Tweets, Replies, Reposts, or Likes. Replies use `DeleteTweet`. Reposts use `DeleteRetweet` against the original tweet id (skipped if that source id is missing). Likes are removed with `UnfavoriteTweet` (success requires a GraphQL `unfavorite_tweet: "Done"` ack). Keep-last for likes uses the **liked tweet’s date** (X’s likes `sortIndex` is not a usable like-time anymore). On current X, likes are under [x.com/i/history/likes](https://x.com/i/history/likes). X may keep cached likes/reposts visible for a short time after removal.

</details>

<details>
<summary><strong>Will this tool get my account suspended?</strong></summary>

<br>

The tool mimics normal user interactions and includes rate limiting (600ms between deletions). However, bulk deletions may still trigger automatic detection systems on X. Use responsibly and within the Terms of Service of X.

</details>

<details>
<summary><strong>Can I recover deleted tweets?</strong></summary>

<br>

No. Once tweets are deleted through this tool, they cannot be recovered. Always review your selections carefully before confirming deletion.

</details>

<details>
<summary><strong>Why is my handle not being detected?</strong></summary>

<br>

The tool uses multiple fallback methods to detect your handle. If it shows "Unknown", the tool will still function using your User ID. Ensure you are logged into X.com before launching the extension.

</details>

<details>
<summary><strong>Does this work with protected or private accounts?</strong></summary>

<br>

Yes, the tool works with any account type as long as you are logged in. Tweets and replies are limited to content you authored; likes are limited to items from your own likes timeline.

</details>

---

### ⚠️ Limitations & Constraints

- **Session-dependent:** Requires active X.com authentication
- **API pagination:** Cannot access tweets beyond GraphQL response limits
- **Rate limits:** 600ms delay may not prevent all rate-limit errors
- **GraphQL volatility:** X.com may change query structures
- **No undo:** Deleted tweets cannot be recovered through the tool

---

## 🛠️ Technical Background (For Developers)

```mermaid
flowchart TD
    Start([Browser Extension Loads]) --> IIFE{Sidebar Already<br/>Exists?}
    IIFE -->|Yes| StopDup([Abort: Prevent Duplicate])
    IIFE -->|No| Init[Initialise TweetRemovalTool]
    
    Init --> Identity[Identity Resolution]
    Identity --> ID1[Cookie: twid to UID]
    Identity --> ID3[DOM: Profile Link to Handle]
    
    Init --> Discovery[Discovery class]
    Discovery --> D1[Scan Inline Scripts]
    Discovery --> D2[Fetch External Bundles<br/>per-URL timeout]
    D1 --> Extract[Extract Bearer Token<br/>& Operation IDs]
    D2 --> Extract
    Extract --> Registry[(Endpoint Registry<br/>live vs fallback)]
    
    Registry --> UI[Build & Inject Sidebar UI]
    UI --> Ready[System Ready]
    
    Ready --> Fetch[User: Initialise Search]
    Fetch --> Mode{Content Mode}
    Mode -->|Tweets| API1[GET UserTweets]
    Mode -->|Replies| API2[GET UserRepliesTimeline / UserTweetsAndReplies]
    Mode -->|Reposts| API2b[GET UserRepostsTimeline / UserTweets]
    Mode -->|Likes| API3[GET Likes]
    API1 --> Parse[parseTimeline walker]
    API2 --> Parse
    API2b --> Parse
    API3 --> Parse
    Parse --> Filter{Mode Filter<br/>Tweets / Replies / Reposts / Likes}
    Filter -->|No| Skip[Skip Entry]
    Filter -->|Yes| Store[(Add to Vault Map)]
    Store --> Render[Render Item Cards]
    
    Render --> Select[User: Select Items]
    Select --> Queue[(Update Queue Set)]
    Queue --> Delete[User: Delete Selected]
    
    Delete --> Confirm{Confirm<br/>Action?}
    Confirm -->|No| Render
    Confirm -->|Yes| Loop[processQueue]
    Loop --> Action{Mode}
    Action -->|Tweets/Replies| API4[POST DeleteTweet]
    Action -->|Reposts| API4b[POST DeleteRetweet]
    Action -->|Likes| API5[POST UnfavoriteTweet]
    API4 --> Wait[600ms Delay / 429 Backoff]
    API4b --> Wait
    API5 --> Wait
    Wait --> Update[Update UI & State]
    Update --> Next{More Items?}
    Next -->|Yes| Loop
    Next -->|No| Done([Batch Complete])
    
    Loop -.-> AbortPath[Stop / Close / runToken abort]
    AbortPath -.-> Done
    
    style Init fill:#1d9bf0,color:#fff
    style Discovery fill:#00ba7c,color:#fff
    style Parse fill:#f4212e,color:#fff
    style Loop fill:#f4212e,color:#fff
```

### Architecture Deep Dive

<details>
<summary><strong>1. Isolation & Injection Strategy</strong></summary>

<br>

The content script is an IIFE that installs a single `window.__TRT__` instance. Re-injection destroys a prior live instance when possible; if an orphaned sidebar DOM node remains without a reachable controller, injection bails so two UIs cannot fight over the same tab.

</details>

<details>
<summary><strong>2. Identity Resolution Pipeline</strong></summary>

<br>

`resolveIdentity()` reads `twid` → uid. The screen name comes from the profile DOM link (`AppTabBar_Profile_Link`); an optional read of `window.__INITIAL_STATE__` exists but is usually unavailable in the content-script isolated world, so the DOM path is what users see. `start()` always re-resolves uid/handle/csrf. Mutations call `assertIdentity()` so a missing or switched `twid` aborts the run.

</details>

<details>
<summary><strong>3. Dynamic GraphQL Endpoint Discovery</strong></summary>

<br>

The `Discovery` class scans inline scripts, then fetches external bundles (each with a short AbortSignal timeout). It extracts Bearer + `queryId`/`operationName` pairs into a registry marked `discovered` vs `fallback`. Provenance reports only non-fallback ops as live; `ready()` ignores fallbacks so a retry cannot claim “Security Verified” on stale IDs. Hardcoded `FALLBACK_OPS` fill gaps after the live scan.

</details>

<details>
<summary><strong>4. Timeline parsing</strong></summary>

<br>

`parseTimeline` walks the GraphQL JSON recursively, counts raw tweet entries before mode filtering, and `normalizeItem` builds vault records. Missing dates stay `timestamp: null` (fail-safe: not treated as older). **Likes** always use the tweet’s `created_at` (labeled `Tweet date ·`) because likes `sortIndex` is no longer a real like-time. **Reposts** may still prefer entry `sortIndex` via `timestampFromSortIndex` (epoch or Snowflake) when that value looks valid.

</details>

<details>
<summary><strong>5. State Management Architecture</strong></summary>

<br>

Core sets/maps on `TweetRemovalTool.state` (v1.6+):

- `vault` — loaded items (ID → data)
- `queue` — IDs selected for the next mutation batch
- `excluded` — manually unchecked IDs (survives retention rebuilds)
- `included` — manually checked kept/newer IDs under retention (sticky across Load More / prefetch)
- `deleted` / `skipped` — successful acks vs hard skips (deleted IDs are not re-ingested)
- `retainDays` — sticky keep-last window until cleared or search reset
- Run token (`runId` + `AbortController`) — single active fetch/mutation generation per tab

</details>

<details>
<summary><strong>6. Mutation engine (ack-checked, abortable)</strong></summary>

<br>

v1.6+ no longer treats bare `response.ok` as success. Manual delete and auto-clean share one `processQueue` path that:

- Requires explicit confirm (manual selection only; auto-clean has its own multi-page confirm — no silent escalation).
- Aborts on Stop / Close via a run token + `AbortController` before the next mutation; mode switches are locked while a run is active (Stop first).
- Counts success only when HTTP is 2xx, GraphQL has no `errors`, and the op-specific ack key is present (`delete_tweet` / `unretweet` / `unfavorite_tweet: "Done"`). HTTP 404 is never success.
- Skips `DeleteRetweet` when `sourceTweetId` is missing (never sends the wrapper id as `source_tweet_id`).
- Uses `location.origin` (`https://x.com` or `https://twitter.com`) for API requests, with ~600ms spacing and rate-limit backoff on mutations and timeline GETs.

</details>

<details>
<summary><strong>7. Authentication Context Reuse</strong></summary>

<br>

Authentication reuses the signed-in X session: Bearer from discovery, `ct0` CSRF (refreshed before requests), `twid` → uid, and the handle from identity resolution. Nothing is persisted outside the open sidebar.

</details>

---

## ⚖️ Licence and Terms

### Terms of Service
Bulk or repetitive actions may conflict with platform Terms of Service regarding automation. Users are solely responsible for compliance with applicable terms and rate limits.  

### Disclaimer
This software is provided "as-is", without warranty of any kind. The authors are not responsible for account restrictions, suspensions, or data loss resulting from the use of this tool.  

### Licence
This project is licensed under the **MIT Licence**. See the [LICENSE](LICENSE) file for details.

---

## 🙏 Acknowledgements

Inspired by the research and tools developed by:

- [DeleteTweets by Lyfhael](https://github.com/Lyfhael/DeleteTweets)  
- [tweetXer by lucahammer](https://github.com/lucahammer/tweetXer)
