# Chrome Web Store Listing & Privacy Disclosures (`v1.2.0`)

Ready-to-paste copy for the Chrome Web Store Developer Dashboard (`gigpcnianepfkkeohokfdbcgeggmdgnk`). Every field stays cleanly within Chrome Web Store character limits and matches the `v1.2.0` codebase and hosted Privacy Policy.

---

## 1. Store Listing Tab

### Title & Summary (from `manifest.json`)
- **Title:** `LeetRevise`
- **Summary:** `LeetRevise automatically syncs your Accepted LeetCode solutions and problem notes to GitHub.`

### Description (`<= 16,000` characters)

```text
LeetRevise syncs your accepted LeetCode submissions directly to a GitHub repository.

Submit on LeetCode as usual—when a submission passes all test cases, LeetRevise commits your solution file (code.*) and problem description (readme.md) into a numbered problem folder inside your chosen GitHub repository.

What it does:
- Automatic sync on Accepted submissions: Captures verified Accepted runs only and ignores failed attempts and Run Code tests, with duplicate protection across retries.
- Clean GitHub structure: Commits your source code with the matching file extension alongside readme.md problem notes, runtime, memory, and beat-percentage metrics.
- Overview tab: Shows your LeetCode solved breakdown (Easy, Medium, Hard), global rank, and target GitHub repository selector (saved to your account across sessions).
- Submissions tab: Displays your latest submission status, metrics, and recent sync history with quick links back to LeetCode.

How permissions & data are used:
- GitHub OAuth (repo, read:user): Used strictly to list repositories and commit accepted solutions on your behalf. OAuth tokens are encrypted at rest; signing out revokes your session token and clears local storage.
- LeetCode session & CSRF cookies: Read only when needed to fetch your solved stats and accepted submission details, and never stored in our database or logs.

Privacy Policy: https://mohamedasifs.github.io/LeetRevise_Privacy_Policy/PrivacyPolicy.html
Support: asifcodesaver@gmail.com
```

### Category & Language
- **Category:** `Developer Tools`
- **Language:** `English (United States)`

### Graphic Assets (`store_assets/`)
- **Store icon (`128x128`):** `LeetRevise/final_128.png`
- **Screenshots (`1280x800`, 24-bit RGB JPEG):**
  1. `store_assets/01-overview-1280x800.jpg`
  2. `store_assets/02-submissions-1280x800.jpg`
  3. `store_assets/03-connect-github-1280x800.jpg`
  4. `store_assets/04-smart-filter-1280x800.jpg`
- **Small promo tile (`440x280`):** `store_assets/promo-small-440x280.jpg`
- **Marquee promo tile (`1400x560`):** `store_assets/promo-marquee-1400x560.jpg`

---

## 2. Privacy Practices Tab

### Single purpose description (`<= 1,000` characters)

```text
LeetRevise automatically syncs your Accepted LeetCode solutions and problem notes to your selected GitHub repository and displays your LeetCode stats and sync history.
```

### Permission justifications (`<= 1,000` characters each)

#### `identity` justification
```text
Required for chrome.identity.launchWebAuthFlow and chrome.identity.getRedirectURL() to perform GitHub OAuth sign-in against our backend without handling raw GitHub passwords in the extension. Returned access and refresh JWTs authorize repository listing and automated commits to your selected repository.
```

#### `storage` justification
```text
Required for chrome.storage.local to persist signed session JWTs (access and refresh), the user's selected GitHub repository, and a display-only summary of the latest submission sync (containing no cookies or code), and for chrome.storage.session to track confirmed submission IDs within the active browser session and prevent duplicate uploads.
```

#### `cookies` justification
```text
Required to read the user's existing LEETCODE_SESSION and csrftoken cookies on https://leetcode.com strictly on demand when loading LeetCode solved statistics in the Overview tab, avoiding separate login prompts. Session cookies are transmitted over HTTPS only for that lookup and are never stored in our database or logs.
```

#### `scripting` justification
```text
Required in background.js to invoke chrome.scripting.executeScript during chrome.runtime.onInstalled and chrome.runtime.onStartup on pre-existing open https://leetcode.com/* tabs. Because Manifest V3 does not retroactively inject declared content_scripts into tabs opened before installation, update, or browser startup, programmatic injection ensures relay.js (ISOLATED world) and interceptor.js (MAIN world) attach cleanly without requiring users to reload their LeetCode tabs.
```

#### Host permission justification (`https://leetcode.com/*`)
```text
Restricted strictly to https://leetcode.com/* for two core functions: (1) attaching content scripts at document_start to detect finished Accepted submission check responses and query LeetCode's same-origin submissionDetails GraphQL endpoint only when an Accepted verdict occurs (fetching solution code, runtime/memory metrics, and problem notes), and (2) reading LeetCode session cookies when loading popup profile stats. No other websites are accessed.
```

---

### Data usage checkboxes

Select ONLY the checkboxes that match actual extension behavior:

- [ ] Personally identifiable information
- [ ] Health information
- [ ] Financial and payment information
- [x] **Authentication information** *(reads browser `LEETCODE_SESSION`/`csrftoken` cookies temporarily on demand; handles GitHub OAuth token and rotated session JWTs)*
- [ ] Personal communications
- [ ] Location
- [ ] Web history
- [ ] User activity *(leave unchecked unless reviewer notes `check/` response observation, as LeetRevise does not log clicks, keystrokes, or general browsing history)*
- [x] **Website content** *(reads Accepted submission code, runtime/memory metrics, problem HTML/title, and solved problem counts strictly from `leetcode.com`)*

Certify all three Limited Use disclosures:
- [x] I do not sell or transfer user data to third parties, outside of the approved use cases
- [x] I do not use or transfer user data for purposes that are unrelated to my item's single purpose
- [x] I do not use or transfer user data to determine creditworthiness or for lending purposes

### Privacy policy URL
```text
https://mohamedasifs.github.io/LeetRevise_Privacy_Policy/PrivacyPolicy.html
```
