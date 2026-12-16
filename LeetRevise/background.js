// background.js
const API_BASE_URL = "http://localhost:8000";
const SUBMISSION_CHECK_PATTERN = /\/submissions\/detail\/(\d+)\/(?:v2\/)?check\//;
const inFlightSubmissionIds = new Set();


function decodeJwt(token) {
  const base64Url = token.split(".")[1];
  const base64 = base64Url.replace(/-/g, "+").replace(/_/g, "/");
  const jsonPayload = decodeURIComponent(
    atob(base64)
      .split("")
      .map((c) => "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2))
      .join("")
  );
  return JSON.parse(jsonPayload);
}


chrome.webRequest.onCompleted.addListener(
  (details) => {
    if (details.statusCode !== 200) {
      return;
    }

    const match = details.url.match(SUBMISSION_CHECK_PATTERN);
    if (!match) {
      return;
    }

    const submissionId = Number(match[1]);
    if (!Number.isInteger(submissionId) || inFlightSubmissionIds.has(submissionId)) {
      return;
    }

    inFlightSubmissionIds.add(submissionId);
    handleSubmissionCheck(submissionId).catch((err) => {
      console.log("LeetRevise auto-sync error:", err);
    });
  },
  { urls: ["https://leetcode.com/submissions/detail/*"] }
);


async function handleSubmissionCheck(submissionId) {
  // Step 1: Deduplicate across repeated /v2/check/ polls and service worker restarts.
  // Why: LeetCode polls /v2/check/ multiple times per submission; /datas only needs one call.
  const stored = await chrome.storage.session.get(["seenSubmissionIds"]);
  const seenIds = Array.isArray(stored.seenSubmissionIds) ? stored.seenSubmissionIds : [];
  if (seenIds.includes(submissionId)) {
    return;
  }
  seenIds.push(submissionId);
  await chrome.storage.session.set({ seenSubmissionIds: seenIds.slice(-50) });

  // Step 2: Ensure user is signed in and has a selected target GitHub repository.
  const isAuthenticated = await tokenValidator();
  if (!isAuthenticated) {
    console.log("LeetRevise skipped sync: user is not signed in.");
    return;
  }

  const repoPath = await get_path();
  if (!repoPath) {
    console.log("LeetRevise skipped sync: no GitHub repository selected.");
    return;
  }

  // Step 3: Read LeetCode cookies and push the exact submission ID to FastAPI.
  const leetCookie = await getcookies();
  const csrf = await getCsrf();
  const { access } = await getToken();
  const result = await sendData(
    leetCookie,
    csrf,
    true,
    "datas",
    repoPath,
    access,
    submissionId
  );
  console.log("LeetRevise sync result:", submissionId, result);
}


chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.type === "GET_LATEST_DATA") {
    async function control() {
      try {
        const leetCookie = await getcookies();
        const csrf = await getCsrf();
        const data = await sendData(leetCookie, csrf, false, "profile");
        sendResponse(data);
      } catch (err) {
        console.log(err);
        sendResponse({ status: false, error: err?.message || "Failed to load profile" });
      }
    }
    control();
    return true;
  }

  if (request.type === "Need_Token") {
    async function control() {
      try {
        await initialTrigger();
        const result = await tokenValidator();
        sendResponse({ data: result });
      } catch (err) {
        console.log(err);
        sendResponse({ data: false });
      }
    }
    control();
    return true;
  }

  if (request.type === "ToCheck") {
    async function control() {
      try {
        const result = await tokenValidator();
        if (!result) {
          sendResponse(null);
          return;
        }
        const { access } = await getToken();
        if (access) {
          sendResponse({ access, status: true });
        } else {
          sendResponse(null);
        }
      } catch (err) {
        console.log(err);
        sendResponse(null);
      }
    }
    control();
    return true;
  }

  return false;
});


async function initialTrigger() {
  return new Promise((resolve, reject) => {
    chrome.identity.launchWebAuthFlow(
      {
        url: `${API_BASE_URL}/accounts/github/login/`,
        interactive: true,
      },
      (url) => {
        if (chrome.runtime.lastError || !url) {
          reject(chrome.runtime.lastError || new Error("OAuth flow cancelled"));
          return;
        }

        try {
          const parsedUrl = new URL(url);
          const errorParam = parsedUrl.searchParams.get("error");
          if (errorParam) {
            reject(new Error(`OAuth failed: ${errorParam}`));
            return;
          }

          const accessValue = parsedUrl.searchParams.get("access");
          const refreshValue = parsedUrl.searchParams.get("refresh");
          if (!accessValue || !refreshValue) {
            reject(new Error("Missing access or refresh token in callback"));
            return;
          }

          chrome.storage.local
            .set({ access: accessValue, refresh: refreshValue })
            .then(() => resolve({ access: accessValue, refresh: refreshValue }))
            .catch((err) => reject(err));
        } catch (err) {
          reject(err);
        }
      }
    );
  });
}


async function getToken() {
  return new Promise((resolve) => {
    chrome.storage.local.get(["access", "refresh"], (result) => {
      resolve({
        access: result.access,
        refresh: result.refresh,
      });
    });
  });
}


async function refreshToken(refresh) {
  try {
    const response = await fetch(`${API_BASE_URL}/verify/`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ refresh }),
    });
    if (!response.ok) {
      return false;
    }

    const result = await response.json();
    if (!result.access || !result.refresh) {
      return false;
    }

    await chrome.storage.local.set({
      access: result.access,
      refresh: result.refresh,
    });
    return true;
  } catch (err) {
    console.log("Error refreshing token:", err);
    return false;
  }
}


async function tokenValidator() {
  const { access, refresh } = await getToken();
  if (!access || !refresh) {
    return false;
  }

  try {
    const decoded = decodeJwt(access);
    const now = Date.now() / 1000;
    if (decoded.exp < now) {
      return await refreshToken(refresh);
    }
    return true;
  } catch (err) {
    console.log("Invalid access token:", err);
    return false;
  }
}


async function getcookies() {
  return new Promise((resolve, reject) => {
    chrome.cookies.get(
      { url: "https://leetcode.com", name: "LEETCODE_SESSION" },
      (cookie) => {
        if (cookie) {
          resolve(cookie.value);
        } else {
          reject(new Error("LEETCODE_SESSION cookie not found"));
        }
      }
    );
  });
}


async function getCsrf() {
  return new Promise((resolve, reject) => {
    chrome.cookies.get(
      { url: "https://leetcode.com", name: "csrftoken" },
      (cookie) => {
        if (cookie) {
          resolve(cookie.value);
        } else {
          reject(new Error("csrftoken cookie not found"));
        }
      }
    );
  });
}


async function sendData(
  cookie,
  csrf,
  status,
  path,
  repo_path = null,
  access = null,
  submission_id = null
) {
  const headers = {
    "Content-Type": "application/json",
  };
  if (access) {
    headers.Authorization = `Bearer ${access}`;
  }

  const payload = {
    status_code: status,
    cookies: cookie,
    csrf_token: csrf,
    repo_path,
  };
  if (submission_id !== null) {
    payload.submission_id = submission_id;
  }

  const response = await fetch(`${API_BASE_URL}/${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.detail || data.message || `HTTP ${response.status}`);
  }
  return data;
}


async function get_path() {
  return new Promise((resolve) => {
    chrome.storage.local.get(["repo"], (value) => {
      resolve(value.repo);
    });
  });
}
