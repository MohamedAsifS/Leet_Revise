(function installLeetReviseRelay(globalScope) {
  "use strict";

  const MESSAGE_SOURCE = "leetrevise-interceptor";

  /**
   * Forward validated Accepted submission events from MAIN world to the background worker.
   *
   * @param {MessageEvent} event - Window postMessage event from the LeetCode page.
   * @returns {void}
   */
  function handleWindowMessage(event) {
    // Step 1: Reject messages from other windows, mismatched origins, or unrelated scripts.
    // Why: Prevents untrusted frames or page scripts from spoofing extension sync events.
    if (event.source !== globalScope) {
      return;
    }
    if (event.origin !== globalScope.location?.origin) {
      return;
    }
    const message = event.data;
    if (!message || message.source !== MESSAGE_SOURCE || message.type !== "ACCEPTED_SUBMISSION") {
      return;
    }

    // Step 2: Relay the accepted submission payload to background.js outside page CSP rules.
    // Why: Background service worker handles authenticated fetch() to the FastAPI backend.
    chrome.runtime.sendMessage(
      {
        type: "ACCEPTED_SUBMISSION",
        payload: message.payload,
      },
      (response) => {
        if (chrome.runtime.lastError) {
          console.log("LeetRevise relay error:", chrome.runtime.lastError.message);
          return;
        }
        if (response && !response.ok && response.error) {
          console.log("LeetRevise sync notice:", response.error);
        }
      }
    );
  }

  globalScope.addEventListener("message", handleWindowMessage);
})(globalThis);
