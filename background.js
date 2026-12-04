/**
 * Injects Advanced Tweet Removal Tool into the active x.com / twitter.com tab
 * when the extension action is clicked. No page code is patched —
 * the sidebar is appended as its own DOM tree.
 */
chrome.action.onClicked.addListener((tab) => {
    if (!tab?.id || !tab.url) return;
    const onX = /https?:\/\/(www\.)?(x|twitter)\.com\//i.test(tab.url);
    if (!onX) return;

    chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['tweet_removal_tool.js']
    }).catch((err) => console.warn('TRT inject failed', err));
});
