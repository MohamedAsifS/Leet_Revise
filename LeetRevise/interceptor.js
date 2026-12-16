(function installLeetReviseInterceptor(globalScope) {
  "use strict";

  const MESSAGE_SOURCE = "leetrevise-interceptor";
  const CHECK_URL_PATTERN = /\/submissions\/detail\/(\d+)\/(?:v2\/)?check\//;
  const LEETCODE_GRAPHQL_URL = "https://leetcode.com/graphql/";
  const SUBMISSION_DETAIL_QUERY = `
    query submissionDetails($submissionId: ID!) {
      submissionDetails(submissionIdV2: $submissionId) {
        id
        statusCode
        runtime
        memory
        runtimeDisplay
        memoryDisplay
        code
        runtimePercentile
        lang {
          name
          verboseName
        }
        question {
          questionId
          questionFrontendId
          title
          titleSlug
          content
        }
      }
    }
  `;

  if (globalScope.__leetReviseFetchPatched) {
    return;
  }
  globalScope.__leetReviseFetchPatched = true;

  const originalFetch = globalScope.fetch;
  const inFlightIds = new Set();
  const dispatchedIds = new Set();

  /**
   * Extract the URL string from any supported window.fetch resource argument.
   *
   * @param {string | URL | Request} resource - Argument passed to window.fetch.
   * @returns {string} Resolved request URL string, or empty string if unavailable.
   */
  function extractRequestUrl(resource) {
    if (typeof resource === "string") {
      return resource;
    }
    if (resource && typeof resource.href === "string") {
      return resource.href;
    }
    if (resource && typeof resource.url === "string") {
      return resource.url;
    }
    return "";
  }

  /**
   * Extract the numeric submission ID as a string from a LeetCode check URL.
   *
   * @param {string} url - Request URL from window.fetch.
   * @returns {string | null} Submission ID string, or null for non-submission URLs.
   */
  function extractSubmissionId(url) {
    // Step 1: Match only numeric submission IDs on /submissions/detail/<id>/(v2/)?check/.
    // Why: Automatically ignores "Run Code" URLs (runcode_...) and unrelated API calls.
    const match = url.match(CHECK_URL_PATTERN);
    return match ? match[1] : null;
  }

  /**
   * Check whether a cloned /v2/check/ response represents a finished Accepted verdict.
   *
   * @param {unknown} data - Parsed JSON body from /submissions/detail/<id>/v2/check/.
   * @returns {boolean} True only when judging finished and the submission was Accepted.
   */
  function isAcceptedCheckPayload(data) {
    if (!data || typeof data !== "object") {
      return false;
    }
    return (
      data.state === "SUCCESS" &&
      (data.status_code === 10 || data.status_msg === "Accepted")
    );
  }

  /**
   * Read the CSRF token cookie exposed to the LeetCode page context.
   *
   * @returns {string} CSRF token value, or empty string when absent.
   */
  function getCsrfTokenFromCookies() {
    const cookieString = globalScope.document?.cookie || "";
    const match = cookieString.match(/(?:^|;\s*)csrftoken=([^;]+)/);
    return match ? decodeURIComponent(match[1]) : "";
  }

  /**
   * Fetch full code, metrics, and question HTML using LeetCode's submissionIdV2 GraphQL query.
   *
   * @param {string} submissionId - Submission ID string extracted from /v2/check/.
   * @returns {Promise<object>} Normalized Accepted submission payload for the relay/backend.
   */
  async function fetchAcceptedDetails(submissionId) {
    // Step 1: Send the exact same-origin GraphQL query used by LeetCode's frontend.
    // Why: Running inside the browser tab avoids backend polling and Cloudflare 403 blocks.
    const csrfToken = getCsrfTokenFromCookies();
    const headers = {
      "Content-Type": "application/json",
      "x-operation-name": "submissionDetails",
    };
    if (csrfToken) {
      headers["x-csrftoken"] = csrfToken;
    }

    const response = await originalFetch.call(globalScope, LEETCODE_GRAPHQL_URL, {
      method: "POST",
      credentials: "include",
      headers,
      body: JSON.stringify({
        operationName: "submissionDetails",
        query: SUBMISSION_DETAIL_QUERY,
        variables: { submissionId },
      }),
    });

    if (!response.ok) {
      throw new Error(`LeetCode GraphQL returned HTTP ${response.status}`);
    }

    // Step 2: Validate GraphQL payload and verify Accepted statusCode (10) with code present.
    // Why: Distinguishes GraphQL errors or incomplete details from ready Accepted data.
    const payload = await response.json();
    if (Array.isArray(payload?.errors) && payload.errors.length > 0) {
      throw new Error("LeetCode GraphQL returned errors");
    }

    const details = payload?.data?.submissionDetails;
    if (!details || Number(details.statusCode) !== 10 || details.code == null) {
      throw new Error("Submission details unavailable or not Accepted");
    }

    const question = details.question || {};
    const lang = details.lang || {};
    const langName = String(lang.name || lang.verboseName || "");
    const questionFrontendId = String(
      question.questionFrontendId || question.questionId || ""
    );
    const title = String(question.title || question.titleSlug || "");

    if (!langName || !questionFrontendId || !title) {
      throw new Error("Incomplete submission metadata in GraphQL response");
    }

    return {
      submission_id: submissionId,
      question_frontend_id: questionFrontendId,
      title,
      lang: langName,
      runtime_display: details.runtimeDisplay || details.runtime || "N/A",
      memory_display: details.memoryDisplay || details.memory || "N/A",
      runtime_percentile:
        typeof details.runtimePercentile === "number" ? details.runtimePercentile : null,
      code: String(details.code),
      content: String(question.content || ""),
    };
  }

  /**
   * Inspect a cloned /v2/check/ response and forward Accepted submissions to the extension.
   *
   * @param {string} submissionId - Numeric submission ID string.
   * @param {Response} clonedResponse - Cloned fetch Response safe to read out-of-band.
   * @returns {Promise<void>}
   */
  async function inspectCheckResponse(submissionId, clonedResponse) {
    // Step 1: Parse the cloned JSON body so the original Response stream stays untouched.
    // Why: LeetCode's own UI reads the original Response without delay or stream locks.
    let checkData;
    try {
      checkData = await clonedResponse.json();
    } catch {
      return;
    }

    // Step 2: Ignore pending, judging, and rejected verdicts before making any network calls.
    // Why: Only Accepted submissions should trigger GraphQL detail reads and GitHub sync.
    if (!isAcceptedCheckPayload(checkData)) {
      return;
    }

    if (inFlightIds.has(submissionId) || dispatchedIds.has(submissionId)) {
      return;
    }

    // Step 3: Fetch submissionDetails in-browser and clear in-flight tracking in finally.
    // Why: Ensures transient GraphQL errors do not permanently block retries on later polls.
    inFlightIds.add(submissionId);
    try {
      const payload = await fetchAcceptedDetails(submissionId);
      const targetOrigin =
        globalScope.location?.origin && globalScope.location.origin !== "null"
          ? globalScope.location.origin
          : "https://leetcode.com";
      globalScope.postMessage(
        {
          source: MESSAGE_SOURCE,
          type: "ACCEPTED_SUBMISSION",
          payload,
        },
        targetOrigin
      );
      dispatchedIds.add(submissionId);
    } catch (err) {
      console.log("LeetRevise interceptor skipped submission:", submissionId, err?.message);
    } finally {
      inFlightIds.delete(submissionId);
    }
  }

  /**
   * Wrap window.fetch to passively inspect cloned submission check responses.
   *
   * @param {...unknown} args - Standard window.fetch arguments.
   * @returns {Promise<Response>} Original Response object passed untouched to LeetCode UI.
   */
  globalScope.fetch = async function interceptedFetch(...args) {
    // Step 1: Execute the real browser fetch and immediately preserve the original Response.
    const response = await originalFetch.apply(this, args);

    // Step 2: Inspect a cloned copy asynchronously only for successful submission check URLs.
    try {
      const url = extractRequestUrl(args[0]);
      const submissionId = extractSubmissionId(url);
      if (submissionId && response.ok && typeof response.clone === "function") {
        inspectCheckResponse(submissionId, response.clone());
      }
    } catch (err) {
      console.log("LeetRevise fetch inspection error:", err?.message);
    }

    return response;
  };
})(globalThis);
