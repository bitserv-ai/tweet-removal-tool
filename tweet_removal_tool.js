/**
 * Advanced Tweet Removal Tool — v2.0.0
 *
 * Local-first sidebar for reviewing and removing your own X posts, replies,
 * reposts, and likes. Runs entirely in the signed-in browser session.
 *
 * First principles:
 * 1. Discover live GraphQL ops from X's own bundles (fallbacks only as backup).
 * 2. Fetch the same timelines the web client uses.
 * 3. Mutate only with explicit user confirmation / auto-clean start.
 * 4. Treat GraphQL acks as success — never bare HTTP status alone.
 * 5. Keep retention ("keep last N days") sticky until the user clears it.
 * 6. One mutation engine per tab; Stop/Close abort before the next mutation.
 *    Mode switches are locked while a run is active (Stop first).
 *
 * v1.6 critical patches (F1–F3): runToken/AbortController abort; no silent auto-clean
 * escalation; excluded Set for manual unchecks; 404 ≠ success; honest fallback provenance.
 * v1.6.1 (F4/F8/F9/F10/F17): fail-safe retention; unified Stop; auto progress break;
 * honest auth/429/skip logs; abortable request timeouts.
 * v1.6.2 (F5/F6/F7/F12): like/repost entry time via sortIndex; pin fetch op+cursor;
 * raw-entry idle/end detection; twid identity gate before mutations.
 * v1.6.3 (F11/F13–F16/F18–F22): prefetch abort on retain clear; skip deleted on ingest;
 * partial GraphQL errors; textContent log; DeleteRetweet source guard; origin-aware API;
 * light render delegation.
 * v1.6.4: registry discovery runs on its own abort signal and locks init/mode/retain
 * controls while starting; aborted discovery never installs fallback registry.
 * v1.6.5: decode X's HTML-entity-encoded full_text once (no HTML injection) before
 * escaping; restore card/button hover transitions and small layout polish.
 * v1.6.6: Snowflake sortIndex decode for likes/reposts; honest likes auto-clean consent;
 * discovery live≠fallback; identity re-resolve; GET 429 backoff; bundle fetch timeout;
 * abort prefetch before manual batch; sticky included selections; README align.
 * v2.0.0: public release rename + replies/reposts/likes, retention auto-clean, hardened
 * abort/ack/discovery model (cumulative 1.6.x).
 */
(function () {
    // Re-injection runs in the same isolated world, so window.__TRT__ is visible to us.
    const existing = window.__TRT__;
    if (existing && !existing.destroyed && document.getElementById('trt-sidebar')) return;
    if (existing && typeof existing.destroy === 'function') existing.destroy();
    // A sidebar we cannot reach (e.g. from an orphaned older script) may still own a loop.
    if (document.getElementById('trt-sidebar')) return;

    const VERSION = '2.0.0';
    const DAY_MS = 24 * 60 * 60 * 1000;
    const ACTION_DELAY_MS = 600;
    const RATE_LIMIT_WAIT_MS = 60_000;
    const REQUEST_TIMEOUT_MS = 30_000;
    const DISCOVERY_BUNDLE_TIMEOUT_MS = 18_000;
    const MAX_RATE_LIMIT_WAIT_MS = 15 * 60 * 1000;
    const MAX_ACTION_ATTEMPTS = 5;
    const MAX_AUTO_PAGES = 200;
    const MAX_PREFETCH_PAGES = 40;
    const MAX_IDLE_PAGES = 3;

    const MODES = {
        tweets: {
            key: 'tweets',
            label: 'Tweets',
            fetchOps: ['UserTweets'],
            actionOp: 'DeleteTweet',
            actionVerb: 'Delete',
            actionPast: 'Deleted',
            confirmNoun: 'posts'
        },
        replies: {
            key: 'replies',
            label: 'Replies',
            fetchOps: ['UserRepliesTimeline', 'UserTweetsAndReplies'],
            actionOp: 'DeleteTweet',
            actionVerb: 'Delete',
            actionPast: 'Deleted',
            confirmNoun: 'replies'
        },
        reposts: {
            key: 'reposts',
            label: 'Reposts',
            fetchOps: ['UserRepostsTimeline', 'UserTweets'],
            actionOp: 'DeleteRetweet',
            actionVerb: 'Unrepost',
            actionPast: 'Unreposted',
            confirmNoun: 'reposts'
        },
        likes: {
            key: 'likes',
            label: 'Likes',
            fetchOps: ['Likes'],
            actionOp: 'UnfavoriteTweet',
            actionVerb: 'Unlike',
            actionPast: 'Unliked',
            confirmNoun: 'likes',
            hint: 'Likes live at x.com/i/history/likes. Keep-last uses like time when timeline sortIndex decodes (epoch or Snowflake); otherwise tweet date (cards say “Tweet date”). Period stays locked until auto-clean finishes.'
        }
    };

    const FALLBACK_OPS = {
        UserTweets: 'V7H0Ap3_Hh2FyS75OCDO3Q',
        UserRepliesTimeline: 'fpl-c0_APDI3nZ1CeeBMbg',
        UserTweetsAndReplies: 'FmuxExUC21Xn_C2NwtX5sQ',
        UserRepostsTimeline: 'bWzOK-jDN4SYVcF6AQ22Qw',
        Likes: 'ZjyvI1V9gajq5eclHCObzA',
        DeleteTweet: 'VaenaVgh5q5ih7kvyVjgtg',
        DeleteRetweet: 'ZyZigVsNiFO6v1dEks1eWg',
        UnfavoriteTweet: 'ZYKSe-w7KEslx3JhSIk5LA'
    };

    const REQUIRED_OPS = ['UserTweets', 'Likes', 'DeleteTweet', 'UnfavoriteTweet', 'DeleteRetweet'];
    const ACTION_OPS = ['DeleteTweet', 'DeleteRetweet', 'UnfavoriteTweet'];
    const REPLY_OPS = ['UserRepliesTimeline', 'UserTweetsAndReplies'];
    const RETAIN_DAYS = [7, 14, 30, 90];
    const DEFAULT_RETAIN_HINT = 'Keeps the last N days. The selected period stays locked until auto-clean finishes processing everything older.';

    // Best-effort feature flags for timeline GETs. Live-discovered queryIds are preferred
    // (see resolveFetchTargets); FEATURES are not extracted per-op from X bundles (F15 residual).
    const FEATURES = {
        rweb_video_screen_enabled: false,
        rweb_cashtags_enabled: true,
        profile_label_improvements_pcf_label_in_post_enabled: true,
        responsive_web_profile_redirect_enabled: true,
        rweb_tipjar_consumption_enabled: false,
        verified_phone_label_enabled: false,
        creator_subscriptions_tweet_preview_api_enabled: true,
        responsive_web_graphql_timeline_navigation_enabled: true,
        premium_content_api_read_enabled: false,
        communities_web_enable_tweet_community_results_fetch: true,
        c9s_tweet_anatomy_moderator_badge_enabled: true,
        responsive_web_grok_analyze_button_fetch_trends_enabled: false,
        responsive_web_grok_analyze_post_followups_enabled: true,
        rweb_cashtags_composer_attachment_enabled: true,
        responsive_web_jetfuel_frame: true,
        rweb_sports_post_context_enabled: true,
        x_elections_post_context_enabled: true,
        responsive_web_grok_share_attachment_enabled: true,
        responsive_web_grok_annotations_enabled: true,
        articles_preview_enabled: true,
        responsive_web_edit_tweet_api_enabled: true,
        rweb_conversational_replies_downvote_enabled: false,
        graphql_is_translatable_rweb_tweet_is_translatable_enabled: true,
        view_counts_everywhere_api_enabled: true,
        longform_notetweets_consumption_enabled: true,
        responsive_web_twitter_article_tweet_consumption_enabled: true,
        content_disclosure_indicator_enabled: true,
        content_disclosure_ai_generated_indicator_enabled: true,
        responsive_web_grok_show_grok_translated_post: true,
        responsive_web_grok_analysis_button_from_backend: true,
        post_ctas_fetch_enabled: true,
        freedom_of_speech_not_reach_fetch_enabled: true,
        standardized_nudges_misinfo: true,
        tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled: true,
        longform_notetweets_rich_text_read_enabled: true,
        longform_notetweets_inline_media_enabled: false,
        responsive_web_nested_quote_preview_enabled: true,
        responsive_web_grok_image_annotation_enabled: true,
        responsive_web_grok_imagine_annotation_enabled: true,
        responsive_web_grok_community_note_auto_translation_is_enabled: true,
        responsive_web_enhance_cards_enabled: false
    };

    const FIELD_TOGGLES = { withArticlePlainText: false };

    /* ── helpers ───────────────────────────────────────────────────────── */

    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    const isAbortError = (err) => err?.name === 'AbortError';

    /** Combine run abort with a per-request timeout when the platform supports it. */
    const requestSignal = (token, timeoutMs = REQUEST_TIMEOUT_MS) => {
        const parts = [];
        if (token?.signal) parts.push(token.signal);
        if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
            try { parts.push(AbortSignal.timeout(timeoutMs)); } catch (_) { /* ignore */ }
        }
        if (!parts.length) return undefined;
        if (parts.length === 1) return parts[0];
        if (typeof AbortSignal.any === 'function') {
            try { return AbortSignal.any(parts); } catch (_) { /* ignore */ }
        }
        return token?.signal;
    };

    /** Prefer x-rate-limit-reset when present; otherwise default wait. Always capped. */
    const rateLimitWaitMs = (response) => {
        const raw = response?.headers?.get?.('x-rate-limit-reset');
        if (raw == null || raw === '') return RATE_LIMIT_WAIT_MS;
        const n = Number(raw);
        if (!Number.isFinite(n) || n < 0) return RATE_LIMIT_WAIT_MS;
        let wait;
        if (n > 1e12) wait = n - Date.now();
        else if (n > 1e9) wait = n * 1000 - Date.now();
        else wait = n * 1000;
        return Math.min(MAX_RATE_LIMIT_WAIT_MS, Math.max(1000, wait));
    };

    const cookie = (name) => {
        const m = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
        return m ? decodeURIComponent(m[1]) : null;
    };

    const escapeHtml = (value) => String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

    const NAMED_ENTITIES = new Map([
        ['amp', '&'], ['lt', '<'], ['gt', '>'], ['quot', '"'], ['apos', "'"]
    ]);
    // Single-pass decode (never re-scans output, so `&amp;lt;` -> `&lt;`). Pure string
    // work: nothing is parsed as HTML. Callers must still escapeHtml before innerHTML.
    const decodeEntities = (value) => String(value ?? '').replace(
        /&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z]+));/g,
        (match, dec, hex, name) => {
            if (name) return NAMED_ENTITIES.get(name) ?? match;
            const cp = dec != null ? parseInt(dec, 10) : parseInt(hex, 16);
            const valid = Number.isInteger(cp) && cp > 0 && cp <= 0x10FFFF
                && !(cp >= 0xD800 && cp <= 0xDFFF);
            return valid ? String.fromCodePoint(cp) : match;
        }
    );

    const formatTweetDate = (dateStr) => {
        if (!dateStr) return 'Unknown Date';
        const d = new Date(dateStr);
        if (Number.isNaN(d.getTime())) return 'Unknown Date';
        const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true }).toUpperCase();
        const day = d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
        return `${time} · ${day}`;
    };

    /**
     * X timeline entry.sortIndex may be epoch-ms, epoch-seconds, or a Twitter Snowflake.
     * Prefer epoch windows first; Snowflake-scale values (>1e15, outside ms window) decode
     * via BigInt: (n >> 22) + 1288834974657, then the same plausible ms window.
     */
    const timestampFromSortIndex = (sortIndex) => {
        if (sortIndex == null || sortIndex === '') return null;
        const minMs = Date.UTC(2010, 0, 1);
        const maxMs = Date.now() + DAY_MS;

        const n = Number(sortIndex);
        if (Number.isFinite(n) && n > 0) {
            if (n >= minMs && n <= maxMs) return Math.floor(n);
            const asMs = Math.floor(n * 1000);
            if (n >= minMs / 1000 && n <= maxMs / 1000 && asMs >= minMs && asMs <= maxMs) return asMs;
        }

        // Snowflake path — Number loses precision above 2^53, so use BigInt on the raw string.
        try {
            const raw = typeof sortIndex === 'bigint' ? sortIndex : BigInt(String(sortIndex).trim());
            if (raw > 1_000_000_000_000_000n) { // > 1e15 and not already in epoch-ms window above
                const TWITTER_EPOCH = 1288834974657n;
                const ms = Number((raw >> 22n) + TWITTER_EPOCH);
                if (Number.isFinite(ms) && ms >= minMs && ms <= maxMs) return Math.floor(ms);
            }
        } catch (_) { /* ignore non-integer / overflow */ }

        return null;
    };

    const formatItemDateLabel = (item) => {
        const formatted = formatTweetDate(item?.date);
        if (!item) return formatted;
        if (item.kind === 'like' && item.timeSource !== 'entry') {
            return formatted === 'Unknown Date' ? 'Unknown Date (tweet date)' : `Tweet date · ${formatted}`;
        }
        if (item.kind === 'like' && item.timeSource === 'entry') {
            return formatted === 'Unknown Date' ? 'Unknown Date' : `Liked · ${formatted}`;
        }
        if (item.kind === 'repost' && item.timeSource === 'entry') {
            return formatted === 'Unknown Date' ? 'Unknown Date' : `Reposted · ${formatted}`;
        }
        return formatted;
    };

    const makeEndpoint = (name, queryId, source) => ({
        queryId,
        endpoint: `/i/api/graphql/${queryId}/${name}`,
        source
    });

    /** Same-origin API base (x.com or twitter.com) so fetches match the signed-in host. */
    const apiOrigin = () => {
        const origin = typeof location !== 'undefined' ? location.origin : '';
        if (origin === 'https://x.com' || origin === 'https://twitter.com') return origin;
        return 'https://x.com';
    };

    /* ── GraphQL discovery ─────────────────────────────────────────────── */

    class Discovery {
        constructor() {
            this.registry = new Map();
            this.bearer = null;
        }

        register(name, queryId, source = 'discovered') {
            if (!name || !queryId) return;
            this.registry.set(name, makeEndpoint(name, queryId, source));
        }

        scan(text) {
            if (!this.bearer) {
                const m = text.match(/"Bearer\s([a-zA-Z0-9%._-]+)"/);
                if (m) this.bearer = `Bearer ${m[1]}`;
            }
            const forward = /queryId\s*:\s*"([a-zA-Z0-9_-]+)"\s*,\s*operationName\s*:\s*"([a-zA-Z0-9_-]+)"/g;
            const reverse = /operationName\s*:\s*"([a-zA-Z0-9_-]+)"\s*,\s*queryId\s*:\s*"([a-zA-Z0-9_-]+)"/g;
            let m;
            while ((m = forward.exec(text))) this.register(m[2], m[1]);
            while ((m = reverse.exec(text))) this.register(m[1], m[2]);
        }

        isLiveOp(op) {
            const ep = this.registry.get(op);
            return !!(ep && ep.source !== 'fallback');
        }

        ready() {
            // Only live (non-fallback) ops count — retries must not short-circuit on prior fallbacks.
            return !!this.bearer
                && REQUIRED_OPS.every((op) => this.isLiveOp(op))
                && REPLY_OPS.some((op) => this.isLiveOp(op));
        }

        applyFallbacks() {
            const applied = [];
            for (const [name, queryId] of Object.entries(FALLBACK_OPS)) {
                if (!this.registry.has(name)) {
                    this.register(name, queryId, 'fallback');
                    applied.push(name);
                }
            }
            return applied;
        }

        /** Per-URL fetch signal: discovery abort + short timeout (does not kill other URLs). */
        bundleFetchSignal(discoverySignal) {
            const timeoutMs = DISCOVERY_BUNDLE_TIMEOUT_MS;
            if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
                try {
                    const timed = AbortSignal.timeout(timeoutMs);
                    if (discoverySignal && typeof AbortSignal.any === 'function') {
                        return { signal: AbortSignal.any([discoverySignal, timed]), cleanup: null };
                    }
                    return { signal: timed, cleanup: null };
                } catch (_) { /* fall through */ }
            }
            const local = new AbortController();
            const timer = setTimeout(() => local.abort(), timeoutMs);
            const onAbort = () => local.abort();
            if (discoverySignal) {
                if (discoverySignal.aborted) {
                    clearTimeout(timer);
                    local.abort();
                } else {
                    discoverySignal.addEventListener('abort', onAbort, { once: true });
                }
            }
            return {
                signal: local.signal,
                cleanup: () => {
                    clearTimeout(timer);
                    discoverySignal?.removeEventListener?.('abort', onAbort);
                }
            };
        }

        async discover({ signal } = {}) {
            // Fresh registry each run so a prior applyFallbacks cannot poison live/ready.
            this.registry = new Map();
            this.bearer = null;

            const scripts = [...document.querySelectorAll('script')];
            scripts.filter((s) => !s.src).forEach((s) => this.scan(s.textContent || ''));

            const external = scripts
                .map((s) => s.src)
                .filter(Boolean)
                .sort((a, b) => {
                    const rank = (u) => (u.includes('main.') || u.includes('api.') || u.includes('bundle') ? -1 : 0);
                    return rank(a) - rank(b);
                });

            for (const url of external) {
                if (this.ready() || signal?.aborted) break;
                const { signal: fetchSignal, cleanup } = this.bundleFetchSignal(signal);
                try {
                    this.scan(await (await fetch(url, { signal: fetchSignal })).text());
                } catch (_) { /* timeout / network — try remaining URLs */ }
                finally {
                    cleanup?.();
                }
            }

            if (signal?.aborted) {
                return { aborted: true, bearer: null, endpoints: {}, provenance: null };
            }

            const tracked = [...new Set([...REQUIRED_OPS, ...REPLY_OPS, ...Object.keys(FALLBACK_OPS)])];
            const live = tracked.filter((op) => this.isLiveOp(op));
            const missingLive = tracked.filter((op) => !this.isLiveOp(op));
            const fallback = this.applyFallbacks();
            const missing = tracked.filter((op) => !this.registry.has(op));
            return {
                bearer: this.bearer,
                endpoints: Object.fromEntries(this.registry),
                provenance: { live, fallback, missingLive, missing }
            };
        }
    }

    /* ── timeline parsing ──────────────────────────────────────────────── */

    function unwrapTweet(result) {
        if (!result || typeof result !== 'object') return null;
        if (result.tweet) return unwrapTweet(result.tweet);
        if (result.legacy || result.rest_id || result.id_str) return result;
        return null;
    }

    function rawTweetFromNode(node) {
        if (!node || typeof node !== 'object') return null;
        return node.content?.itemContent?.tweet_results?.result
            || node.item?.itemContent?.tweet_results?.result
            || node.itemContent?.tweet_results?.result
            || null;
    }

    function authorHandle(result, legacy) {
        return result?.core?.user_results?.result?.legacy?.screen_name
            || result?.core?.user_results?.result?.core?.screen_name
            || legacy?.user?.screen_name
            || null;
    }

    function normalizeItem(raw, { modeKey, fetchOp, uid, sortIndex = null } = {}) {
        const result = unwrapTweet(raw);
        if (!result) return null;

        const legacy = result.legacy || result;
        const userId = legacy.user_id_str || result.core?.user_results?.result?.rest_id;
        const id = result.rest_id || legacy.id_str;
        const text = decodeEntities(legacy.full_text || legacy.text || '');
        if (!id || !text) return null;

        const isReply = !!(legacy.in_reply_to_status_id_str || legacy.in_reply_to_user_id_str);
        const isSelfReply = isReply && legacy.in_reply_to_user_id_str === uid;
        const isExternalReply = isReply && !isSelfReply;

        const retweetWrapped = legacy.retweeted_status_result?.result || legacy.retweeted_status || null;
        const retweetSource = unwrapTweet(retweetWrapped);
        const isRetweet = !!(retweetSource || legacy.retweeted_status_id_str);
        const sourceTweetId = retweetSource?.rest_id
            || retweetSource?.legacy?.id_str
            || legacy.retweeted_status_id_str
            || null;

        let accept = false;
        let vaultSourceId = null;
        let kind = 'tweet';
        // Non-wrapped UserRepostsTimeline rows are often the original tweet; prefer entry time.
        let preferEntryTime = false;

        if (modeKey === 'tweets') {
            accept = userId === uid && !isExternalReply && !isRetweet;
            kind = 'tweet';
        } else if (modeKey === 'replies') {
            accept = userId === uid && isExternalReply && !isRetweet;
            kind = 'reply';
        } else if (modeKey === 'reposts') {
            if (isRetweet && sourceTweetId && userId === uid) {
                accept = true;
                vaultSourceId = sourceTweetId;
                kind = 'repost';
                preferEntryTime = true;
            } else if (!isRetweet && fetchOp === 'UserRepostsTimeline') {
                accept = true;
                vaultSourceId = id;
                kind = 'repost';
                preferEntryTime = true;
            }
        } else if (modeKey === 'likes') {
            accept = true;
            kind = 'like';
            preferEntryTime = true;
        }

        if (!accept) return null;

        let timestamp = null;
        let date = legacy.created_at || null;
        let timeSource = 'tweet';

        const entryTs = preferEntryTime ? timestampFromSortIndex(sortIndex) : null;
        if (entryTs != null) {
            timestamp = entryTs;
            date = new Date(entryTs).toISOString();
            timeSource = 'entry';
        } else if (legacy.created_at) {
            const t = new Date(legacy.created_at).getTime();
            timestamp = Number.isFinite(t) ? t : null;
            timeSource = 'tweet';
        }

        return {
            id,
            text,
            date,
            timestamp,
            timeSource,
            kind,
            author: authorHandle(result, legacy),
            replyTo: legacy.in_reply_to_screen_name || null,
            sourceTweetId: vaultSourceId
        };
    }

    function parseTimeline(payload, ctx) {
        const items = [];
        let nextCursor = null;
        let rawTweetEntries = 0;

        const walk = (node) => {
            if (!node || typeof node !== 'object') return;

            if (typeof node.entryId === 'string' && node.entryId.startsWith('cursor-bottom') && node.content?.value) {
                nextCursor = node.content.value;
            } else if (node.cursorType === 'Bottom' && typeof node.value === 'string') {
                nextCursor = node.value;
            }

            const raw = rawTweetFromNode(node);
            if (raw) {
                // Count before mode filter so idle/end detection is not fooled by filtering.
                rawTweetEntries += 1;
                const entrySortIndex = node.sortIndex ?? node.content?.sortIndex ?? null;
                const item = normalizeItem(raw, { ...ctx, sortIndex: entrySortIndex });
                if (item) items.push(item);
                return;
            }

            for (const key of Object.keys(node)) walk(node[key]);
        };

        walk(payload);
        return { items, cursor: nextCursor || null, rawTweetEntries };
    }

    /* ── UI template ───────────────────────────────────────────────────── */

    const HTML_TEMPLATE = `
    <style>
        #trt-sidebar { position: fixed; top: 0; right: 0; width: 450px; height: 100vh; background: rgba(0,0,0,0.95); color: #fff; z-index: 999999; font-family: "Segoe UI", "SF Pro Text", "Helvetica Neue", sans-serif; display: flex; flex-direction: column; border-left: 1px solid #333; backdrop-filter: blur(15px); box-shadow: -10px 0 30px rgba(0,0,0,0.8); }
        .trt-header { padding: 24px; border-bottom: 1px solid #2f3336; }
        .trt-title-row { display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px; }
        .trt-title-wrap { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
        .trt-title { font-size: 16px; font-weight: 700; letter-spacing: 0.5px; color: #1d9bf0; text-transform: uppercase; min-width: 0; overflow-wrap: anywhere; }
        .trt-version { font-size: 11px; font-weight: 600; color: #71767b; font-family: ui-monospace, monospace; }
        #trt-status { font-size: 12px; color: #71767b; font-family: ui-monospace, monospace; }
        #trt-status.trt-status-error { color: #f4212e; font-weight: bold; }
        #trt-status.trt-status-ok { color: #00ba7c; }
        #trt-status.trt-status-busy { color: #1d9bf0; }
        #trt-status.trt-status-busy::before { content: '● '; animation: pulse 2s infinite; font-weight: bold; }
        .trt-close { background: #202327; border: none; color: #fff; width: 32px; height: 32px; border-radius: 50%; cursor: pointer; display: flex; align-items: center; justify-content: center; flex-shrink: 0; transition: 0.2s; }
        .trt-close:hover { background: #f4212e; }
        .trt-content { flex: 1; overflow-y: auto; scrollbar-width: thin; scrollbar-color: #333 transparent; }
        .trt-content-inner { padding: 0 16px; }
        .trt-stats-grid { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 8px; margin: 16px 0; }
        .trt-stat-card { background: rgba(22,24,28,0.8); border: 1px solid #2f3336; padding: 12px 4px; border-radius: 12px; text-align: center; }
        .trt-stat-val { display: block; font-size: 18px; font-weight: 700; }
        .trt-stat-lbl { display: block; font-size: 9px; color: #71767b; text-transform: uppercase; margin-top: 2px; }
        .trt-sticky-controls { position: sticky; top: 0; background: rgba(0,0,0,0.9); z-index: 10; padding: 16px 0; backdrop-filter: blur(8px); border-bottom: 1px solid #2f3336; margin-bottom: 16px; }
        .trt-input-group { margin: 16px 0; }
        .trt-label { display: block; font-size: 12px; font-weight: 600; margin-bottom: 8px; color: #71767b; }
        .trt-input { width: 100%; padding: 12px; background: #16181c; border: 1px solid #2f3336; border-radius: 8px; color: #fff; font-size: 14px; box-sizing: border-box; }
        .trt-mode-row { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
        .trt-mode-btn, .trt-retain-btn { border-radius: 8px; border: 1px solid #536471; background: transparent; color: #fff; font-weight: 700; cursor: pointer; transition: 0.2s; }
        .trt-mode-btn { padding: 10px 8px; font-size: 12px; }
        .trt-mode-btn:hover { border-color: #1d9bf0; color: #1d9bf0; }
        .trt-mode-btn.active { background: #1d9bf0; border-color: #1d9bf0; color: #fff; }
        .trt-retain-hint { font-size: 11px; color: #71767b; margin: -4px 0 8px; line-height: 1.4; }
        .trt-retain-row { display: flex; gap: 6px; }
        .trt-retain-btn { flex: 1; padding: 8px 4px; font-size: 11px; }
        .trt-retain-btn:hover { border-color: #f4212e; color: #f4212e; }
        .trt-retain-btn.active { background: #f4212e; border-color: #f4212e; color: #fff; }
        .trt-card.trt-kept { opacity: 0.55; }
        .trt-btn { width: 100%; padding: 12px; border: none; border-radius: 99px; font-weight: 700; font-size: 13px; cursor: pointer; transition: 0.2s; display: flex; align-items: center; justify-content: center; gap: 6px; }
        .trt-btn-blue { background: #1d9bf0; color: #fff; }
        .trt-btn-red { background: #f4212e; color: #fff; }
        .trt-btn-outline { background: transparent; border: 1px solid #536471; color: #fff; font-size: 11px; padding: 8px; }
        .trt-btn:disabled { opacity: 0.5; cursor: not-allowed; }
        #trt-list-items { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; padding-bottom: 20px; }
        .trt-card { background: #16181c; border: 1px solid #2f3336; border-radius: 12px; padding: 12px; display: flex; flex-direction: column; justify-content: space-between; min-height: 160px; transition: 0.2s; }
        .trt-card:hover { border-color: #444; background: #1c1f23; }
        .trt-card-meta { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 8px; gap: 6px; }
        .trt-card-meta-left { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; min-width: 0; flex: 1 1 auto; }
        .trt-id-badge { font-size: 9px; color: #fff; font-family: ui-monospace, monospace; background: #000; padding: 4px 8px; border-radius: 4px; border: 1px solid #333; letter-spacing: 0.5px; }
        .trt-type-badge { font-size: 9px; font-weight: 700; text-transform: uppercase; padding: 3px 6px; border-radius: 4px; }
        .trt-type-reply { background: rgba(29,155,240,0.15); color: #1d9bf0; border: 1px solid rgba(29,155,240,0.35); }
        .trt-type-like { background: rgba(249,24,128,0.15); color: #f91880; border: 1px solid rgba(249,24,128,0.35); }
        .trt-type-repost { background: rgba(0,186,124,0.15); color: #00ba7c; border: 1px solid rgba(0,186,124,0.35); }
        .trt-type-tweet { background: rgba(113,118,123,0.2); color: #cfd9de; border: 1px solid #38444d; }
        .trt-checkbox { width: 18px; height: 18px; margin: 0; cursor: pointer; accent-color: #1d9bf0; flex-shrink: 0; }
        .trt-card-date { font-size: 11px; color: #1d9bf0; font-weight: 700; margin-bottom: 8px; }
        .trt-card-date.trt-date-unknown { color: #f4212e; }
        .trt-card-author { font-size: 11px; color: #71767b; margin-bottom: 6px; }
        .trt-card-body { line-height: 1.4; font-size: 12px; color: #e7e9ea; display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; word-break: break-word; margin-bottom: 10px; }
        .trt-view-btn { font-size: 10px; background: #2f3336; color: #fff; border-radius: 4px; padding: 4px 8px; border: none; cursor: pointer; text-decoration: none; display: inline-block; text-align: center; font-weight: 600; transition: 0.2s; align-self: flex-start; }
        .trt-footer { padding: 20px; border-top: 1px solid #2f3336; background: #000; }
        @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.4; } }
        .trt-row { display: flex; gap: 6px; margin-top: 8px; justify-content: center; }
    </style>
    <div class="trt-header">
        <div class="trt-title-row">
            <div class="trt-title-wrap">
                <div class="trt-title">Advanced Tweet Removal Tool</div>
                <span class="trt-version">v${VERSION}</span>
            </div>
            <button class="trt-close" id="trt-close-btn" type="button" aria-label="Close">&times;</button>
        </div>
        <div id="trt-status">System Standby</div>
    </div>
    <div class="trt-content">
        <div class="trt-content-inner">
            <div id="trt-setup-ui">
                <div class="trt-input-group">
                    <span class="trt-label">Account Handle</span>
                    <input type="text" id="trt-handle" class="trt-input" placeholder="Scanning..." readonly>
                </div>
                <div class="trt-input-group">
                    <span class="trt-label">Account UID</span>
                    <input type="text" id="trt-uid" class="trt-input" placeholder="Scanning..." readonly>
                </div>
                <div class="trt-input-group">
                    <span class="trt-label">Content Type</span>
                    <div class="trt-mode-row" data-mode-group>
                        <button type="button" class="trt-mode-btn active" data-mode="tweets">Tweets</button>
                        <button type="button" class="trt-mode-btn" data-mode="replies">Replies</button>
                        <button type="button" class="trt-mode-btn" data-mode="reposts">Reposts</button>
                        <button type="button" class="trt-mode-btn" data-mode="likes">Likes</button>
                    </div>
                </div>
                <button class="trt-btn trt-btn-blue" id="trt-init-btn" type="button">Initialise Search</button>
            </div>
            <div id="trt-list-ui" style="display:none;">
                <div class="trt-sticky-controls">
                    <div class="trt-input-group" style="margin-top:0;">
                        <span class="trt-label">Content Type</span>
                        <div class="trt-mode-row" data-mode-group>
                            <button type="button" class="trt-mode-btn active" data-mode="tweets">Tweets</button>
                            <button type="button" class="trt-mode-btn" data-mode="replies">Replies</button>
                            <button type="button" class="trt-mode-btn" data-mode="reposts">Reposts</button>
                            <button type="button" class="trt-mode-btn" data-mode="likes">Likes</button>
                        </div>
                    </div>
                    <div class="trt-stats-grid">
                        <div class="trt-stat-card"><span class="trt-stat-val" id="trt-current-count">0</span><span class="trt-stat-lbl">Found</span></div>
                        <div class="trt-stat-card"><span class="trt-stat-val" id="trt-count">0</span><span class="trt-stat-lbl">Selected</span></div>
                        <div class="trt-stat-card"><span class="trt-stat-val" id="trt-deleted-count">0</span><span class="trt-stat-lbl" id="trt-deleted-lbl">Deleted</span></div>
                    </div>
                    <div class="trt-input-group" style="margin:8px 0 12px;">
                        <span class="trt-label">Select older than last</span>
                        <div class="trt-retain-hint" id="trt-retain-hint">${DEFAULT_RETAIN_HINT}</div>
                        <div class="trt-retain-row" id="trt-retain-row">
                            ${RETAIN_DAYS.map((d) => `<button type="button" class="trt-retain-btn" data-days="${d}">${d} days</button>`).join('')}
                        </div>
                    </div>
                    <div class="trt-row">
                        <button class="trt-btn trt-btn-outline" id="trt-select-all-btn" type="button">Select All</button>
                        <button class="trt-btn trt-btn-outline" id="trt-load-more" type="button">Load More</button>
                        <button class="trt-btn trt-btn-outline" id="trt-top-btn" type="button">↑ Top</button>
                    </div>
                </div>
                <div id="trt-list-items"></div>
            </div>
        </div>
    </div>
    <div class="trt-footer" id="trt-actions" style="display:none;">
        <button class="trt-btn trt-btn-blue" id="trt-auto-btn" type="button" style="display:none; margin-bottom:8px;">Auto-clean until period</button>
        <button class="trt-btn trt-btn-red" id="trt-delete-btn" type="button">Delete Selected Items</button>
    </div>
    `;

    /* ── app ───────────────────────────────────────────────────────────── */

    class TweetRemovalTool {
        constructor() {
            this.discovery = new Discovery();
            const identity = this.resolveIdentity();
            this.auth = {
                bearer: null,
                csrf: cookie('ct0'),
                uid: identity.uid,
                handle: identity.handle,
                endpoints: {}
            };
            this.state = {
                mode: 'tweets',
                vault: new Map(),
                queue: new Set(),
                excluded: new Set(),
                included: new Set(),
                deleted: new Set(),
                skipped: new Set(),
                cursor: null,
                seenCursors: new Set(),
                retainDays: null,
                fetchSeq: 0,
                isFetching: false,
                isActing: false,
                isAutoRunning: false,
                isStarting: false,
                activeFetchOp: null
            };
            this.provenance = { live: [], fallback: [], missingLive: [], missing: [] };
            this.runId = 0;
            this.abortController = new AbortController();
            this.discoveryController = new AbortController();
            this.destroyed = false;
            this._listDelegated = false;
        }

        currentToken() {
            return { id: this.runId, signal: this.abortController.signal };
        }

        isRunCurrent(token) {
            return !this.destroyed && !!token && token.id === this.runId && !token.signal.aborted;
        }

        /**
         * Invalidates every in-flight fetch/mutation loop. Busy flags are released here
         * because the aborted loops must not touch shared state once superseded.
         */
        abortRun() {
            this.abortController.abort();
            this.abortController = new AbortController();
            this.runId += 1;
            this.state.fetchSeq += 1;
            this.state.isFetching = false;
            this.state.isActing = false;
            this.state.isAutoRunning = false;
        }

        async abortableSleep(ms, token) {
            const step = 250;
            for (let waited = 0; waited < ms; waited += step) {
                if (!this.isRunCurrent(token)) return false;
                await sleep(Math.min(step, ms - waited));
            }
            return this.isRunCurrent(token);
        }

        destroy() {
            if (this.destroyed) return;
            this.discoveryController.abort();
            this.abortRun();
            this.destroyed = true;
            document.getElementById('trt-sidebar')?.remove();
            if (window.__TRT__ === this) window.__TRT__ = null;
        }

        mode() {
            return MODES[this.state.mode] || MODES.tweets;
        }

        $(id) {
            return document.getElementById(id);
        }

        resolveIdentity() {
            const twid = cookie('twid');
            let uid = null;
            if (twid) {
                const m = String(twid).match(/(?:u%3D|u=)?(\d+)/);
                uid = m?.[1] || null;
            }
            // Prefer the profile DOM link. __INITIAL_STATE__ is usually invisible from the
            // content-script isolated world; keep it only as a best-effort extra.
            let handle = 'Unknown';
            try {
                const link = document.querySelector('a[data-testid="AppTabBar_Profile_Link"]');
                if (link) handle = link.getAttribute('href')?.replace(/^\//, '') || 'Unknown';
                if (handle === 'Unknown' && window.__INITIAL_STATE__?.session?.user_id === uid) {
                    const entities = window.__INITIAL_STATE__.entities?.users?.entities;
                    if (entities?.[uid]?.screen_name) handle = entities[uid].screen_name;
                }
            } catch (e) {
                console.warn('TRT identity error', e);
            }
            return { uid, handle };
        }

        /**
         * Re-read twid and require it to match the session uid captured at start.
         * Mutations must not proceed if the cookie is missing or switched.
         */
        assertIdentity() {
            const { uid } = this.resolveIdentity();
            if (!uid) {
                return { ok: false, reason: 'missing', uid: null };
            }
            if (!this.auth.uid || uid !== this.auth.uid) {
                return { ok: false, reason: 'mismatch', uid };
            }
            return { ok: true, uid };
        }

        abortForIdentityFailure(reason) {
            const detail = reason === 'mismatch'
                ? 'twid does not match the verified session uid'
                : 'twid cookie missing — sign in on x.com';
            this.log(`Identity check failed — ${detail}. Aborting run.`, { level: 'error' });
            const days = this.state.retainDays;
            this.abortRun();
            if (days != null) this.applyRetentionSelection();
            this.syncAllUI();
        }

        refreshCsrf() {
            const next = cookie('ct0');
            if (next) this.auth.csrf = next;
        }

        /** Status line: plain text only (no HTML). Styling via level CSS classes. */
        log(msg, { level } = {}) {
            const el = this.$('trt-status');
            if (!el) return;
            const lvl = level === 'error' || level === 'ok' || level === 'busy' ? level : null;
            el.classList.toggle('trt-status-error', lvl === 'error');
            el.classList.toggle('trt-status-ok', lvl === 'ok');
            el.classList.toggle('trt-status-busy', lvl === 'busy');
            el.textContent = String(msg ?? '');
        }

        /** Registry discovery has its own signal; run aborts (flush/mode/stop) must not cancel it. */
        async start() {
            if (this.state.isStarting || this.destroyed) return;
            if (!this.$('trt-sidebar')) this.buildUI();
            // Always re-resolve identity (uid/handle/csrf) — not only when bearer is missing.
            const identity = this.resolveIdentity();
            this.auth.uid = identity.uid;
            this.auth.handle = identity.handle;
            this.auth.csrf = cookie('ct0') || this.auth.csrf;
            this.state.isStarting = true;
            this.syncAllUI();
            this.log('Analysing Registry...', { level: 'busy' });
            try {
                await this.runDiscovery();
            } finally {
                if (!this.destroyed) {
                    this.state.isStarting = false;
                    this.syncAllUI();
                }
            }
        }

        async runDiscovery() {
            const signal = this.discoveryController.signal;
            let disc;
            try {
                disc = await this.discovery.discover({ signal });
            } catch (err) {
                if (this.destroyed) return;
                this.log(`Registry discovery failed — ${err?.message || 'unknown error'}. Click Initialise Search to retry.`, { level: 'error' });
                return;
            }
            if (this.destroyed) return;
            if (disc.aborted || signal.aborted) {
                this.log('Registry discovery was cancelled — Click Initialise Search to retry.', { level: 'error' });
                return;
            }

            const endpoints = disc.endpoints;
            const missing = REQUIRED_OPS.filter((op) => !endpoints[op]);
            const hasReplies = REPLY_OPS.some((op) => endpoints[op]);
            if (!disc.bearer || missing.length || !hasReplies) {
                const gaps = [...missing];
                if (!disc.bearer) gaps.unshift('Bearer');
                if (!hasReplies) gaps.push('UserRepliesTimeline|UserTweetsAndReplies');
                this.log(`Registry Error: Incomplete Discovery.${gaps.length ? ` Missing: ${gaps.join(', ')}` : ''}`, { level: 'error' });
                return;
            }

            this.auth.bearer = disc.bearer;
            this.auth.endpoints = endpoints;
            this.provenance = disc.provenance;

            this.$('trt-uid').value = this.auth.uid || 'Not Detected';
            this.$('trt-handle').value = this.auth.handle !== 'Unknown' ? `@${this.auth.handle}` : 'Unknown (Using UID)';
            this.syncModeUI();

            // F12: never claim Security Verified without a resolved session uid.
            if (!this.auth.uid) {
                this.log('Login required — Close the sidebar, then click the extension again (reinject) while signed in on x.com. twid/uid not detected.', { level: 'error' });
                console.info('TRT op provenance', this.provenance);
                return;
            }

            const { live, fallback } = this.provenance;
            const fallbackActions = ACTION_OPS.filter((op) => fallback.includes(op));
            if (!fallback.length) {
                this.log(`Security Verified · Live ops: ${live.join(', ')}`, { level: 'ok' });
            } else {
                this.log(
                    `Partially verified · Live ops: ${live.join(', ') || 'none'}; Fallback ops (may be stale): ${fallback.join(', ')}`,
                    { level: fallbackActions.length ? 'error' : 'ok' }
                );
            }
            console.info('TRT op provenance', this.provenance);
        }

        flushState({ keepMode = true, keepRetain = false } = {}) {
            this.abortRun();
            this.state.vault.clear();
            this.state.queue.clear();
            this.state.excluded.clear();
            this.state.included.clear();
            this.state.deleted.clear();
            this.state.skipped.clear();
            this.state.cursor = null;
            this.state.seenCursors.clear();
            this.state.activeFetchOp = null;
            if (!keepRetain) this.state.retainDays = null;
            if (!keepMode) this.state.mode = 'tweets';
            const list = this.$('trt-list-items');
            if (list) list.innerHTML = '';
            this.syncAllUI();
        }

        buildUI() {
            const panel = document.createElement('div');
            panel.id = 'trt-sidebar';
            panel.innerHTML = HTML_TEMPLATE;
            document.body.appendChild(panel);

            this.$('trt-init-btn').onclick = () => this.beginSearch();
            this.$('trt-load-more').onclick = () => {
                if (this.state.isActing || this.state.isAutoRunning) return;
                this.fetchItems({ reset: false });
            };
            this.$('trt-delete-btn').onclick = () => {
                if (this.state.isActing && !this.state.isAutoRunning) this.stopBusy();
                else this.executeAction();
            };
            this.$('trt-auto-btn').onclick = () => this.toggleAutoClean();
            this.$('trt-close-btn').onclick = () => this.destroy();
            this.$('trt-select-all-btn').onclick = () => this.toggleSelectAll();
            this.$('trt-top-btn').onclick = () => {
                document.querySelector('#trt-sidebar .trt-content')?.scrollTo({ top: 0, behavior: 'smooth' });
            };
            panel.querySelectorAll('.trt-mode-btn').forEach((btn) => {
                btn.onclick = () => this.setMode(btn.dataset.mode);
            });
            panel.querySelectorAll('.trt-retain-btn').forEach((btn) => {
                btn.onclick = () => this.selectOlderThan(Number(btn.dataset.days));
            });
        }

        /** Abort the active manual or auto run and refresh sticky retention selection. */
        stopBusy() {
            if (!this.state.isActing && !this.state.isAutoRunning) return;
            const mode = this.mode();
            const days = this.state.retainDays;
            this.abortRun();
            if (days != null) this.applyRetentionSelection();
            this.syncAllUI();
            const skipNote = this.state.skipped.size ? `, ${this.state.skipped.size} skipped/failed` : '';
            this.log(`Stopped · ${this.state.deleted.size} ${mode.actionPast.toLowerCase()}${skipNote}${days != null ? ` · keep-last ${days}d still active` : ''}`);
        }

        beginSearch() {
            if (this.state.isStarting) return;
            if (!this.auth.bearer || !this.auth.uid) {
                this.start();
                return;
            }
            this.flushState({ keepRetain: false });
            this.fetchItems({ reset: true });
        }

        retentionCutoff(days = this.state.retainDays) {
            return days ? Date.now() - days * DAY_MS : null;
        }

        hasValidTimestamp(item) {
            return Number.isFinite(item?.timestamp) && item.timestamp > 0;
        }

        /**
         * Fail-safe: missing/invalid timestamps are NOT older — keep them unselected.
         */
        isOlder(item, cutoff = this.retentionCutoff()) {
            if (cutoff == null) return false;
            if (!this.hasValidTimestamp(item)) return false;
            return item.timestamp < cutoff;
        }

        countOlder() {
            const cutoff = this.retentionCutoff();
            if (cutoff == null) return 0;
            let n = 0;
            for (const item of this.state.vault.values()) {
                if (this.state.skipped.has(item.id) || this.state.excluded.has(item.id)) continue;
                if (this.isOlder(item, cutoff)) n += 1;
            }
            return n;
        }

        applyRetentionSelection() {
            // Never rewrite the live mutation queue while a manual batch is mid-flight.
            // Auto-clean owns selection between its own batches (isActing is false then).
            if (this.state.isActing && !this.state.isAutoRunning) return;
            const cutoff = this.retentionCutoff();
            this.state.queue.clear();
            if (cutoff == null) {
                this.state.included.clear();
                return;
            }
            for (const item of this.state.vault.values()) {
                if (this.state.skipped.has(item.id) || this.state.excluded.has(item.id)) continue;
                // Older items + manually included (kept/newer) items; excluded/skipped stay out.
                if (this.isOlder(item, cutoff) || this.state.included.has(item.id)) {
                    this.state.queue.add(item.id);
                }
            }
            this.applySelectionToUI();
        }

        applySelectionToUI() {
            const cutoff = this.retentionCutoff();
            document.querySelectorAll('.trt-checkbox').forEach((cb) => {
                const id = cb.dataset.tid;
                cb.checked = this.state.queue.has(id);
                const card = document.getElementById(`card-${id}`);
                const item = this.state.vault.get(id);
                if (card) {
                    card.classList.toggle('trt-kept', !!(cutoff != null && item && !this.isOlder(item, cutoff)));
                }
            });
        }

        selectOlderThan(days) {
            if (!Number.isFinite(days) || days <= 0) return;
            if (this.state.isStarting) return;
            if (this.state.isAutoRunning || this.state.isActing) {
                this.log(`Keep-last ${this.state.retainDays}d stays locked until the current run stops`);
                this.syncRetainUI();
                return;
            }
            if (this.state.retainDays === days) {
                // Clear retention and abort any in-flight prefetch (F11).
                this.state.retainDays = null;
                this.abortRun();
                this.state.queue.clear();
                this.state.included.clear();
                this.applySelectionToUI();
                this.syncAllUI();
                this.log('Retention selection cleared');
                return;
            }
            // Switching period cancels a prior prefetch so a fresh run can start.
            if (this.state.retainDays != null || this.state.isFetching) this.abortRun();
            this.state.retainDays = days;
            this.applyRetentionSelection();
            this.syncAllUI();
            this.log(`Selected ${this.state.queue.size} older than ${days}d · keeping ${this.state.vault.size - this.state.queue.size}`);
            this.prefetchUntilOlder();
        }

        async prefetchUntilOlder() {
            if (this.state.retainDays == null || this.state.isAutoRunning || this.state.isFetching) return;
            const token = this.currentToken();
            const days = this.state.retainDays;
            let idle = 0;
            let pages = 0;
            while (pages < MAX_PREFETCH_PAGES && this.state.cursor && this.isRunCurrent(token)) {
                // Abort if user cleared/changed retainDays (do not clear a user abort).
                if (this.state.retainDays !== days) return;
                if (this.countOlder() > 0) break;
                const beforeSize = this.state.vault.size;
                const beforeCursor = this.state.cursor;
                const result = await this.fetchItems({ reset: false });
                pages += 1;
                if (!this.isRunCurrent(token) || result?.abandoned) return;
                if (this.state.retainDays !== days) return;
                if (result?.authFailed) {
                    this.log('Prefetch aborted — auth failure on timeline fetch', { level: 'error' });
                    return;
                }
                if (result?.cursorCycle) break;
                // Abandoned fetches return above — do not treat them as hard failures.
                if (!result?.ok) {
                    idle += 1;
                    if (idle >= MAX_IDLE_PAGES) break;
                    continue;
                }
                const raw = result.rawTweetEntries || 0;
                const vaultProgress = this.state.vault.size > beforeSize;
                const cursorProgress = !!(this.state.cursor && this.state.cursor !== beforeCursor);
                // Idle = no raw tweet entries (cursor change alone does not count as progress).
                if (raw > 0 || vaultProgress) {
                    idle = 0;
                    if (result.cursorMissingWithEntries || (raw > 0 && !this.state.cursor)) {
                        this.log('Prefetch stopped — page had tweets but no bottom cursor', { level: 'error' });
                        break;
                    }
                } else {
                    idle += 1;
                    if (!cursorProgress || idle >= MAX_IDLE_PAGES || !this.state.cursor) break;
                }
                this.applyRetentionSelection();
                this.updateCounters();
            }
            if (!this.isRunCurrent(token) || this.state.retainDays !== days) return;
            this.log(this.state.queue.size > 0
                ? `Ready: ${this.state.queue.size} older than ${days}d selected`
                : `No items older than ${days}d in reachable timeline yet`);
            this.syncAutoUI();
        }

        toggleAutoClean() {
            if (this.state.isAutoRunning) {
                this.stopBusy();
                return;
            }
            this.runAutoClean();
        }

        formatRunSummary(mode, days) {
            const done = this.state.deleted.size;
            const skipped = this.state.skipped.size;
            const keep = days != null ? ` · kept last ${days}d` : '';
            if (skipped > 0) {
                return `${done} ${mode.actionPast.toLowerCase()}, ${skipped} skipped/failed${keep}`;
            }
            return `${done} ${mode.actionPast.toLowerCase()}${keep}`;
        }

        async runAutoClean() {
            if (this.state.isAutoRunning || this.state.isActing) return;
            if (this.state.retainDays == null) {
                return this.log('Pick a keep-last period first (7/14/30/90)', { level: 'error' });
            }

            const mode = this.mode();
            const days = this.state.retainDays;
            const excludedNote = this.state.excluded.size
                ? `\n${this.state.excluded.size} item(s) you unchecked will be kept.`
                : '';
            let timeAxisNote = '';
            if (mode.key === 'likes') {
                const likeItems = [...this.state.vault.values()].filter((i) => i.kind === 'like');
                const withEntry = likeItems.filter((i) => i.timeSource === 'entry').length;
                const withTweetDate = likeItems.length - withEntry;
                if (likeItems.length && withEntry === 0) {
                    timeAxisNote = '\n\nIMPORTANT: Like time is unavailable from the loaded timeline — keep-last uses TWEET DATE (not when you liked). Fresh likes on old tweets may be removed.';
                } else if (withTweetDate > 0) {
                    timeAxisNote = `\n\nNote: ${withTweetDate} like(s) fall back to tweet date (not like time); cards labeled “Tweet date” may be recent likes on older tweets.`;
                }
            }
            const ok = confirm(`Auto-clean ${mode.label}: permanently ${mode.actionVerb.toLowerCase()} EVERY ${mode.confirmNoun.replace(/s$/, '')} older than the last ${days} days.\n\nScope: all pages of your timeline (up to ${MAX_AUTO_PAGES} pages), not just the ${this.state.vault.size} currently loaded.${excludedNote}${timeAxisNote}\n\nYou can stop anytime.`);
            if (!ok) return;

            const token = this.currentToken();
            this.state.isAutoRunning = true;
            this.syncAllUI();

            let idle = 0;
            let pages = 0;

            try {
                while (this.isRunCurrent(token) && pages < MAX_AUTO_PAGES) {
                    this.applyRetentionSelection();
                    this.updateCounters();

                    if (this.state.queue.size > 0) {
                        this.log(`Auto-clean: ${mode.actionVerb.toLowerCase()} ${this.state.queue.size} older than ${days}d...`, { level: 'busy' });
                        const batch = await this.processQueue(token);
                        if (!this.isRunCurrent(token)) return;
                        // F10: zero progress (or failed batch with nothing done/skipped) while queue remains → stop spinning.
                        if (!batch.ok || batch.done + batch.failed === 0) {
                            const stillQueued = this.state.queue.size;
                            this.log(`Auto-clean stopped — no progress on current batch${stillQueued ? ` (${stillQueued} still queued)` : ''}${batch.authFailed ? ' · auth failure' : ''}`, { level: 'error' });
                            break;
                        }
                        idle = 0;
                        continue;
                    }

                    if (!this.state.cursor) {
                        this.log(`Auto-clean complete — timeline end · ${this.formatRunSummary(mode, days)}`, { level: 'ok' });
                        break;
                    }

                    const beforeSize = this.state.vault.size;
                    const beforeCursor = this.state.cursor;
                    this.log(`Auto-clean: loading older page… (${pages + 1})`, { level: 'busy' });
                    const result = await this.fetchItems({ reset: false });
                    pages += 1;
                    if (!this.isRunCurrent(token) || result?.abandoned) return;

                    if (result?.authFailed) {
                        this.log('Auto-clean aborted — auth failure on timeline fetch', { level: 'error' });
                        break;
                    }

                    if (result?.cursorCycle) {
                        this.log(`Auto-clean complete — cursor cycle · ${this.formatRunSummary(mode, days)}`, { level: 'ok' });
                        break;
                    }

                    if (!result?.ok) {
                        idle += 1;
                        if (idle >= MAX_IDLE_PAGES) {
                            this.log(`Auto-clean stopped — repeated fetch failures · ${this.formatRunSummary(mode, days)}`, { level: 'error' });
                            break;
                        }
                        if (!await this.abortableSleep(1500, token)) return;
                        continue;
                    }

                    const raw = result.rawTweetEntries || 0;
                    const vaultProgress = this.state.vault.size > beforeSize;
                    const cursorProgress = !!(this.state.cursor && this.state.cursor !== beforeCursor);

                    if (result.cursorMissingWithEntries || (raw > 0 && !this.state.cursor)) {
                        // Missing cursor with raw entries is an error, not a silent end.
                        this.log(`Auto-clean stopped — page returned ${raw} tweet entries but no bottom cursor · ${this.formatRunSummary(mode, days)}`, { level: 'error' });
                        break;
                    }

                    // Idle = 0 raw tweet entries (or no vault progress AND no raw entries).
                    // Cursor change alone must not reset the idle counter (F7).
                    if (raw > 0 || vaultProgress) {
                        idle = 0;
                    } else if (!cursorProgress || !this.state.cursor) {
                        this.log(`Auto-clean complete — timeline end · ${this.formatRunSummary(mode, days)}`, { level: 'ok' });
                        break;
                    } else {
                        idle += 1;
                        if (idle >= MAX_IDLE_PAGES) {
                            this.log(`Auto-clean complete — repeated idle pages · ${this.formatRunSummary(mode, days)}`, { level: 'ok' });
                            break;
                        }
                    }
                }

                if (this.isRunCurrent(token) && pages >= MAX_AUTO_PAGES) {
                    this.log(`Auto-clean paused at page cap (${MAX_AUTO_PAGES}) · ${this.formatRunSummary(mode, days)} — run again to continue`);
                }
            } finally {
                // A superseded run must not touch flags/selection owned by whoever aborted it.
                if (this.isRunCurrent(token)) {
                    this.state.isAutoRunning = false;
                    if (this.state.retainDays != null) this.applyRetentionSelection();
                    this.syncAllUI();
                }
            }
        }

        setMode(modeKey) {
            if (this.state.isStarting) {
                this.syncModeUI();
                return;
            }
            if (!MODES[modeKey] || modeKey === this.state.mode) {
                this.syncModeUI();
                return;
            }
            // While a run is active, mode switches are locked (Stop first).
            if (this.state.isActing || this.state.isAutoRunning) {
                this.log('Stop the current run before switching content type');
                this.syncModeUI();
                return;
            }
            this.abortRun();
            this.state.mode = modeKey;
            this.syncModeUI();
            if (this.$('trt-list-ui')?.style.display !== 'none') {
                this.flushState({ keepRetain: false });
                this.fetchItems({ reset: true });
            }
        }

        syncModeUI() {
            const mode = this.mode();
            const busy = this.state.isActing || this.state.isAutoRunning || this.state.isStarting;
            document.querySelectorAll('.trt-mode-btn').forEach((btn) => {
                btn.classList.toggle('active', btn.dataset.mode === mode.key);
                btn.disabled = busy;
                btn.style.opacity = busy && btn.dataset.mode !== mode.key ? '0.45' : '1';
                btn.style.cursor = busy ? 'not-allowed' : 'pointer';
            });
            const deletedLbl = this.$('trt-deleted-lbl');
            if (deletedLbl) deletedLbl.textContent = mode.actionPast;
            const hint = this.$('trt-retain-hint');
            if (hint && !this.state.isAutoRunning) {
                if (mode.key === 'likes') {
                    const likeItems = [...this.state.vault.values()].filter((i) => i.kind === 'like');
                    const usingTweetDate = likeItems.some((i) => i.timeSource !== 'entry');
                    const usingLikeTime = likeItems.some((i) => i.timeSource === 'entry');
                    if (likeItems.length && usingTweetDate && !usingLikeTime) {
                        hint.textContent = 'Keep-last uses tweet date for likes (like time unavailable from timeline). Period stays locked until auto-clean finishes.';
                    } else if (likeItems.length && usingTweetDate && usingLikeTime) {
                        hint.textContent = 'Keep-last prefers like time (epoch/Snowflake sortIndex); some items fall back to tweet date (labeled on cards). Period stays locked until auto-clean finishes.';
                    } else if (likeItems.length && usingLikeTime) {
                        hint.textContent = 'Keep-last uses like time from timeline sortIndex (epoch or Snowflake). Period stays locked until auto-clean finishes.';
                    } else {
                        hint.textContent = mode.hint || DEFAULT_RETAIN_HINT;
                    }
                } else {
                    hint.textContent = mode.hint || DEFAULT_RETAIN_HINT;
                }
            }
            this.updateCounters();
        }

        syncRetainUI() {
            const busy = this.state.isActing || this.state.isAutoRunning || this.state.isStarting;
            document.querySelectorAll('.trt-retain-btn').forEach((btn) => {
                const active = Number(btn.dataset.days) === this.state.retainDays;
                btn.classList.toggle('active', active);
                btn.disabled = busy;
                btn.style.opacity = busy && !active ? '0.45' : '1';
                btn.style.cursor = busy ? 'not-allowed' : 'pointer';
            });
            this.syncAutoUI();
        }

        syncAutoUI() {
            const autoBtn = this.$('trt-auto-btn');
            if (!autoBtn) return;
            const show = this.state.retainDays != null || this.state.isAutoRunning;
            autoBtn.style.display = show ? 'flex' : 'none';
            if (this.state.isAutoRunning) {
                autoBtn.className = 'trt-btn trt-btn-red';
                autoBtn.textContent = 'Stop';
                autoBtn.disabled = false;
            } else {
                autoBtn.className = 'trt-btn trt-btn-blue';
                autoBtn.textContent = this.state.retainDays
                    ? `Auto-clean older than ${this.state.retainDays}d`
                    : 'Auto-clean until period';
                autoBtn.disabled = this.state.retainDays == null || this.state.isActing || this.state.isFetching;
            }
        }

        syncInitUI() {
            const btn = this.$('trt-init-btn');
            if (!btn) return;
            btn.disabled = this.state.isStarting;
            btn.style.opacity = this.state.isStarting ? '0.45' : '1';
            btn.style.cursor = this.state.isStarting ? 'not-allowed' : 'pointer';
        }

        syncAllUI() {
            this.syncInitUI();
            this.syncModeUI();
            this.syncRetainUI();
            this.syncAutoUI();
            this.updateCounters();
        }

        buildVariables() {
            const variables = {
                userId: this.auth.uid,
                count: 40,
                includePromotedContent: false,
                withVoice: true
            };
            if (this.state.mode === 'tweets') {
                variables.includePromotedContent = true;
                variables.withQuickPromoteEligibilityTweetFields = true;
                variables.withV2Timeline = true;
            } else if (this.state.mode === 'replies' || this.state.mode === 'reposts') {
                variables.withCommunity = true;
                variables.withV2Timeline = true;
            } else if (this.state.mode === 'likes') {
                variables.withClientEventToken = false;
                variables.withBirdwatchNotes = false;
            }
            if (this.state.cursor) variables.cursor = this.state.cursor;
            return variables;
        }

        buildActionVariables(mode, id, item) {
            if (mode.actionOp === 'DeleteRetweet') {
                // Never send the wrapper/repost card id as source_tweet_id (F18).
                return { source_tweet_id: item.sourceTweetId, dark_request: false };
            }
            if (mode.actionOp === 'UnfavoriteTweet') {
                return { tweet_id: id };
            }
            return { tweet_id: id, dark_request: false };
        }

        /**
         * Success requires a 2xx, no GraphQL errors, and the op's ack key. A 404 is never
         * success: it cannot distinguish "already gone" from a stale queryId.
         */
        isActionSuccess(mode, status, payload) {
            if (status < 200 || status >= 300) return false;
            if (!payload || typeof payload !== 'object') return false;
            if (Array.isArray(payload.errors) && payload.errors.length) return false;
            const data = payload.data;
            if (!data || typeof data !== 'object') return false;
            if (mode.actionOp === 'UnfavoriteTweet') {
                return data.unfavorite_tweet === 'Done' || data.unfavorite_tweet === true;
            }
            if (mode.actionOp === 'DeleteRetweet') return !!data.unretweet;
            if (mode.actionOp === 'DeleteTweet') return !!(data.delete_tweet || data.tweet_delete);
            return false;
        }

        authHeaders({ json = false } = {}) {
            this.refreshCsrf();
            // No Referer header — browsers strip/forbid it on fetch from extension page scripts.
            const headers = {
                authorization: this.auth.bearer,
                'x-csrf-token': this.auth.csrf,
                'x-twitter-active-user': 'yes',
                'x-twitter-auth-type': 'OAuth2Session',
                'x-twitter-client-language': 'en'
            };
            if (json) headers['content-type'] = 'application/json';
            return headers;
        }

        /**
         * Prefer live-discovered ops over fallback when choosing the initial fetch source.
         * Relative order inside each tier follows mode.fetchOps.
         */
        resolveFetchTargets(mode) {
            const names = mode.fetchOps || [];
            return names
                .map((name) => {
                    const ep = this.auth.endpoints[name];
                    return ep ? { name, ...ep } : null;
                })
                .filter(Boolean)
                .sort((a, b) => {
                    const aLive = a.source === 'fallback' ? 1 : 0;
                    const bLive = b.source === 'fallback' ? 1 : 0;
                    if (aLive !== bLive) return aLive - bLive;
                    return names.indexOf(a.name) - names.indexOf(b.name);
                });
        }

        async fetchItems({ reset = false } = {}) {
            const empty = {
                ok: false,
                added: 0,
                abandoned: false,
                rawTweetEntries: 0,
                cursorCycle: false,
                cursorMissingWithEntries: false
            };
            if (this.state.isFetching || !this.auth.bearer || !this.auth.uid) {
                return empty;
            }

            const modeKey = this.state.mode;
            const mode = MODES[modeKey];
            let targets = this.resolveFetchTargets(mode);
            if (!targets.length) {
                this.log(`${(mode.fetchOps || []).join('/')} Endpoint Missing`, { level: 'error' });
                return empty;
            }

            // F6: reset clears the pin; subsequent pages must stay on the pinned op + its cursor.
            if (reset) {
                this.state.cursor = null;
                this.state.activeFetchOp = null;
                this.state.seenCursors.clear();
            } else if (!this.state.cursor) {
                if (!this.state.isAutoRunning) this.log('No more pages available');
                return empty;
            } else if (this.state.seenCursors.has(this.state.cursor)) {
                if (!this.state.isAutoRunning) {
                    this.log('Cursor cycle detected — stopping pagination', { level: 'error' });
                }
                return { ...empty, ok: true, cursorCycle: true };
            }

            if (!reset && this.state.activeFetchOp) {
                targets = targets.filter((t) => t.name === this.state.activeFetchOp);
                if (!targets.length) {
                    this.log(`Pinned fetch op ${this.state.activeFetchOp} missing — reset search`, { level: 'error' });
                    return empty;
                }
            }

            const token = this.currentToken();
            const requestId = ++this.state.fetchSeq;
            const isStale = () => requestId !== this.state.fetchSeq || this.state.mode !== modeKey || !this.isRunCurrent(token);
            this.state.isFetching = true;
            this.syncAutoUI();
            if (!this.state.isAutoRunning) {
                this.log(`Scanning ${mode.label} for @${this.auth.handle}...`, { level: 'busy' });
            }

            const requestCursor = this.state.cursor;
            let lastError = null;
            let succeeded = false;
            let added = 0;
            let rawTweetEntries = 0;
            let cursorMissingWithEntries = false;
            let cursorCycle = false;
            const origin = apiOrigin();

            try {
                for (const target of targets) {
                    if (isStale()) {
                        return { ...empty, abandoned: true };
                    }
                    // Never attach another op's cursor: on reset cursor is null; otherwise only pinned op runs.
                    const variables = this.buildVariables();
                    const url = `${origin}${target.endpoint}?variables=${encodeURIComponent(JSON.stringify(variables))}&features=${encodeURIComponent(JSON.stringify(FEATURES))}&fieldToggles=${encodeURIComponent(JSON.stringify(FIELD_TOGGLES))}`;
                    try {
                        let rateLimitAttempts = 0;
                        let r = null;
                        // 429: wait via rateLimitWaitMs + abortableSleep, then retry same target
                        // instead of burning three quick failures across ops.
                        while (true) {
                            r = await fetch(url, {
                                headers: this.authHeaders({ json: true }),
                                credentials: 'include',
                                signal: requestSignal(token)
                            });
                            if (isStale()) {
                                return { ...empty, abandoned: true };
                            }
                            if (r.status !== 429) break;
                            rateLimitAttempts += 1;
                            if (rateLimitAttempts > MAX_ACTION_ATTEMPTS) {
                                lastError = new Error(`${target.name} HTTP 429 (exhausted retries)`);
                                r = null;
                                break;
                            }
                            const waitMs = rateLimitWaitMs(r);
                            this.log(`Timeline rate limited — waiting ${Math.round(waitMs / 1000)}s, then retrying…`, { level: 'error' });
                            if (!await this.abortableSleep(waitMs, token)) {
                                return { ...empty, abandoned: true };
                            }
                            if (isStale()) return { ...empty, abandoned: true };
                        }
                        if (!r) continue;

                        if (r.status === 401 || r.status === 403) {
                            lastError = new Error(`${target.name} auth HTTP ${r.status}`);
                            this.log(`Auth failure (HTTP ${r.status}) — refresh the page and sign in again`, { level: 'error' });
                            return { ...empty, authFailed: true };
                        }
                        if (!r.ok) {
                            lastError = new Error(`${target.name} HTTP ${r.status}`);
                            continue;
                        }
                        const data = await r.json();
                        if (isStale()) {
                            return { ...empty, abandoned: true };
                        }

                        // F14: if timeline data is present, parse even when GraphQL errors are attached.
                        const gqlErrors = Array.isArray(data?.errors) ? data.errors : [];
                        const hasTimelineData = !!(data && data.data);
                        if (gqlErrors.length && !hasTimelineData) {
                            lastError = new Error(`${target.name}: ${gqlErrors[0].message || 'GraphQL error'}`);
                            continue;
                        }
                        if (gqlErrors.length) {
                            console.warn('TRT GraphQL errors (partial timeline kept)', target.name, gqlErrors);
                        }

                        const before = this.state.vault.size;
                        this.state.activeFetchOp = target.name;
                        const parsed = parseTimeline(data, {
                            modeKey,
                            fetchOp: target.name,
                            uid: this.auth.uid
                        });
                        rawTweetEntries = parsed.rawTweetEntries || 0;
                        // F13: never re-ingest IDs already successfully deleted this session.
                        for (const item of parsed.items) {
                            if (this.state.deleted.has(item.id)) continue;
                            this.state.vault.set(item.id, item);
                        }

                        if (requestCursor) this.state.seenCursors.add(requestCursor);
                        if (parsed.cursor && this.state.seenCursors.has(parsed.cursor)) {
                            cursorCycle = true;
                        }
                        this.state.cursor = parsed.cursor;
                        cursorMissingWithEntries = rawTweetEntries > 0 && !parsed.cursor;
                        if (cursorMissingWithEntries && !this.state.isAutoRunning) {
                            this.log(`Timeline page via ${target.name} had ${rawTweetEntries} tweet entries but no bottom cursor`, { level: 'error' });
                        }

                        this.renderList();
                        added = this.state.vault.size - before;
                        if (!this.state.isAutoRunning) {
                            this.log(added > 0
                                ? `Scan Complete via ${target.name} (+${added})`
                                : `Scan Complete via ${target.name} (no new items)`);
                        }
                        succeeded = true;
                        break;
                    } catch (err) {
                        if (isStale()) return { ...empty, abandoned: true };
                        if (isAbortError(err)) {
                            if (!this.isRunCurrent(token) || token.signal.aborted) {
                                return { ...empty, abandoned: true };
                            }
                            lastError = new Error(`${target.name} timed out`);
                            continue;
                        }
                        lastError = err;
                        console.warn('TRT fetch failed', target.name, err);
                    }
                }

                if (!succeeded) {
                    const detail = lastError?.message ? ` (${lastError.message})` : '';
                    this.log(`Fetch Failed${detail}`, { level: 'error' });
                }
                return {
                    ok: succeeded,
                    added,
                    abandoned: false,
                    rawTweetEntries,
                    cursorCycle,
                    cursorMissingWithEntries
                };
            } finally {
                if (requestId === this.state.fetchSeq) this.state.isFetching = false;
                this.syncAutoUI();
            }
        }

        cardHtml(item) {
            const typeClass = `trt-type-${item.kind === 'like' ? 'like' : item.kind === 'reply' ? 'reply' : item.kind === 'repost' ? 'repost' : 'tweet'}`;
            const typeLabel = item.kind === 'like' ? 'Like' : item.kind === 'reply' ? 'Reply' : item.kind === 'repost' ? 'Repost' : 'Tweet';
            const dateUnknown = !this.hasValidTimestamp(item);
            const authorLine = (item.kind === 'like' || item.kind === 'repost') && item.author
                ? `<div class="trt-card-author">@${escapeHtml(item.author)}</div>`
                : (item.kind === 'reply' && item.replyTo
                    ? `<div class="trt-card-author">Replying to @${escapeHtml(item.replyTo)}</div>`
                    : '');
            const statusOrigin = apiOrigin();
            return `
                <div class="trt-card" id="card-${escapeHtml(item.id)}" data-tid="${escapeHtml(item.id)}">
                    <div>
                        <div class="trt-card-meta">
                            <span class="trt-card-meta-left">
                                <span class="trt-id-badge">${escapeHtml(item.id)}</span>
                                <span class="trt-type-badge ${typeClass}">${typeLabel}</span>
                            </span>
                            <input type="checkbox" class="trt-checkbox" data-tid="${escapeHtml(item.id)}" ${this.state.queue.has(item.id) ? 'checked' : ''}>
                        </div>
                        <div class="trt-card-date${dateUnknown ? ' trt-date-unknown' : ''}">${escapeHtml(formatItemDateLabel(item))}</div>
                        ${authorLine}
                        <div class="trt-card-body">${escapeHtml(item.text)}</div>
                    </div>
                    <a href="${statusOrigin}/i/status/${encodeURIComponent(item.id)}" target="_blank" rel="noopener noreferrer" class="trt-view-btn">View Live</a>
                </div>`;
        }

        bindListDelegation(list) {
            if (this._listDelegated || !list) return;
            this._listDelegated = true;
            list.addEventListener('change', (e) => {
                const cb = e.target?.closest?.('.trt-checkbox');
                if (!cb || !list.contains(cb)) return;
                const id = cb.dataset.tid;
                if (!id) return;
                // Honored by processQueue via queue.has; excluded/included survive retention rebuilds.
                if (cb.checked) {
                    this.state.excluded.delete(id);
                    this.state.queue.add(id);
                    // Manually opting in a kept (not-older) item — sticky across Load More / prefetch.
                    if (this.state.retainDays != null) {
                        const item = this.state.vault.get(id);
                        if (item && !this.isOlder(item)) this.state.included.add(id);
                    }
                } else {
                    this.state.excluded.add(id);
                    this.state.included.delete(id);
                    this.state.queue.delete(id);
                }
                if (this.state.retainDays != null && !(this.state.isActing && !this.state.isAutoRunning)) {
                    this.applySelectionToUI();
                }
                this.updateCounters();
                this.syncRetainUI();
            });
        }

        renderList() {
            this.$('trt-setup-ui').style.display = 'none';
            this.$('trt-list-ui').style.display = 'block';
            this.$('trt-actions').style.display = 'block';

            const list = this.$('trt-list-items');
            if (!list) return;
            this.bindListDelegation(list);

            const sorted = [...this.state.vault.values()].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
            const existing = [...list.querySelectorAll('.trt-card')];
            const existingIds = existing.map((el) => el.dataset.tid || el.id.replace(/^card-/, ''));

            // F22: skip rebuild when the visible set/order is unchanged (checkbox updates only).
            if (existingIds.length === sorted.length && existingIds.every((id, i) => id === sorted[i].id)) {
                // fall through to selection sync
            } else if (
                existingIds.length > 0
                && existingIds.length < sorted.length
                && existingIds.every((id, i) => id === sorted[i].id)
            ) {
                // Load More typically appends older items at the end of newest-first order.
                list.insertAdjacentHTML('beforeend', sorted.slice(existingIds.length).map((item) => this.cardHtml(item)).join(''));
            } else {
                list.innerHTML = sorted.map((item) => this.cardHtml(item)).join('');
            }

            // Avoid rewriting the mutation queue mid-manual-batch (Load More is also gated).
            if (this.state.retainDays != null && !(this.state.isActing && !this.state.isAutoRunning)) {
                this.applyRetentionSelection();
            } else {
                this.applySelectionToUI();
            }
            this.syncAllUI();
        }

        updateCounters() {
            const mode = this.mode();
            const cur = this.$('trt-current-count');
            const sel = this.$('trt-count');
            const del = this.$('trt-deleted-count');
            const btn = this.$('trt-delete-btn');
            const loadMore = this.$('trt-load-more');

            if (cur) cur.textContent = String(this.state.vault.size);
            if (sel) sel.textContent = String(this.state.queue.size);
            if (del) del.textContent = String(this.state.deleted.size);

            if (btn) {
                if (this.state.isActing && !this.state.isAutoRunning) {
                    btn.disabled = false;
                    btn.textContent = 'Stop';
                } else {
                    btn.disabled = this.state.queue.size === 0 || this.state.isActing || this.state.isAutoRunning;
                    btn.textContent = `${mode.actionVerb} ${this.state.queue.size} Selected Items`;
                }
            }
            if (loadMore) {
                loadMore.disabled = !this.state.cursor
                    || this.state.isFetching
                    || this.state.isAutoRunning
                    || this.state.isActing;
                loadMore.textContent = this.state.cursor ? 'Load More' : 'No More';
            }
            const selectAll = this.$('trt-select-all-btn');
            if (selectAll) {
                selectAll.disabled = this.state.isActing || this.state.isAutoRunning;
            }
            this.syncAutoUI();
        }

        toggleSelectAll() {
            if (this.state.isAutoRunning || this.state.isActing) return;
            if (this.state.retainDays != null) {
                const cutoff = this.retentionCutoff();
                const olderIds = [...this.state.vault.values()]
                    .filter((item) => !this.state.skipped.has(item.id) && this.isOlder(item, cutoff))
                    .map((item) => item.id);
                const allSelected = olderIds.length > 0 && olderIds.every((id) => this.state.queue.has(id));
                // Explicit select/deselect-all is a user choice, so it updates the exclusion set.
                olderIds.forEach((id) => {
                    if (allSelected) this.state.excluded.add(id);
                    else this.state.excluded.delete(id);
                });
                this.applyRetentionSelection();
                this.applySelectionToUI();
                this.syncAllUI();
                return;
            }
            const boxes = [...document.querySelectorAll('.trt-checkbox')];
            const allChecked = boxes.every((c) => c.checked);
            boxes.forEach((c) => {
                c.checked = !allChecked;
                const id = c.dataset.tid;
                if (!allChecked) {
                    this.state.excluded.delete(id);
                    this.state.queue.add(id);
                } else {
                    this.state.excluded.add(id);
                    this.state.included.delete(id);
                    this.state.queue.delete(id);
                }
            });
            if (allChecked) this.state.included.clear();
            document.querySelectorAll('.trt-card').forEach((card) => card.classList.remove('trt-kept'));
            this.updateCounters();
        }

        async executeAction() {
            if (this.state.isActing || this.state.isAutoRunning || !this.state.queue.size) return;
            const mode = this.mode();
            const count = this.state.queue.size;
            if (!confirm(`Confirm: ${mode.actionVerb} ${count} ${mode.confirmNoun} permanently?\n\nOnly the ${count} currently selected item(s) will be processed. Auto-clean is not started.`)) return;

            // N3: abandon in-flight prefetch/GET before mutations (no parallel GET+POST).
            if (this.state.isFetching) {
                this.abortRun();
                const deadline = Date.now() + 3000;
                while (this.state.isFetching && Date.now() < deadline) {
                    await sleep(50);
                }
                this.state.isFetching = false;
                this.syncAutoUI();
            }

            const token = this.currentToken();
            const result = await this.processQueue(token);
            // Auth/identity failures already logged + abortRun inside processQueue (token stale).
            if (!this.isRunCurrent(token)) return;
            this.log(result.ok
                ? `Batch Complete · ${result.done} ${mode.actionPast.toLowerCase()}, ${result.failed} skipped/failed`
                : `Batch stopped · ${result.done} ${mode.actionPast.toLowerCase()}, ${result.failed} skipped/failed`,
            { level: result.ok ? 'ok' : 'error' });
        }

        skipQueueItem(id) {
            this.state.skipped.add(id);
            this.state.queue.delete(id);
        }

        /**
         * Mutates only IDs still in queue. Honors run abort between awaits and on fetch.
         * Classifies auth / rate-limit / transient / hard failures (F8).
         * Returns { ok, done, failed, authFailed } for auto-clean progress checks.
         */
        async processQueue(token = this.currentToken()) {
            if (this.state.isActing || !this.state.queue.size) {
                return { ok: false, done: 0, failed: 0, authFailed: false, identityFailed: false };
            }
            const mode = this.mode();
            const target = this.auth.endpoints[mode.actionOp];
            if (!target) {
                this.log(`${mode.actionOp} Endpoint Missing`, { level: 'error' });
                return { ok: false, done: 0, failed: 0, authFailed: false, identityFailed: false };
            }

            // F12: gate the whole batch on twid ↔ auth.uid before any mutation.
            const batchIdentity = this.assertIdentity();
            if (!batchIdentity.ok) {
                this.abortForIdentityFailure(batchIdentity.reason);
                return { ok: false, done: 0, failed: 0, authFailed: true, identityFailed: true };
            }

            this.state.isActing = true;
            this.syncAllUI();

            let done = 0;
            let failed = 0;
            let authFailed = false;
            const origin = apiOrigin();

            try {
                for (const id of [...this.state.queue]) {
                    if (!this.isRunCurrent(token)) break;
                    if (!this.state.queue.has(id)) continue;

                    const itemIdentity = this.assertIdentity();
                    if (!itemIdentity.ok) {
                        this.abortForIdentityFailure(itemIdentity.reason);
                        return { ok: false, done, failed, authFailed: true, identityFailed: true };
                    }

                    const item = this.state.vault.get(id);
                    // F18: DeleteRetweet requires sourceTweetId — never send the wrapper id.
                    if (mode.actionOp === 'DeleteRetweet' && !item?.sourceTweetId) {
                        console.warn('TRT skip DeleteRetweet — missing sourceTweetId', id);
                        this.log(`Unrepost skipped — missing source tweet id for ${id}`, { level: 'error' });
                        this.skipQueueItem(id);
                        failed += 1;
                        continue;
                    }

                    const variables = this.buildActionVariables(mode, id, item);
                    let completed = false;
                    let attempts = 0;

                    while (!completed && this.isRunCurrent(token) && this.state.queue.has(id)) {
                        attempts += 1;
                        this.log(`Executing ${mode.actionVerb.toLowerCase()}: ${id}...`, { level: 'busy' });
                        try {
                            const r = await fetch(`${origin}${target.endpoint}`, {
                                method: 'POST',
                                headers: this.authHeaders({ json: true }),
                                credentials: 'include',
                                body: JSON.stringify({ variables, queryId: target.queryId }),
                                signal: requestSignal(token)
                            });
                            if (!this.isRunCurrent(token) || !this.state.queue.has(id)) break;

                            // Auth circuit breaker: abort the whole run; do not silently skip remaining IDs.
                            if (r.status === 401 || r.status === 403) {
                                console.error('TRT auth failure', r.status, id);
                                this.log(`Auth failure (HTTP ${r.status}) — aborting run. Refresh and sign in again.`, { level: 'error' });
                                authFailed = true;
                                const days = this.state.retainDays;
                                this.abortRun();
                                if (days != null) this.applyRetentionSelection();
                                this.syncAllUI();
                                return { ok: false, done, failed, authFailed: true, identityFailed: false };
                            }

                            let payload = null;
                            try { payload = await r.json(); } catch (_) { payload = null; }
                            if (!this.isRunCurrent(token) || !this.state.queue.has(id)) break;

                            if (this.isActionSuccess(mode, r.status, payload)) {
                                this.state.deleted.add(id);
                                this.state.vault.delete(id);
                                this.state.queue.delete(id);
                                this.state.skipped.delete(id);
                                document.getElementById(`card-${id}`)?.remove();
                                this.updateCounters();
                                done += 1;
                                completed = true;
                            } else if (r.status === 429) {
                                const waitMs = rateLimitWaitMs(r);
                                const waitSec = Math.round(waitMs / 1000);
                                this.log(`Rate limited — waiting ${waitSec}s, then retrying...`, { level: 'error' });
                                if (!await this.abortableSleep(waitMs, token)) break;
                                if (attempts >= MAX_ACTION_ATTEMPTS) {
                                    this.skipQueueItem(id);
                                    failed += 1;
                                    completed = true;
                                }
                            } else if (r.status >= 500 || r.status === 0) {
                                // Transient server / gateway errors: limited retries then skip.
                                console.warn('TRT transient action failure', id, r.status);
                                if (attempts >= MAX_ACTION_ATTEMPTS) {
                                    this.log(`${mode.actionVerb} skipped after retries: HTTP ${r.status}`, { level: 'error' });
                                    this.skipQueueItem(id);
                                    failed += 1;
                                    completed = true;
                                } else if (!await this.abortableSleep(ACTION_DELAY_MS * attempts, token)) {
                                    break;
                                }
                            } else {
                                // Hard / content failure: skip this id only.
                                const detail = payload?.errors?.[0]?.message
                                    || (payload?.data ? JSON.stringify(payload.data) : `HTTP ${r.status}`);
                                console.error('TRT action failed', id, detail, payload);
                                this.log(`${mode.actionVerb} failed: ${detail}`, { level: 'error' });
                                this.skipQueueItem(id);
                                failed += 1;
                                completed = true;
                            }
                        } catch (err) {
                            if (!this.isRunCurrent(token)) break;
                            // Run abort vs per-request timeout: timeout keeps token current.
                            if (isAbortError(err) && token.signal.aborted) break;

                            console.error('TRT action network/timeout error', err);
                            if (attempts >= MAX_ACTION_ATTEMPTS) {
                                this.log(`${mode.actionVerb} skipped after network retries: ${id}`, { level: 'error' });
                                this.skipQueueItem(id);
                                failed += 1;
                                completed = true;
                            } else if (!await this.abortableSleep(ACTION_DELAY_MS * attempts, token)) {
                                break;
                            }
                        }
                    }
                    if (!this.isRunCurrent(token)) break;
                    if (!await this.abortableSleep(ACTION_DELAY_MS, token)) break;
                }

                return { ok: this.isRunCurrent(token), done, failed, authFailed, identityFailed: false };
            } finally {
                if (this.isRunCurrent(token)) {
                    this.state.isActing = false;
                    this.syncAllUI();
                }
            }
        }
    }

    const app = new TweetRemovalTool();
    window.__TRT__ = app;
    app.start();
})();
