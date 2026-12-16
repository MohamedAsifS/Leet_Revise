import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

import { API_BASE_URL, ENV, resolveApiBaseUrl } from "../LeetRevise/config.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXT_DIR = path.resolve(__dirname, "../LeetRevise");


function makeJwtWithExp(expSeconds) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ sub: "1", exp: expSeconds })).toString("base64url");
  return `${header}.${payload}.sig`;
}


function createJsonResponse(ok, status, body) {
  return {
    ok,
    status,
    json: async () => body,
    clone() {
      return {
        ok,
        status,
        json: async () => JSON.parse(JSON.stringify(body)),
      };
    },
  };
}


function loadInterceptorHarness({ checkHandlers, graphqlHandler, xhrHandlers = null }) {
  const postedMessages = [];
  const sentRequests = [];
  const originalResponses = new WeakSet();

  class MockXMLHttpRequest {
    constructor() {
      this._listeners = {};
      this.status = 0;
      this.responseType = "";
      this.responseText = "";
      this.response = null;
      this.responseURL = "";
    }
    open(method, url) {
      this._method = method;
      this._url = url;
    }
    addEventListener(type, fn) {
      if (!this._listeners[type]) this._listeners[type] = [];
      this._listeners[type].push(fn);
    }
    async send() {
      if (!xhrHandlers) return;
      const res = await xhrHandlers(this._url);
      this.status = res.status;
      this.responseURL = res.responseURL || this._url;
      this.responseText = res.responseText;
      this.response = res.response ?? res.responseText;
      for (const fn of this._listeners.load || []) {
        fn.call(this);
      }
    }
  }

  const originalFetch = async (resource, init = {}) => {
    const url = typeof resource === "string" ? resource : resource?.url || "";
    sentRequests.push({ url, init });

    if (url.includes("/graphql")) {
      const resp = await graphqlHandler(JSON.parse(init.body));
      originalResponses.add(resp);
      return resp;
    }

    const resp = await checkHandlers(url);
    originalResponses.add(resp);
    return resp;
  };

  const sandbox = {
    URL,
    Request: class MockRequest {
      constructor(url) {
        this.url = url;
      }
    },
    Set,
    WeakMap,
    XMLHttpRequest: MockXMLHttpRequest,
    console: { log: () => {} },
    document: { cookie: "csrftoken=csrf-secret-value; other=1" },
    location: { origin: "https://leetcode.com" },
    fetch: originalFetch,
    postMessage: (data, origin) => postedMessages.push({ data, origin }),
  };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;

  const code = fs.readFileSync(path.join(EXT_DIR, "interceptor.js"), "utf8");
  vm.runInNewContext(code, sandbox);

  return { sandbox, postedMessages, sentRequests, originalResponses, MockXMLHttpRequest };
}


function loadBackgroundHarness({ fetchImpl, openTabs = [] }) {
  const localStore = {
    access: makeJwtWithExp(Math.floor(Date.now() / 1000) + 3600),
    refresh: "refresh-secret-token",
    repo: "asif/leetcode",
  };
  const sessionStore = {};
  const listeners = [];
  const installedListeners = [];
  const executedScripts = [];
  const logLines = [];

  const sandbox = {
    URL,
    Set,
    API_BASE_URL,
    atob: (b64) => Buffer.from(b64, "base64").toString("binary"),
    console: {
      log: (...args) => logLines.push(args.map(String).join(" ")),
    },
    fetch: fetchImpl,
    chrome: {
      runtime: {
        onMessage: {
          addListener: (fn) => listeners.push(fn),
        },
        onInstalled: {
          addListener: (fn) => installedListeners.push(fn),
        },
        onStartup: {
          addListener: () => {},
        },
        lastError: null,
      },
      tabs: {
        query: async () => openTabs,
      },
      scripting: {
        executeScript: async (details) => executedScripts.push(details),
      },
      storage: {
        local: {
          get: (keys, cb) => cb({ ...localStore }),
          set: async (obj) => Object.assign(localStore, obj),
        },
        session: {
          get: async () => ({ ...sessionStore }),
          set: async (obj) => Object.assign(sessionStore, obj),
        },
      },
      cookies: {
        get: ({ name }, cb) => {
          if (name === "LEETCODE_SESSION") {
            cb({ value: "lc-session-secret" });
          } else {
            cb({ value: "csrf-secret" });
          }
        },
      },
    },
  };
  sandbox.globalThis = sandbox;

  const rawCode = fs.readFileSync(path.join(EXT_DIR, "background.js"), "utf8");
  const code = rawCode.replace(/^import\s+\{\s*API_BASE_URL\s*\}\s+from\s+"\.\/config\.js";/m, "");
  vm.runInNewContext(code, sandbox);

  async function sendRuntimeMessage(message) {
    return new Promise((resolve) => {
      for (const listener of listeners) {
        const isAsync = listener(message, {}, resolve);
        if (isAsync) {
          return;
        }
      }
      resolve(null);
    });
  }

  return {
    sendRuntimeMessage,
    installedListeners,
    executedScripts,
    sessionStore,
    localStore,
    logLines,
  };
}


test("interceptor ignores non-Accepted/RunCode and preserves original Response", async () => {
  let graphqlCalls = 0;
  const harness = loadInterceptorHarness({
    checkHandlers: async (url) => {
      if (url.includes("runcode_")) {
        return createJsonResponse(true, 200, { state: "SUCCESS", status_msg: "Accepted" });
      }
      if (url.includes("111111")) {
        return createJsonResponse(true, 200, { state: "PENDING" });
      }
      return createJsonResponse(true, 200, {
        state: "SUCCESS",
        status_code: 11,
        status_msg: "Wrong Answer",
      });
    },
    graphqlHandler: async () => {
      graphqlCalls++;
      return createJsonResponse(true, 200, {});
    },
  });

  const r1 = await harness.sandbox.fetch("https://leetcode.com/submissions/detail/runcode_9/v2/check/");
  const r2 = await harness.sandbox.fetch("https://leetcode.com/submissions/detail/111111/v2/check/");
  const r3 = await harness.sandbox.fetch("https://leetcode.com/submissions/detail/222222/v2/check/");
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(harness.originalResponses.has(r1), true);
  assert.equal(harness.originalResponses.has(r2), true);
  assert.equal(harness.originalResponses.has(r3), true);
  assert.equal(graphqlCalls, 0);
  assert.equal(harness.postedMessages.length, 0);
});


test("interceptor uses submissionIdV2 string ID and clears in-flight on GraphQL failure", async () => {
  let failNextGraphql = true;
  const graphqlBodies = [];

  const harness = loadInterceptorHarness({
    checkHandlers: async () =>
      createJsonResponse(true, 200, {
        state: "SUCCESS",
        status_code: 10,
        status_msg: "Accepted",
      }),
    graphqlHandler: async (body) => {
      graphqlBodies.push(body);
      if (failNextGraphql) {
        failNextGraphql = false;
        return createJsonResponse(true, 200, { errors: [{ message: "Temporary error" }] });
      }
      return createJsonResponse(true, 200, {
        data: {
          submissionDetails: {
            id: "2218539676",
            statusCode: 10,
            runtimeDisplay: "4 ms",
            memoryDisplay: "18.2 MB",
            code: "print(1)",
            runtimePercentile: 95.1,
            lang: { name: "python3", verboseName: "Python3" },
            question: {
              questionId: "1",
              questionFrontendId: "1",
              title: "Two Sum",
              titleSlug: "two-sum",
              content: "<p>Test</p>",
            },
          },
        },
      });
    },
  });

  // First Accepted poll fails in GraphQL -> finally must release "2218539676".
  await harness.sandbox.fetch("https://leetcode.com/submissions/detail/2218539676/v2/check/");
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(harness.postedMessages.length, 0);

  // Second poll succeeds and posts string submission_id.
  await harness.sandbox.fetch("https://leetcode.com/submissions/detail/2218539676/v2/check/");
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(graphqlBodies[1].operationName, "submissionDetails");
  assert.equal(typeof graphqlBodies[1].variables.submissionId, "string");
  assert.equal(graphqlBodies[1].variables.submissionId, "2218539676");
  assert.equal(harness.postedMessages.length, 1);
  assert.equal(harness.postedMessages[0].origin, "https://leetcode.com");
  assert.equal(harness.postedMessages[0].data.payload.submission_id, "2218539676");
});


test("relay forwards only trusted MAIN world ACCEPTED_SUBMISSION messages", () => {
  const sentToBg = [];
  let messageListener = null;

  const sandbox = {
    location: { origin: "https://leetcode.com" },
    addEventListener: (name, fn) => {
      if (name === "message") messageListener = fn;
    },
    chrome: {
      runtime: {
        lastError: null,
        sendMessage: (msg, cb) => {
          sentToBg.push(msg);
          cb({ ok: true });
        },
      },
    },
    console: { log: () => {} },
  };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;

  const context = vm.createContext(sandbox);
  const code = fs.readFileSync(path.join(EXT_DIR, "relay.js"), "utf8");
  vm.runInContext(code, context);
  const vmGlobal = vm.runInContext("this", context);

  // Untrusted origin / wrong source ignored.
  messageListener({
    source: vmGlobal,
    origin: "https://evil.example.com",
    data: { source: "leetrevise-interceptor", type: "ACCEPTED_SUBMISSION", payload: {} },
  });
  assert.equal(sentToBg.length, 0);

  // Valid origin and source forwarded.
  messageListener({
    source: vmGlobal,
    origin: "https://leetcode.com",
    data: {
      source: "leetrevise-interceptor",
      type: "ACCEPTED_SUBMISSION",
      payload: { submission_id: "2218539676" },
    },
  });
  // Second injection into the same ISOLATED world must be a no-op (single forward).
  vm.runInContext(code, context);
  messageListener({
    source: vmGlobal,
    origin: "https://leetcode.com",
    data: {
      source: "leetrevise-interceptor",
      type: "ACCEPTED_SUBMISSION",
      payload: { submission_id: "2218539676" },
    },
  });
  assert.equal(sentToBg.length, 2);
});


test("interceptor hooks XMLHttpRequest /check/ PENDING then Accepted cleanly", async () => {
  let xhrCall = 0;
  const harness = loadInterceptorHarness({
    checkHandlers: async () => createJsonResponse(true, 200, {}),
    graphqlHandler: async () =>
      createJsonResponse(true, 200, {
        data: {
          submissionDetails: {
            id: "2218539999",
            statusCode: 10,
            runtimeDisplay: "2 ms",
            memoryDisplay: "17.1 MB",
            code: "print(2)",
            runtimePercentile: 99.0,
            lang: { name: "python3" },
            question: {
              questionFrontendId: "20",
              title: "Valid Parentheses",
              content: "<p>Valid</p>",
            },
          },
        },
      }),
    xhrHandlers: async () => {
      xhrCall++;
      if (xhrCall === 1) {
        return { status: 200, responseText: JSON.stringify({ state: "PENDING" }) };
      }
      return {
        status: 200,
        responseText: JSON.stringify({ state: "SUCCESS", status_code: 10, status_msg: "Accepted" }),
      };
    },
  });

  const xhr1 = new harness.sandbox.XMLHttpRequest();
  xhr1.open("GET", "https://leetcode.com/submissions/detail/2218539999/check/");
  await xhr1.send();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(harness.postedMessages.length, 0);

  const xhr2 = new harness.sandbox.XMLHttpRequest();
  xhr2.open("GET", "https://leetcode.com/submissions/detail/2218539999/check/");
  await xhr2.send();
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(JSON.parse(xhr2.responseText).status_code, 10);
  assert.equal(harness.postedMessages.length, 1);
  assert.equal(harness.postedMessages[0].data.payload.submission_id, "2218539999");
});


test("config.js production target, popup bundle wiring, and onInstalled attach", async () => {
  assert.equal(ENV, "production");
  assert.equal(API_BASE_URL, "https://leetreviseb.mohamedasifs.tech");
  assert.equal(resolveApiBaseUrl("development"), "http://localhost:8000");
  assert.throws(() => resolveApiBaseUrl("staging"));

  const bundleText = fs.readFileSync(path.join(EXT_DIR, "assets/index-DGXFpLEo.js"), "utf8");
  assert.equal(bundleText.includes("localhost:8000"), false);
  assert.equal(bundleText.startsWith('import{API_BASE_URL as _lrApiBaseUrl}from"../config.js";'), true);

  const postedUrls = [];
  const harness = loadBackgroundHarness({
    openTabs: [{ id: 101 }],
    fetchImpl: async (url) => {
      postedUrls.push(url);
      return createJsonResponse(true, 200, { status: "uploaded", submission_id: "2218539676" });
    },
  });

  for (const fn of harness.installedListeners) {
    fn();
  }
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(harness.executedScripts.length, 2);
  assert.equal(harness.executedScripts[0].files[0], "relay.js");
  assert.equal(harness.executedScripts[0].world, "ISOLATED");
  assert.equal(harness.executedScripts[1].files[0], "interceptor.js");
  assert.equal(harness.executedScripts[1].world, "MAIN");

  const res = await harness.sendRuntimeMessage({
    type: "ACCEPTED_SUBMISSION",
    payload: { submission_id: "2218539676", title: "Two Sum", lang: "python3", code: "x" },
  });
  assert.equal(res.ok, true);
  assert.equal(postedUrls[0], "https://leetreviseb.mohamedasifs.tech/datas");
});


test("background clears inFlight in finally, retries failures, and marks seen only on 200", async () => {
  let attempt = 0;
  const postedPayloads = [];

  const harness = loadBackgroundHarness({
    fetchImpl: async (url, init) => {
      attempt++;
      postedPayloads.push(JSON.parse(init.body));
      if (attempt === 1) {
        return createJsonResponse(false, 502, { detail: "Temporary upstream failure" });
      }
      return createJsonResponse(true, 200, {
        status: "uploaded",
        submission_id: "2218539676",
        message: "success",
      });
    },
  });

  // Attempt 1 fails with 502 -> must NOT mark seenSubmissionIds and MUST clear inFlight.
  const firstRes = await harness.sendRuntimeMessage({
    type: "ACCEPTED_SUBMISSION",
    payload: { submission_id: "2218539676", title: "Two Sum", lang: "python3", code: "x" },
  });
  assert.equal(firstRes.ok, false);
  assert.equal(harness.sessionStore.seenSubmissionIds, undefined);

  // Attempt 2 retries cleanly and marks seenSubmissionIds after 200 confirmation.
  const secondRes = await harness.sendRuntimeMessage({
    type: "ACCEPTED_SUBMISSION",
    payload: { submission_id: "2218539676", title: "Two Sum", lang: "python3", code: "x" },
  });
  assert.equal(secondRes.ok, true);
  assert.deepEqual(Array.from(harness.sessionStore.seenSubmissionIds), ["2218539676"]);
  assert.equal(typeof postedPayloads[1].submission_id, "string");
  assert.equal(postedPayloads[1].submission_id, "2218539676");

  // Attempt 3 is skipped locally without another fetch because seenSubmissionIds contains it.
  const thirdRes = await harness.sendRuntimeMessage({
    type: "ACCEPTED_SUBMISSION",
    payload: { submission_id: "2218539676", title: "Two Sum", lang: "python3", code: "x" },
  });
  assert.equal(thirdRes.ok, true);
  assert.equal(thirdRes.result.status, "duplicate");
  assert.equal(attempt, 2);

  // Ensure sanitized logs contain no tokens or cookies.
  const joinedLogs = harness.logLines.join("\n");
  assert.equal(joinedLogs.includes(harness.localStore.access), false);
  assert.equal(joinedLogs.includes("lc-session-secret"), false);
});
