/**
 * DeepScribe Background Service Worker (Manifest V3)
 *
 * Manages Side Panel behavior, Dedao tab discovery, content script injection,
 * visible-tab capture fallback, and keyboard shortcut forwarding.
 */

const DEDAO_HOST_RE = /^https?:\/\/([a-z0-9-]+\.)*dedao\.cn(\/|$)/i;

chrome.runtime.onInstalled.addListener(() => {
  if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  }
});

chrome.commands.onCommand.addListener((command) => {
  if (command === "capture-current-page" || command === "toggle-auto-capture") {
    chrome.runtime.sendMessage({ type: "COMMAND_TRIGGERED", command }).catch(() => {});
  }
});

async function getActiveDedaoTab() {
  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (activeTab && activeTab.url && DEDAO_HOST_RE.test(activeTab.url)) {
    return activeTab;
  }
  // Fallback: find any open dedao.cn tab in the current window
  const allTabs = await chrome.tabs.query({ currentWindow: true });
  const dedaoTab = allTabs.find((t) => t.url && DEDAO_HOST_RE.test(t.url));
  return dedaoTab || null;
}

async function ensureContentScript(tabId) {
  try {
    const res = await chrome.tabs.sendMessage(tabId, { type: "GET_READER_META" });
    if (res && res.ok) return res;
  } catch {
    // Content script not yet injected (e.g., tab opened before extension reload)
  }
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["content.js"],
  });
  return chrome.tabs.sendMessage(tabId, { type: "GET_READER_META" });
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return false;

  if (msg.type === "BG_GET_DEDAO_TAB") {
    (async () => {
      try {
        const tab = await getActiveDedaoTab();
        if (!tab) {
          sendResponse({ ok: false, error: "未检测到已打开的得到网页（dedao.cn）" });
          return;
        }
        const metaRes = await ensureContentScript(tab.id);
        sendResponse({
          ok: true,
          tabId: tab.id,
          windowId: tab.windowId,
          url: tab.url,
          meta: metaRes ? metaRes.meta : null,
        });
      } catch (err) {
        sendResponse({ ok: false, error: err.message || String(err) });
      }
    })();
    return true;
  }

  if (msg.type === "BG_CAPTURE_VISIBLE_TAB") {
    (async () => {
      try {
        const windowId = msg.windowId || chrome.windows.WINDOW_ID_CURRENT;
        const dataUrl = await chrome.tabs.captureVisibleTab(windowId, {
          format: "jpeg",
          quality: Math.min(95, Math.max(50, Math.round((msg.quality || 0.8) * 100))),
        });
        sendResponse({ ok: true, dataUrl });
      } catch (err) {
        sendResponse({ ok: false, error: err.message || String(err) });
      }
    })();
    return true;
  }

  if (msg.type === "BG_SEND_TO_TAB") {
    (async () => {
      try {
        const tabId = msg.tabId;
        await ensureContentScript(tabId);
        const res = await chrome.tabs.sendMessage(tabId, msg.payload);
        sendResponse(res || { ok: false, error: "无响应" });
      } catch (err) {
        sendResponse({ ok: false, error: err.message || String(err) });
      }
    })();
    return true;
  }

  return false;
});
