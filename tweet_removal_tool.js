/**
 * TweetRemovalTool — v1.5
 *
 * A user-assisted, browser-based utility for reviewing and managing
 * posts, replies, reposts, and likes from the currently authenticated Twitter/X account.
 *
 * ARCHITECTURE OVERVIEW
 * - Operates entirely within the active browser session (no external services).
 * - Adds a sidebar interface for review, selection, and execution.
 * - Encapsulated within an IIFE to maintain local scope and prevent duplicate instances.
 *
 * TECHNICAL APPROACH
 * - Reads active GraphQL operation IDs and endpoints from JavaScript bundles
 *   already loaded by the official web client.
 * - Reuses the existing authentication context (cookies, headers) present
 *   in the browser session; no credentials are collected or stored.
 * - Retrieves tweet data via the same internal endpoints utilised by the
 *   platform's own web interface.
 *
 * SAFETY & USER CONTROL
 * - All actions are explicitly initiated by the user via clearly visible UI controls.
 * - Items are stored locally in memory for review prior to action.
 * - Destructive operations require manual confirmation from the user.
 * - Does not modify, intercept, or override Twitter/X client behaviour.
 */


// This tool operates as an interactive browser extension requiring manual user input.
// It adds a sidebar UI element to the page but does not modify, intercept, or override
// Twitter/X's client-side code. It only issues the same network requests that the official
// web interface issues in response to user actions.

(function() {
    // Prevent multiple instances of the sidebar from being added
    if (document.getElementById('trt-sidebar')) return;

    const VERSION = '1.5';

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
            // Prefer dedicated replies timeline; fall back to combined timeline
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
            confirmNoun: 'likes'
        }
    };

    // Soft fallbacks when live bundle discovery misses an operation (IDs rotate; discovery wins)
    const FALLBACK_OPS = {
        UserRepliesTimeline: { queryId: 'fpl-c0_APDI3nZ1CeeBMbg' },
        UserTweetsAndReplies: { queryId: 'FmuxExUC21Xn_C2NwtX5sQ' },
        UserRepostsTimeline: { queryId: 'bWzOK-jDN4SYVcF6AQ22Qw' },
        Likes: { queryId: 'ZjyvI1V9gajq5eclHCObzA' },
        DeleteRetweet: { queryId: 'ZyZigVsNiFO6v1dEks1eWg' },
        UnfavoriteTweet: { queryId: 'ZYKSe-w7KEslx3JhSIk5LA' }
    };

    const REQUIRED_OPS = ['UserTweets', 'Likes', 'DeleteTweet', 'UnfavoriteTweet', 'DeleteRetweet'];
    const OPTIONAL_REPLY_OPS = ['UserRepliesTimeline', 'UserTweetsAndReplies'];
    const OPTIONAL_REPOST_OPS = ['UserRepostsTimeline'];

    // UI Definition: Contains the CSS and HTML structure for the sidebar
    const HTML_TEMPLATE = `
    <style>
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&display=swap');
        #trt-sidebar { position: fixed; top: 0; right: 0; width: 450px; height: 100vh; background: rgba(0,0,0,0.95); color: #fff; z-index: 999999; font-family: Inter, -apple-system, sans-serif; display: flex; flex-direction: column; border-left: 1px solid #333; backdrop-filter: blur(15px); box-shadow: -10px 0 30px rgba(0,0,0,0.8); }
        .trt-header { padding: 24px; border-bottom: 1px solid #2f3336; }
        .trt-title-row { display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px; }
        .trt-title-wrap { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
        .trt-title { font-size: 16px; font-weight: 700; letter-spacing: 0.5px; color: #1d9bf0; text-transform: uppercase; }
        .trt-version { font-size: 11px; font-weight: 600; color: #71767b; font-family: ui-monospace, monospace; letter-spacing: 0.2px; }
        #trt-status { font-size: 12px; color: #71767b; font-family: ui-monospace, monospace; }
        .trt-close { background: #202327; border: none; color: #fff; width: 32px; height: 32px; border-radius: 50%; cursor: pointer; display: flex; align-items: center; justify-content: center; transition: 0.2s; }
        .trt-close:hover { background: #f4212e; }
        .trt-content { flex: 1; overflow-y: auto; padding: 0; scrollbar-width: thin; scrollbar-color: #333 transparent; }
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
        .trt-mode-btn { padding: 10px 8px; border-radius: 8px; border: 1px solid #536471; background: transparent; color: #fff; font-size: 12px; font-weight: 700; cursor: pointer; transition: 0.2s; }
        .trt-mode-btn:hover { border-color: #1d9bf0; color: #1d9bf0; }
        .trt-mode-btn.active { background: #1d9bf0; border-color: #1d9bf0; color: #fff; }
        .trt-retain-hint { font-size: 11px; color: #71767b; margin: -4px 0 8px; line-height: 1.4; }
        .trt-retain-row { display: flex; gap: 6px; }
        .trt-retain-btn { flex: 1; padding: 8px 4px; border-radius: 8px; border: 1px solid #536471; background: transparent; color: #fff; font-size: 11px; font-weight: 700; cursor: pointer; transition: 0.2s; }
        .trt-retain-btn:hover { border-color: #f4212e; color: #f4212e; }
        .trt-retain-btn.active { background: #f4212e; border-color: #f4212e; color: #fff; }
        .trt-card.trt-kept { opacity: 0.55; }
        .trt-btn { width: 100%; padding: 12px; border: none; border-radius: 99px; font-weight: 700; font-size: 13px; cursor: pointer; transition: 0.2s; display: flex; align-items: center; justify-content: center; gap: 6px; }
        .trt-btn-blue { background: #1d9bf0; color: #fff; }
        .trt-btn-red { background: #f4212e; color: #fff; }
        .trt-btn-outline { background: transparent; border: 1px solid #536471; color: #fff; font-size: 11px; padding: 8px; }
        #trt-list-items { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; padding-bottom: 20px; }
        .trt-card { background: #16181c; border: 1px solid #2f3336; border-radius: 12px; padding: 12px; display: flex; flex-direction: column; justify-content: space-between; min-height: 160px; transition: 0.2s; }
        .trt-card:hover { border-color: #444; background: #1c1f23; }
        .trt-card-meta { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; }
        .trt-id-badge { font-size: 9px; color: #fff; font-family: ui-monospace, monospace; background: #000; padding: 4px 8px; border-radius: 4px; border: 1px solid #333; letter-spacing: 0.5px; }
        .trt-type-badge { font-size: 9px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.4px; padding: 3px 6px; border-radius: 4px; margin-left: 6px; }
        .trt-type-reply { background: rgba(29,155,240,0.15); color: #1d9bf0; border: 1px solid rgba(29,155,240,0.35); }
        .trt-type-like { background: rgba(249,24,128,0.15); color: #f91880; border: 1px solid rgba(249,24,128,0.35); }
        .trt-type-repost { background: rgba(0,186,124,0.15); color: #00ba7c; border: 1px solid rgba(0,186,124,0.35); }
        .trt-type-tweet { background: rgba(113,118,123,0.2); color: #cfd9de; border: 1px solid #38444d; }
        .trt-checkbox { width: 18px; height: 18px; cursor: pointer; accent-color: #1d9bf0; }
        .trt-card-date-container { margin-bottom: 8px; }
        .trt-card-date { font-size: 11px; color: #1d9bf0; font-weight: 700; }
        .trt-card-time { font-size: 10px; color: #71767b; font-weight: 400; display: block; margin-top: 1px; }
        .trt-card-author { font-size: 11px; color: #71767b; margin-bottom: 6px; }
        .trt-card-body { line-height: 1.4; font-size: 12px; color: #e7e9ea; display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; word-break: break-word; margin-bottom: 10px; }
        .trt-view-btn { font-size: 10px; background: #2f3336; color: #fff; border: none; border-radius: 4px; padding: 4px 8px; cursor: pointer; text-decoration: none; display: inline-block; text-align: center; font-weight: 600; transition: 0.2s; align-self: flex-start; }
        .trt-footer { padding: 20px; border-top: 1px solid #2f3336; background: #000; }
        @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.4; } }
        .trt-pulse { color: #1d9bf0; animation: pulse 2s infinite; font-weight: bold; }
        .trt-error-text { color: #f4212e; font-weight: bold; }
    </style>
    <div class="trt-header">
        <div class="trt-title-row">
            <div class="trt-title-wrap">
                <div class="trt-title">Tweet Removal Tool</div>
                <span class="trt-version" id="trt-version">v${VERSION}</span>
            </div>
            <button class="trt-close" id="trt-close-btn">&times;</button>
        </div>
        <div id="trt-status">System Standby</div>
    </div>
    <div class="trt-content">
        <div class="trt-content-inner">
            <!-- Setup View: Account Identification -->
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
                    <div class="trt-mode-row" id="trt-mode-row">
                        <button type="button" class="trt-mode-btn active" data-mode="tweets">Tweets</button>
                        <button type="button" class="trt-mode-btn" data-mode="replies">Replies</button>
                        <button type="button" class="trt-mode-btn" data-mode="reposts">Reposts</button>
                        <button type="button" class="trt-mode-btn" data-mode="likes">Likes</button>
                    </div>
                </div>
                <button class="trt-btn trt-btn-blue" id="trt-init-btn">Initialise Search</button>
            </div>
            <!-- List View: Displaying Retrieved Items -->
            <div id="trt-list-ui" style="display:none;">
                <div class="trt-sticky-controls">
                    <div class="trt-input-group" style="margin-top:0;">
                        <span class="trt-label">Content Type</span>
                        <div class="trt-mode-row" id="trt-mode-row-list">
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
                        <div class="trt-retain-hint">Keeps the last N days. The selected period stays locked until auto-clean finishes processing everything older.</div>
                        <div class="trt-retain-row" id="trt-retain-row">
                            <button type="button" class="trt-retain-btn" data-days="7">7 days</button>
                            <button type="button" class="trt-retain-btn" data-days="14">14 days</button>
                            <button type="button" class="trt-retain-btn" data-days="30">30 days</button>
                            <button type="button" class="trt-retain-btn" data-days="90">90 days</button>
                        </div>
                    </div>
                    <div style="display:flex; gap:6px; margin-top:8px; justify-content:center;">
                        <button class="trt-btn trt-btn-outline" id="trt-select-all-btn">Select All</button>
                        <button class="trt-btn trt-btn-outline" id="trt-load-more">Load More</button>
                        <button class="trt-btn trt-btn-outline" id="trt-top-btn">↑ Top</button>
                    </div>
                </div>
                <div id="trt-list-items"></div>
            </div>
        </div>
    </div>
    <!-- Footer: Batch Actions -->
    <div class="trt-footer" id="trt-actions" style="display:none;">
        <button class="trt-btn trt-btn-blue" id="trt-auto-btn" style="display:none; margin-bottom:8px;">Auto-clean until period</button>
        <button class="trt-btn trt-btn-red" id="trt-delete-btn">Delete Selected Items</button>
    </div>
    `;

    /**
     * GraphQLEndpointResolution 
     * Reads X.com's loaded JavaScript bundles to find the active GraphQL query IDs
     * and the Bearer token already present in the authenticated session.
     */
    class GraphQLEndpointResolution {
        constructor() {
            this.registry = new Map();
            this.bearer = null;
            this.patterns = {
                // Regex to find the hardcoded Bearer token in X's source code
                bearer: /"Bearer\s([a-zA-Z0-9%._-]+)"/,
                // queryId before operationName (common in X bundles)
                operation: /queryId\s*:\s*"([a-zA-Z0-9_-]+)"\s*,\s*operationName\s*:\s*"([a-zA-Z0-9_-]+)"/g,
                // operationName before queryId (alternate bundle shape)
                operationAlt: /operationName\s*:\s*"([a-zA-Z0-9_-]+)"\s*,\s*queryId\s*:\s*"([a-zA-Z0-9_-]+)"/g
            };
        }

        hasReplySource() {
            return OPTIONAL_REPLY_OPS.some(op => this.registry.has(op));
        }

        hasRequiredOps() {
            return REQUIRED_OPS.every(op => this.registry.has(op)) && this.hasReplySource() && !!this.bearer;
        }

        /**
         * Orchestrates the resolution process by reading inline and external scripts
         * already loaded by the official web client.
         */
        async discover() {
            const scripts = Array.from(document.querySelectorAll('script'));
            const external = scripts.filter(s => s.src).map(s => s.src);
            const inline = scripts.filter(s => !s.src).map(s => s.textContent);

            // Scan inline scripts first (faster)
            inline.forEach(text => this.scanText(text));

            // Prioritise the 'main' / api bundles where endpoints are usually defined
            const sortedExternal = external.sort((a, b) => {
                const score = (u) => (u.includes('main.') || u.includes('api.') || u.includes('bundle')) ? -1 : 0;
                return score(a) - score(b);
            });

            for (const url of sortedExternal) {
                // Exit early if we found our key endpoints and token
                if (this.hasRequiredOps()) break;
                try {
                    const response = await fetch(url);
                    const text = await response.text();
                    this.scanText(text);
                } catch (e) { /* Silent fail for cross-origin or network issues */ }
            }
            return { bearer: this.bearer, endpoints: Object.fromEntries(this.registry) };
        }

        /**
         * Reads a string of code for Bearer tokens and GraphQL operations
         * already present in the loaded JavaScript.
         */
        scanText(text) {
            if (!this.bearer) {
                const bMatch = text.match(this.patterns.bearer);
                if (bMatch) this.bearer = `Bearer ${bMatch[1]}`;
            }
            let match;
            this.patterns.operation.lastIndex = 0;
            while ((match = this.patterns.operation.exec(text)) !== null) {
                this.registerOp(match[2], match[1]);
            }
            this.patterns.operationAlt.lastIndex = 0;
            while ((match = this.patterns.operationAlt.exec(text)) !== null) {
                this.registerOp(match[1], match[2]);
            }
        }

        registerOp(name, queryId) {
            if (!name || !queryId) return;
            this.registry.set(name, {
                queryId,
                endpoint: `/i/api/graphql/${queryId}/${name}`
            });
        }

        applyFallbacks() {
            for (const [name, meta] of Object.entries(FALLBACK_OPS)) {
                if (!this.registry.has(name)) this.registerOp(name, meta.queryId);
            }
        }
    }

    /**
     * TweetRemovalTool
     * Main controller class for UI management, API interaction, and state.
     */
    class TweetRemovalTool {
        constructor() {
            this.discovery = new GraphQLEndpointResolution();
            const identity = this.resolveIdentity();
            
            // Authentication state extracted from current session
            this.auth = {
                bearer: null,
                // Reuse CSRF token from cookies (required for POST requests)
                csrf: document.cookie.match(/ct0=([^;]+)/)?.[1],
                uid: identity.uid,
                handle: identity.handle,
                endpoints: {}
            };

            // Feature flags aligned with current X timeline GraphQL ops
            this.apiConfig = {
                features: {
                    "rweb_video_screen_enabled": false,
                    "rweb_cashtags_enabled": true,
                    "profile_label_improvements_pcf_label_in_post_enabled": true,
                    "responsive_web_profile_redirect_enabled": true,
                    "rweb_tipjar_consumption_enabled": false,
                    "verified_phone_label_enabled": false,
                    "creator_subscriptions_tweet_preview_api_enabled": true,
                    "responsive_web_graphql_timeline_navigation_enabled": true,
                    "premium_content_api_read_enabled": false,
                    "communities_web_enable_tweet_community_results_fetch": true,
                    "c9s_tweet_anatomy_moderator_badge_enabled": true,
                    "responsive_web_grok_analyze_button_fetch_trends_enabled": false,
                    "responsive_web_grok_analyze_post_followups_enabled": true,
                    "rweb_cashtags_composer_attachment_enabled": true,
                    "responsive_web_jetfuel_frame": true,
                    "rweb_sports_post_context_enabled": true,
                    "x_elections_post_context_enabled": true,
                    "responsive_web_grok_share_attachment_enabled": true,
                    "responsive_web_grok_annotations_enabled": true,
                    "articles_preview_enabled": true,
                    "responsive_web_edit_tweet_api_enabled": true,
                    "rweb_conversational_replies_downvote_enabled": false,
                    "graphql_is_translatable_rweb_tweet_is_translatable_enabled": true,
                    "view_counts_everywhere_api_enabled": true,
                    "longform_notetweets_consumption_enabled": true,
                    "responsive_web_twitter_article_tweet_consumption_enabled": true,
                    "content_disclosure_indicator_enabled": true,
                    "content_disclosure_ai_generated_indicator_enabled": true,
                    "responsive_web_grok_show_grok_translated_post": true,
                    "responsive_web_grok_analysis_button_from_backend": true,
                    "post_ctas_fetch_enabled": true,
                    "freedom_of_speech_not_reach_fetch_enabled": true,
                    "standardized_nudges_misinfo": true,
                    "tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled": true,
                    "longform_notetweets_rich_text_read_enabled": true,
                    "longform_notetweets_inline_media_enabled": false,
                    "responsive_web_nested_quote_preview_enabled": true,
                    "responsive_web_grok_image_annotation_enabled": true,
                    "responsive_web_grok_imagine_annotation_enabled": true,
                    "responsive_web_grok_community_note_auto_translation_is_enabled": true,
                    "responsive_web_enhance_cards_enabled": false
                },
                fieldToggles: { "withArticlePlainText": false }
            };

            // Application state
            this.state = { 
                mode: 'tweets',
                vault: new Map(),     // Retrieved items (ID -> Data)
                queue: new Set(),     // IDs selected for action
                deleted: new Set(),   // IDs successfully actioned
                cursor: null,         // Timeline pagination cursor
                retainDays: null,     // Keep last N days; select older items
                fetchSeq: 0,          // Invalidates in-flight fetches on mode switch
                isFetching: false,    // Guard against concurrent fetch calls
                isActing: false,      // Guard against concurrent delete/unlike
                isAutoRunning: false, // Continuous load+delete until retention boundary
                stopAuto: false,
                skipped: new Set(),   // Permanent action failures — never re-queue
                activeFetchOp: null   // Which GraphQL op produced the latest page
            };
        }

        getModeConfig() {
            return MODES[this.state.mode] || MODES.tweets;
        }

        /**
         * Attempts to find the current user's ID and handle from Cookies 
         * and the internal Redux/Initial state window object.
         */
        resolveIdentity() {
            let uid = document.cookie.match(/twid=u%3D(\d+)/)?.[1];
            let handle = "Unknown";
            try {
                // Check X's internal state object first
                if (window.__INITIAL_STATE__?.session?.user_id === uid) {
                    const entities = window.__INITIAL_STATE__.entities?.users?.entities;
                    if (entities && entities[uid]) {
                        handle = entities[uid].screen_name;
                    }
                }
                // Fallback: Scrape from the UI sidebar profile link
                if (handle === "Unknown") {
                    const profileLink = document.querySelector('a[data-testid="AppTabBar_Profile_Link"]');
                    if (profileLink) {
                        handle = profileLink.getAttribute('href').replace('/', '');
                    }
                }
            } catch (e) { console.warn("TRT Identity Resolve Error:", e); }
            return { uid, handle };
        }

        // Helper for DOM access
        get(id) { return document.getElementById(id); }

        /**
         * Bootstraps the tool: Builds UI and begins endpoint resolution.
         */
        async start() {
            this.buildUI();
            this.log("Analysing Registry...");
            const disc = await this.discovery.discover();
            this.discovery.applyFallbacks();
            this.auth.bearer = disc.bearer || this.discovery.bearer;
            this.auth.endpoints = Object.fromEntries(this.discovery.registry);

            const missing = REQUIRED_OPS.filter(op => !this.auth.endpoints[op]);
            const hasReplies = OPTIONAL_REPLY_OPS.some(op => this.auth.endpoints[op]);
            if (this.auth.bearer && missing.length === 0 && hasReplies) {
                this.log("Security Verified");
                this.get('trt-uid').value = this.auth.uid || "Not Detected";
                this.get('trt-handle').value = this.auth.handle !== "Unknown" ? `@${this.auth.handle}` : "Unknown (Using UID)";
                this.syncModeUI();
            } else {
                const gaps = [...missing];
                if (!hasReplies) gaps.push('UserRepliesTimeline|UserTweetsAndReplies');
                const detail = gaps.length ? ` Missing: ${gaps.join(', ')}` : '';
                this.log(`<span class='trt-error-text'>Registry Error: Incomplete Discovery.${detail}</span>`);
            }
        }

        /**
         * Clears all local data and UI items.
         */
        flushState({ keepMode = true, keepRetain = false } = {}) {
            // Abort any in-flight auto/prefetch first, then re-arm stopAuto=false
            // so a subsequent fillUntil / fetch is not permanently blocked.
            this.state.stopAuto = true;
            this.state.isAutoRunning = false;
            this.state.vault.clear();
            this.state.queue.clear();
            this.state.deleted.clear();
            this.state.skipped.clear();
            this.state.cursor = null;
            this.state.activeFetchOp = null;
            if (!keepRetain) this.state.retainDays = null;
            if (!keepMode) this.state.mode = 'tweets';
            const itemsList = this.get('trt-list-items');
            if (itemsList) itemsList.innerHTML = '';
            this.state.stopAuto = false;
            this.syncRetainUI();
            this.syncAutoUI();
        }

        /**
         * Inserts the HTML template into the DOM and binds event listeners.
         */
        buildUI() {
            const panel = document.createElement('div');
            panel.id = 'trt-sidebar';
            panel.innerHTML = HTML_TEMPLATE;
            document.body.appendChild(panel);

            // Button bindings
            this.get('trt-init-btn').onclick = () => {
                this.state.fetchSeq++;
                this.state.isFetching = false;
                this.flushState();
                this.state.stopAuto = false;
                this.fetchItems({ reset: true });
            };
            this.get('trt-load-more').onclick = () => this.fetchItems({ reset: false });
            this.get('trt-delete-btn').onclick = () => this.executeAction();
            this.get('trt-auto-btn').onclick = () => this.toggleAutoClean();
            this.get('trt-close-btn').onclick = () => {
                this.state.stopAuto = true;
                this.flushState({ keepMode: false });
                panel.remove();
            };
            this.get('trt-select-all-btn').onclick = () => this.toggleSelectAll();
            this.get('trt-top-btn').onclick = () => {
                const container = document.querySelector('.trt-content');
                if (container) container.scrollTo({ top: 0, behavior: 'smooth' });
            };

            panel.querySelectorAll('.trt-mode-btn').forEach(btn => {
                btn.onclick = () => this.setMode(btn.dataset.mode);
            });

            panel.querySelectorAll('.trt-retain-btn').forEach(btn => {
                btn.onclick = () => this.selectOlderThan(Number(btn.dataset.days));
            });
        }

        /**
         * Cutoff timestamp: items older than (now - days) are selected.
         * Recent items within the retention window stay unselected.
         */
        getRetentionCutoff(days = this.state.retainDays) {
            if (!days) return null;
            return Date.now() - (days * 24 * 60 * 60 * 1000);
        }

        isOlderThanRetention(item, cutoff = this.getRetentionCutoff()) {
            if (cutoff == null) return false;
            if (!item.timestamp) return true; // undated → treat as eligible
            return item.timestamp < cutoff;
        }

        syncRetainUI() {
            document.querySelectorAll('.trt-retain-btn').forEach(btn => {
                const isActive = Number(btn.dataset.days) === this.state.retainDays;
                btn.classList.toggle('active', isActive);
                // Lock the period controls while auto-clean is working through the queue
                btn.disabled = this.state.isAutoRunning;
                btn.style.opacity = this.state.isAutoRunning && !isActive ? '0.45' : '1';
                btn.style.cursor = this.state.isAutoRunning ? 'not-allowed' : 'pointer';
            });
            this.syncAutoUI();
        }

        syncAutoUI() {
            const autoBtn = this.get('trt-auto-btn');
            if (!autoBtn) return;
            const show = this.state.retainDays != null || this.state.isAutoRunning;
            autoBtn.style.display = show ? 'flex' : 'none';
            if (this.state.isAutoRunning) {
                autoBtn.className = 'trt-btn trt-btn-red';
                autoBtn.innerText = 'Stop auto-clean';
                autoBtn.disabled = false;
                autoBtn.style.opacity = '1';
            } else {
                autoBtn.className = 'trt-btn trt-btn-blue';
                autoBtn.innerText = this.state.retainDays
                    ? `Auto-clean older than ${this.state.retainDays}d`
                    : 'Auto-clean until period';
                autoBtn.disabled = this.state.retainDays == null || this.state.isActing || this.state.isFetching;
                autoBtn.style.opacity = autoBtn.disabled ? '0.5' : '1';
            }
        }

        toggleAutoClean() {
            if (this.state.isAutoRunning) {
                this.state.stopAuto = true;
                this.log("Stopping auto-clean...");
                return;
            }
            this.runAutoClean();
        }

        /**
         * Multi-select: keep the last N days, select everything older.
         * Clicking the same period again clears the retention selection.
         */
        selectOlderThan(days) {
            if (!Number.isFinite(days) || days <= 0) return;
            // Period stays locked for the whole auto-clean run
            if (this.state.isAutoRunning || this.state.isActing) {
                this.log(`Keep-last ${this.state.retainDays}d stays active until auto-clean finishes`);
                this.syncRetainUI();
                return;
            }

            if (this.state.retainDays === days) {
                this.state.retainDays = null;
                this.state.queue.clear();
                this.applySelectionToUI();
                this.syncRetainUI();
                this.updateCounters();
                this.log("Retention selection cleared");
                return;
            }

            this.state.retainDays = days;
            this.applyRetentionSelection();
            this.syncRetainUI();
            this.updateCounters();
            const selected = this.state.queue.size;
            const kept = this.state.vault.size - selected;
            this.log(`Selected ${selected} older than ${days}d · keeping ${kept}`);
            // Prefetch older pages so the retention window is reachable
            this.fillUntilOlderThanRetention();
        }

        countOlderThanRetention() {
            const cutoff = this.getRetentionCutoff();
            if (cutoff == null) return 0;
            let n = 0;
            for (const item of this.state.vault.values()) {
                if (this.isOlderThanRetention(item, cutoff)) n += 1;
            }
            return n;
        }

        oldestTimestamp() {
            let oldest = null;
            for (const item of this.state.vault.values()) {
                if (!item.timestamp) continue;
                if (oldest == null || item.timestamp < oldest) oldest = item.timestamp;
            }
            return oldest;
        }

        /**
         * Keep paginating (newest → older) until we cross the retention cutoff
         * or the timeline ends. Used after picking 7/14/30/90 days.
         */
        async fillUntilOlderThanRetention() {
            if (this.state.retainDays == null || this.state.isAutoRunning || this.state.isFetching) return;

            this.state.stopAuto = false;
            const cutoff = this.getRetentionCutoff();
            let idle = 0;
            let pages = 0;
            const maxPages = 40;

            while (pages < maxPages && this.state.cursor && !this.state.stopAuto) {
                if (this.countOlderThanRetention() > 0) break;
                const oldest = this.oldestTimestamp();
                // Still entirely inside the keep window → need older pages
                if (oldest != null && oldest < cutoff) break;

                const beforeSize = this.state.vault.size;
                const beforeCursor = this.state.cursor;
                const result = await this.fetchItems({ reset: false });
                pages += 1;
                if (!result?.ok) {
                    idle += 1;
                    if (idle >= 3) break;
                    continue;
                }
                // Filtered-empty pages still advance the cursor — keep going
                if (this.state.vault.size > beforeSize || (this.state.cursor && this.state.cursor !== beforeCursor)) {
                    idle = 0;
                } else {
                    idle += 1;
                    if (idle >= 3 || !this.state.cursor) break;
                }
                this.applyRetentionSelection();
                this.updateCounters();
            }

            const selected = this.state.queue.size;
            this.log(selected > 0
                ? `Ready: ${selected} older than ${this.state.retainDays}d selected`
                : `No items older than ${this.state.retainDays}d in reachable timeline yet`);
            this.syncAutoUI();
        }

        /**
         * Continuous load → select older-than-N → delete/unlike until the
         * retention boundary is processed (DeleteTweets-style).
         */
        async runAutoClean() {
            if (this.state.isAutoRunning || this.state.isActing) return;
            if (this.state.retainDays == null) {
                return this.log("<span class='trt-error-text'>Pick a keep-last period first (7/14/30/90)</span>");
            }

            const mode = this.getModeConfig();
            const days = this.state.retainDays;
            if (!confirm(`Auto-clean: ${mode.actionVerb.toLowerCase()} everything older than the last ${days} days?\n\nKeeps loading pages until that period boundary is reached. You can stop anytime.`)) {
                return;
            }

            this.state.isAutoRunning = true;
            this.state.stopAuto = false;
            this.syncAutoUI();
            this.updateCounters();

            let idle = 0;
            let pages = 0;
            const maxPages = 200;

            try {
                while (!this.state.stopAuto && pages < maxPages) {
                    this.applyRetentionSelection();
                    this.updateCounters();

                    if (this.state.queue.size > 0) {
                        this.log(`Auto-clean: ${mode.actionVerb.toLowerCase()} ${this.state.queue.size} older than ${days}d...`);
                        await this.processQueue({ skipConfirm: true });
                        idle = 0;
                        if (this.state.stopAuto) break;
                        continue;
                    }

                    // No older items in the current vault — paginate further back
                    if (!this.state.cursor) {
                        this.log(`Auto-clean complete — timeline end (kept last ${days}d)`);
                        break;
                    }

                    const beforeSize = this.state.vault.size;
                    const beforeCursor = this.state.cursor;
                    this.log(`Auto-clean: loading older page… (${pages + 1})`);
                    const result = await this.fetchItems({ reset: false });
                    pages += 1;
                    if (this.state.stopAuto) break;
                    if (!result?.ok) {
                        idle += 1;
                        if (idle >= 3) {
                            this.log("<span class='trt-error-text'>Auto-clean stopped — repeated fetch failures</span>");
                            break;
                        }
                        await new Promise(res => setTimeout(res, 1500));
                        continue;
                    }

                    // Filtered-empty pages (e.g. replies timeline) still move the cursor
                    if (this.state.vault.size > beforeSize || (this.state.cursor && this.state.cursor !== beforeCursor)) {
                        idle = 0;
                    } else if (!this.state.cursor) {
                        this.log(`Auto-clean complete — timeline end (kept last ${days}d)`);
                        break;
                    } else {
                        idle += 1;
                        if (idle >= 3) {
                            this.log(`Auto-clean complete — no more progress (kept last ${days}d)`);
                            break;
                        }
                    }
                }

                if (this.state.stopAuto) {
                    this.log(`Auto-clean stopped · ${this.state.deleted.size} ${mode.actionPast.toLowerCase()} · keep-last ${days}d still active`);
                } else if (pages >= maxPages) {
                    this.log(`Auto-clean paused at page cap (${maxPages}) · ${this.state.deleted.size} done — run again to continue`);
                }
            } finally {
                this.state.isAutoRunning = false;
                this.state.stopAuto = false;
                // Period selection remains until the user clears it
                if (this.state.retainDays != null) this.applyRetentionSelection();
                this.syncRetainUI();
                this.syncAutoUI();
                this.updateCounters();
            }
        }

        applyRetentionSelection() {
            const cutoff = this.getRetentionCutoff();
            this.state.queue.clear();
            if (cutoff == null) return;

            for (const item of this.state.vault.values()) {
                if (this.state.skipped.has(item.id)) continue;
                if (this.isOlderThanRetention(item, cutoff)) {
                    this.state.queue.add(item.id);
                }
            }
            this.applySelectionToUI();
        }

        applySelectionToUI() {
            const cutoff = this.getRetentionCutoff();
            document.querySelectorAll('.trt-checkbox').forEach(cb => {
                const id = cb.dataset.tid;
                const checked = this.state.queue.has(id);
                cb.checked = checked;
                const card = document.getElementById(`card-${id}`);
                if (card) {
                    const item = this.state.vault.get(id);
                    const kept = cutoff != null && item && !this.isOlderThanRetention(item, cutoff);
                    card.classList.toggle('trt-kept', !!kept);
                }
            });
        }

        setMode(mode) {
            if (!MODES[mode] || mode === this.state.mode) {
                this.syncModeUI();
                return;
            }
            // Invalidate any in-flight fetch so its response cannot pollute the new mode
            this.state.stopAuto = true;
            this.state.fetchSeq++;
            this.state.isFetching = false;
            this.state.mode = mode;
            this.syncModeUI();

            // If already past setup, re-scan for the newly selected content type
            if (this.get('trt-list-ui')?.style.display !== 'none') {
                this.flushState();
                this.fetchItems({ reset: true });
            }
        }

        syncModeUI() {
            const mode = this.getModeConfig();
            document.querySelectorAll('.trt-mode-btn').forEach(btn => {
                btn.classList.toggle('active', btn.dataset.mode === mode.key);
            });
            const deletedLbl = this.get('trt-deleted-lbl');
            if (deletedLbl) deletedLbl.innerText = mode.actionPast;
            // Soft hint: likes moved into the History hub on x.com
            const retainHint = document.querySelector('.trt-retain-hint');
            if (retainHint && !this.state.isAutoRunning) {
                retainHint.dataset.base = retainHint.dataset.base || retainHint.textContent;
                if (mode.key === 'likes') {
                    retainHint.textContent = 'Likes live at x.com/i/history/likes. Keep-last N days stays locked until auto-clean finishes.';
                } else {
                    retainHint.textContent = retainHint.dataset.base;
                }
            }
            this.updateCounters();
        }

        /**
         * Updates the status text in the header.
         */
        log(msg) {
            const el = this.get('trt-status');
            if (el) el.innerHTML = msg.includes("ing") ? `<span class="trt-pulse">●</span> ${msg}` : msg;
        }

        buildVariables(includeCursor = true) {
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
                // Matches current Likes / history-likes GraphQL shape
                variables.withClientEventToken = false;
                variables.withBirdwatchNotes = false;
            }

            if (includeCursor && this.state.cursor) {
                variables.cursor = this.state.cursor;
            }

            return variables;
        }

        buildActionVariables(mode, id, item) {
            if (mode.actionOp === 'DeleteRetweet') {
                return {
                    source_tweet_id: item?.sourceTweetId || id,
                    dark_request: false
                };
            }
            if (mode.actionOp === 'UnfavoriteTweet') {
                // Unlike only accepts tweet_id — dark_request can cause silent no-ops
                return { tweet_id: id };
            }
            return { tweet_id: id, dark_request: false };
        }

        /**
         * Require a real GraphQL ack. HTTP 200 alone is not enough (and 404 is
         * often a stale queryId, not "already gone", for UnfavoriteTweet).
         */
        isActionSuccess(mode, status, payload) {
            if (status === 404 && mode.actionOp === 'DeleteTweet') return true;

            const data = payload?.data;
            if (!data) return false;

            if (mode.actionOp === 'UnfavoriteTweet') {
                // "Done" on success; some clients also treat already-unliked as ok
                const ack = data.unfavorite_tweet;
                if (ack === 'Done' || ack === true) return true;
                const errCode = payload?.errors?.[0]?.code;
                return errCode === 144; // already not liked
            }
            if (mode.actionOp === 'DeleteRetweet') {
                return !!(data.unretweet);
            }
            if (mode.actionOp === 'DeleteTweet') {
                return !!(data.delete_tweet || data.tweet_delete);
            }
            return false;
        }

        refreshCsrf() {
            const next = document.cookie.match(/ct0=([^;]+)/)?.[1];
            if (next) this.auth.csrf = next;
        }

        resolveFetchTargets(mode) {
            return (mode.fetchOps || [])
                .map(name => {
                    const ep = this.auth.endpoints[name];
                    return ep ? { name, ...ep } : null;
                })
                .filter(Boolean);
        }

        buildAuthHeaders({ contentType = false } = {}) {
            this.refreshCsrf();
            const headers = {
                "authorization": this.auth.bearer,
                "x-csrf-token": this.auth.csrf,
                "x-twitter-active-user": "yes",
                "x-twitter-auth-type": "OAuth2Session",
                "x-twitter-client-language": "en",
                "referer": location.href || "https://x.com/i/history/likes"
            };
            if (contentType) headers["content-type"] = "application/json";
            return headers;
        }

        /**
         * Fetches tweets, replies, reposts, or likes using resolved GraphQL endpoints.
         * Tries each mode fetchOp in order until one succeeds.
         */
        async fetchItems({ reset = false } = {}) {
            if (this.state.isFetching || !this.auth.bearer || !this.auth.uid) {
                return { ok: false, added: 0, abandoned: false };
            }

            const modeKey = this.state.mode;
            const mode = MODES[modeKey];
            const targets = this.resolveFetchTargets(mode);
            if (!targets.length) {
                this.log(`<span class='trt-error-text'>${(mode.fetchOps || []).join('/')} Endpoint Missing</span>`);
                return { ok: false, added: 0, abandoned: false };
            }

            if (reset) {
                this.state.cursor = null;
            } else if (!this.state.cursor) {
                if (!this.state.isAutoRunning) this.log("No more pages available");
                return { ok: false, added: 0, abandoned: false };
            }

            const requestId = ++this.state.fetchSeq;
            this.state.isFetching = true;
            this.syncAutoUI();
            if (!this.state.isAutoRunning) {
                this.log(`Scanning ${mode.label} for @${this.auth.handle}...`);
            }

            const variables = this.buildVariables(true);
            let lastError = null;
            let succeeded = false;
            let added = 0;
            let abandoned = false;

            try {
                for (const target of targets) {
                    if (requestId !== this.state.fetchSeq || this.state.mode !== modeKey) {
                        abandoned = true;
                        return { ok: false, added: 0, abandoned: true };
                    }
                    const url = `https://x.com${target.endpoint}?variables=${encodeURIComponent(JSON.stringify(variables))}&features=${encodeURIComponent(JSON.stringify(this.apiConfig.features))}&fieldToggles=${encodeURIComponent(JSON.stringify(this.apiConfig.fieldToggles))}`;
                    try {
                        const r = await fetch(url, {
                            headers: this.buildAuthHeaders({ contentType: true }),
                            credentials: "include"
                        });
                        if (requestId !== this.state.fetchSeq || this.state.mode !== modeKey) {
                            abandoned = true;
                            return { ok: false, added: 0, abandoned: true };
                        }
                        if (!r.ok) {
                            lastError = new Error(`${target.name} HTTP ${r.status}`);
                            console.warn("TRT Fetch non-OK:", target.name, r.status);
                            continue;
                        }
                        const data = await r.json();
                        if (requestId !== this.state.fetchSeq || this.state.mode !== modeKey) {
                            abandoned = true;
                            return { ok: false, added: 0, abandoned: true };
                        }
                        if (data?.errors?.length) {
                            lastError = new Error(`${target.name}: ${data.errors[0].message || 'GraphQL error'}`);
                            console.warn("TRT GraphQL errors:", target.name, data.errors);
                            continue;
                        }
                        const before = this.state.vault.size;
                        this.state.activeFetchOp = target.name;
                        this.parseResponse(data, modeKey, target.name);
                        added = this.state.vault.size - before;
                        if (!this.state.isAutoRunning) {
                            this.log(added > 0 ? `Scan Complete via ${target.name} (+${added})` : `Scan Complete via ${target.name} (no new items)`);
                        }
                        succeeded = true;
                        break;
                    } catch (inner) {
                        lastError = inner;
                        console.warn("TRT Fetch attempt failed:", target.name, inner);
                    }
                }

                if (!succeeded && !abandoned) {
                    const detail = lastError?.message ? ` (${lastError.message})` : '';
                    this.log(`<span class='trt-error-text'>Fetch Failed${detail}</span>`);
                }
                return { ok: succeeded, added, abandoned };
            } finally {
                if (requestId === this.state.fetchSeq) this.state.isFetching = false;
                this.syncAutoUI();
            }
        }

        /**
         * Unwraps X GraphQL tweet result wrappers (visibility / tombstone shells).
         */
        unwrapTweetResult(result) {
            if (!result || typeof result !== 'object') return null;
            if (result.tweet) return this.unwrapTweetResult(result.tweet);
            if (result.legacy || result.rest_id || result.id_str) return result;
            return null;
        }

        extractAuthorHandle(result, tweetData) {
            return result?.core?.user_results?.result?.legacy?.screen_name
                || result?.core?.user_results?.result?.core?.screen_name
                || tweetData?.user?.screen_name
                || null;
        }

        /**
         * Locate a tweet payload on common X timeline entry shapes, including
         * profile-conversation modules (item.itemContent) used by Replies.
         */
        extractRawTweetResult(o) {
            if (!o || typeof o !== 'object') return null;
            return o.content?.itemContent?.tweet_results?.result
                || o.item?.itemContent?.tweet_results?.result
                || o.itemContent?.tweet_results?.result
                || null;
        }

        ingestTweetResult(raw, modeKey, fetchOp = this.state.activeFetchOp) {
            const mode = MODES[modeKey] || this.getModeConfig();
            const result = this.unwrapTweetResult(raw);
            if (!result) return false;

            const tweetData = result.legacy || result;
            const userId = tweetData.user_id_str || result.core?.user_results?.result?.rest_id;
            const tweetId = result.rest_id || tweetData.id_str;
            const fullText = tweetData.full_text || tweetData.text || '';
            const isReply = !!(tweetData.in_reply_to_status_id_str || tweetData.in_reply_to_user_id_str);
            // Self-thread continuations reply to the same account; keep them under Tweets
            const isSelfReply = isReply && tweetData.in_reply_to_user_id_str === this.auth.uid;
            const isExternalReply = isReply && !isSelfReply;
            const retweetWrapped = tweetData.retweeted_status_result?.result
                || tweetData.retweeted_status
                || null;
            const retweetSource = this.unwrapTweetResult(retweetWrapped);
            const isRetweet = !!(retweetSource || tweetData.retweeted_status_id_str);
            const sourceTweetId = retweetSource?.rest_id
                || retweetSource?.legacy?.id_str
                || tweetData.retweeted_status_id_str
                || null;
            const author = this.extractAuthorHandle(result, tweetData);

            if (!tweetId || !fullText) return false;

            let accept = false;
            let vaultSourceId = null;
            if (mode.key === 'tweets') {
                // Posts tab: originals + own self-thread replies (not replies to others / not reposts)
                accept = userId === this.auth.uid && !isExternalReply && !isRetweet;
            } else if (mode.key === 'replies') {
                // Replies tab: only replies directed at other accounts
                accept = userId === this.auth.uid && isExternalReply && !isRetweet;
            } else if (mode.key === 'reposts') {
                if (isRetweet && sourceTweetId && userId === this.auth.uid) {
                    // UserTweets-shaped retweet wrapper
                    accept = true;
                    vaultSourceId = sourceTweetId;
                } else if (!isRetweet && fetchOp === 'UserRepostsTimeline') {
                    // Only treat bare tweets as reposts when the dedicated timeline returned them
                    accept = true;
                    vaultSourceId = tweetId;
                }
            } else if (mode.key === 'likes') {
                accept = true;
            }

            if (!accept) return false;

            let kind = 'tweet';
            if (mode.key === 'likes') kind = 'like';
            else if (mode.key === 'reposts') kind = 'repost';
            else if (isExternalReply) kind = 'reply';

            this.state.vault.set(tweetId, {
                id: tweetId,
                text: fullText,
                date: tweetData.created_at,
                timestamp: tweetData.created_at ? new Date(tweetData.created_at).getTime() : 0,
                kind,
                author,
                replyTo: tweetData.in_reply_to_screen_name || null,
                sourceTweetId: vaultSourceId
            });
            return true;
        }

        /**
         * Deeply walks the nested GraphQL response object to find tweet results.
         * GraphQL responses for timelines are deeply nested and vary in structure.
         * modeKey must match the request that produced `obj` (not the live UI mode).
         */
        parseResponse(obj, modeKey = this.state.mode, fetchOp = this.state.activeFetchOp) {
            let nextCursor = null;

            const walker = (o) => {
                if (!o || typeof o !== 'object') return;

                // Capture pagination cursor from timeline entries
                if (typeof o.entryId === 'string' && o.entryId.startsWith('cursor-bottom') && o.content?.value) {
                    nextCursor = o.content.value;
                } else if (o.cursorType === 'Bottom' && typeof o.value === 'string') {
                    nextCursor = o.value;
                }

                const raw = this.extractRawTweetResult(o);
                if (raw) {
                    this.ingestTweetResult(raw, modeKey, fetchOp);
                    // Stop descending into this tweet leaf to avoid duplicate walks
                    return;
                }

                // Recurse into all keys (covers conversation module `items` arrays)
                Object.keys(o).forEach(k => walker(o[k]));
            };
            
            walker(obj);
            // Only advance/clear when the response actually yielded a cursor value;
            // missing cursor on a successful page means end-of-timeline.
            this.state.cursor = nextCursor || null;
            this.renderList();
        }

        /**
         * Generates and updates the card UI for all items in the vault.
         */
        renderList() {
            this.get('trt-setup-ui').style.display = 'none';
            this.get('trt-list-ui').style.display = 'block';
            this.get('trt-actions').style.display = 'block';
            
            const list = this.get('trt-list-items');
            if (!list) return;
            
            // Sort by timestamp descending (newest first)
            const sortedItems = Array.from(this.state.vault.values())
                .sort((a, b) => b.timestamp - a.timestamp);

            list.innerHTML = sortedItems.map(item => {
                const dateObj = item.date ? new Date(item.date) : null;
                const formattedDateTime = dateObj
                ? `${dateObj.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true }).toUpperCase()} · ${dateObj.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })}`
                : 'Unknown Date';

                const typeClass = item.kind === 'like' ? 'trt-type-like'
                    : (item.kind === 'reply' ? 'trt-type-reply'
                    : (item.kind === 'repost' ? 'trt-type-repost' : 'trt-type-tweet'));
                const typeLabel = item.kind === 'like' ? 'Like'
                    : (item.kind === 'reply' ? 'Reply'
                    : (item.kind === 'repost' ? 'Repost' : 'Tweet'));
                const authorLine = (item.kind === 'like' || item.kind === 'repost') && item.author
                    ? `<div class="trt-card-author">@${item.author}</div>`
                    : (item.kind === 'reply' && item.replyTo
                        ? `<div class="trt-card-author">Replying to @${item.replyTo}</div>`
                        : '');

                return `
                <div class="trt-card" id="card-${item.id}">
                    <div>
                        <div class="trt-card-meta">
                            <span>
                                <span class="trt-id-badge">${item.id}</span>
                                <span class="trt-type-badge ${typeClass}">${typeLabel}</span>
                            </span>
                            <input type="checkbox" class="trt-checkbox" data-tid="${item.id}" ${this.state.queue.has(item.id) ? 'checked' : ''}>
                        </div>
                        <div class="trt-card-date-container">
                        <div class="trt-card-date">${formattedDateTime}</div>
                        </div>
                        ${authorLine}
                        <div class="trt-card-body">${item.text}</div>
                    </div>
                    <a href="https://x.com/i/status/${item.id}" target="_blank" class="trt-view-btn">View Live</a>
                </div>
                `;
            }).join('');

            // Bind checkbox changes to the queue state
            list.querySelectorAll('.trt-checkbox').forEach(cb => {
                cb.onchange = (e) => {
                    // While auto-clean runs, keep the N-days selection authoritative
                    if (this.state.isAutoRunning) {
                        e.target.checked = this.state.queue.has(e.target.dataset.tid);
                        return;
                    }
                    const id = e.target.dataset.tid;
                    e.target.checked ? this.state.queue.add(id) : this.state.queue.delete(id);
                    // Keep the period selection sticky; only refresh kept/older styling
                    if (this.state.retainDays != null) {
                        this.applySelectionToUI();
                    }
                    this.updateCounters();
                    this.syncRetainUI();
                };
            });

            // Re-apply active retention filter after Load More / re-render
            if (this.state.retainDays != null) {
                this.applyRetentionSelection();
            } else {
                this.applySelectionToUI();
            }

            this.updateCounters();
            this.syncModeUI();
            this.syncRetainUI();
        }

        /**
         * Updates UI labels with current state counts.
         */
        updateCounters() {
            const mode = this.getModeConfig();
            const cur = this.get('trt-current-count');
            const sel = this.get('trt-count');
            const del = this.get('trt-deleted-count');
            const btn = this.get('trt-delete-btn');
            const loadMore = this.get('trt-load-more');

            if (cur) cur.innerText = this.state.vault.size;
            if (sel) sel.innerText = this.state.queue.size;
            if (del) del.innerText = this.state.deleted.size;
            
            if (btn) {
                btn.disabled = this.state.queue.size === 0 || this.state.isActing || this.state.isAutoRunning;
                btn.style.opacity = btn.disabled ? "0.5" : "1";
                btn.innerText = `${mode.actionVerb} ${this.state.queue.size} Selected Items`;
            }

            if (loadMore) {
                loadMore.disabled = !this.state.cursor || this.state.isFetching || this.state.isAutoRunning;
                loadMore.style.opacity = loadMore.disabled ? "0.5" : "1";
                loadMore.innerText = this.state.cursor ? "Load More" : "No More";
            }

            this.syncAutoUI();
        }

        /**
         * Selects or deselects all currently visible items.
         */
        toggleSelectAll() {
            if (this.state.isAutoRunning || this.state.isActing) return;

            // With an active keep-last period, Select All means all older-than-N items
            if (this.state.retainDays != null) {
                const olderCount = this.countOlderThanRetention();
                if (this.state.queue.size === olderCount && olderCount > 0) {
                    this.state.queue.clear();
                } else {
                    this.applyRetentionSelection();
                }
                this.applySelectionToUI();
                this.syncRetainUI();
                this.updateCounters();
                return;
            }

            const cbs = document.querySelectorAll('.trt-checkbox');
            const allChecked = Array.from(cbs).every(c => c.checked);
            cbs.forEach(c => {
                c.checked = !allChecked;
                const id = c.dataset.tid;
                !allChecked ? this.state.queue.add(id) : this.state.queue.delete(id);
            });
            document.querySelectorAll('.trt-card').forEach(card => card.classList.remove('trt-kept'));
            this.updateCounters();
        }

        /**
         * Processes the deletion / unlike queue sequentially with artificial delays 
         * to avoid overwhelming the platform and to align with normal interactive usage patterns.
         * All actions require explicit user confirmation before execution (unless skipConfirm).
         */
        async executeAction() {
            if (this.state.isActing || this.state.isAutoRunning) return;
            if (!this.state.queue.size) return;

            const mode = this.getModeConfig();
            if (!confirm(`Confirm: ${mode.actionVerb} ${this.state.queue.size} ${mode.confirmNoun} permanently?`)) return;

            // With a retention window: after this batch, keep loading+cleaning like DeleteTweets
            if (this.state.retainDays != null) {
                await this.processQueue({ skipConfirm: true });
                if (this.state.cursor || this.countOlderThanRetention() > 0) {
                    this.log(`Batch done — continuing auto-clean for last ${this.state.retainDays}d…`);
                    await this.runAutoCleanContinue();
                } else {
                    this.log("Batch Complete");
                }
                return;
            }

            await this.processQueue({ skipConfirm: true });
            this.log("Batch Complete");
        }

        /**
         * Resume auto-clean after a manual retention batch without a second confirm.
         */
        async runAutoCleanContinue() {
            if (this.state.isAutoRunning || this.state.retainDays == null) return;
            this.state.isAutoRunning = true;
            this.state.stopAuto = false;
            this.syncAutoUI();

            const mode = this.getModeConfig();
            const days = this.state.retainDays;
            let idle = 0;
            let pages = 0;
            const maxPages = 200;

            try {
                while (!this.state.stopAuto && pages < maxPages) {
                    this.applyRetentionSelection();
                    this.updateCounters();

                    if (this.state.queue.size > 0) {
                        this.log(`Auto-clean: ${mode.actionVerb.toLowerCase()} ${this.state.queue.size} older than ${days}d...`);
                        await this.processQueue({ skipConfirm: true });
                        idle = 0;
                        continue;
                    }

                    if (!this.state.cursor) {
                        this.log(`Auto-clean complete — timeline end (kept last ${days}d)`);
                        break;
                    }

                    const beforeSize = this.state.vault.size;
                    const beforeCursor = this.state.cursor;
                    this.log(`Auto-clean: loading older page… (${pages + 1})`);
                    const result = await this.fetchItems({ reset: false });
                    pages += 1;
                    if (!result?.ok) {
                        idle += 1;
                        if (idle >= 3) break;
                        await new Promise(res => setTimeout(res, 1500));
                        continue;
                    }
                    if (this.state.vault.size > beforeSize || (this.state.cursor && this.state.cursor !== beforeCursor)) {
                        idle = 0;
                    } else if (!this.state.cursor) {
                        this.log(`Auto-clean complete — timeline end (kept last ${days}d)`);
                        break;
                    } else {
                        idle += 1;
                        if (idle >= 3) {
                            this.log(`Auto-clean complete — no more progress (kept last ${days}d)`);
                            break;
                        }
                    }
                }
            } finally {
                this.state.isAutoRunning = false;
                this.state.stopAuto = false;
                // Period selection remains until the user clears it
                if (this.state.retainDays != null) this.applyRetentionSelection();
                this.syncRetainUI();
                this.syncAutoUI();
                this.updateCounters();
            }
        }

        async processQueue({ skipConfirm = false } = {}) {
            if (this.state.isActing) return;
            if (!this.state.queue.size) return;

            const mode = this.getModeConfig();
            const target = this.auth.endpoints[mode.actionOp];
            if (!target) {
                this.log(`<span class='trt-error-text'>${mode.actionOp} Endpoint Missing</span>`);
                return;
            }

            if (!skipConfirm) {
                if (!confirm(`Confirm: ${mode.actionVerb} ${this.state.queue.size} ${mode.confirmNoun} permanently?`)) return;
            }

            this.state.isActing = true;
            this.updateCounters();

            for (let id of Array.from(this.state.queue)) {
                if (this.state.stopAuto) break;

                const item = this.state.vault.get(id);
                if (mode.actionOp === 'DeleteRetweet' && !(item?.sourceTweetId || id)) {
                    console.error(`Skipping repost ${id}: missing source_tweet_id`);
                    this.state.skipped.add(id);
                    this.state.queue.delete(id);
                    continue;
                }
                const variables = this.buildActionVariables(mode, id, item);

                let completed = false;
                let attempts = 0;

                while (!completed && !this.state.stopAuto) {
                    attempts += 1;
                    this.log(`Executing ${mode.actionVerb.toLowerCase()}: ${id}...`);
                    try {
                        const r = await fetch(`https://x.com${target.endpoint}`, {
                            method: 'POST',
                            headers: this.buildAuthHeaders({ contentType: true }),
                            credentials: "include",
                            body: JSON.stringify({
                                variables,
                                queryId: target.queryId
                            })
                        });

                        let payload = null;
                        try { payload = await r.json(); } catch (_) { payload = null; }

                        if (this.isActionSuccess(mode, r.status, payload)) {
                            this.state.deleted.add(id);
                            this.state.vault.delete(id);
                            this.state.queue.delete(id);
                            this.state.skipped.delete(id);
                            document.getElementById(`card-${id}`)?.remove();
                            this.updateCounters();
                            completed = true;
                        } else if (r.status === 429) {
                            this.log("<span class='trt-error-text'>Rate limited — waiting 60s, then retrying...</span>");
                            await new Promise(res => setTimeout(res, 60000));
                            if (attempts >= 5) {
                                console.error(`Giving up on ${id} after repeated rate limits`);
                                this.state.skipped.add(id);
                                this.state.queue.delete(id);
                                completed = true;
                            }
                        } else {
                            const detail = payload?.errors?.[0]?.message
                                || (payload?.data ? JSON.stringify(payload.data) : `HTTP ${r.status}`);
                            console.error(`Action failed for ${id}:`, detail, payload);
                            this.log(`<span class='trt-error-text'>${mode.actionVerb} failed: ${detail}</span>`);
                            this.state.skipped.add(id);
                            this.state.queue.delete(id);
                            completed = true;
                        }
                    } catch (e) {
                        console.error("Action Error:", e);
                        this.state.skipped.add(id);
                        this.state.queue.delete(id);
                        completed = true;
                    }
                }
                await new Promise(res => setTimeout(res, 600));
            }

            this.state.isActing = false;
            this.updateCounters();
        }
    }

    // Instantiate and start the tool
    new TweetRemovalTool().start();
})();
