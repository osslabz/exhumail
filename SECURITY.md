# Security policy

Report a vulnerability privately through [GitHub security advisories](https://github.com/osslabz/exhumail/security/advisories/new). Do not open a public issue.

Do not attach real mail to a report. Use a synthetic message that shows the problem.

## In scope

- The HTML sanitizer and the message frame that renders mail.
- The content security policies of the hosted and single-file builds.
- Anything that sends data off the machine, other than loading the app and the remote images a user opts into per message.
- Anything that writes to the source files.

## Hosting

The hosted app runs at `https://osslabz.github.io/exhumail/`. Browsers keep storage per origin, and the path plays no part. So the index, the remembered folders, the service worker and its cache all belong to `https://osslabz.github.io`. Any page served from that origin can read, change or delete them. Where the browser keeps the folder permission, that page can also read the mail folder. A page that changes the cache changes the app code the service worker serves.

The project owner decided to keep the app on this host. Every page served from it has to be trusted as much as the app itself. So no other osslabz repository may turn on GitHub Pages while Exhumail is hosted there. Check this before you create a Pages site in the organization.

If you want the app's data kept apart from other pages, serve the hosted build from a host of your own. That gives the app an origin of its own. How browsers separate the storage of pages opened from disk was not checked, so the single-file build is not a tested way to isolate the index.

`probe.html`, the browser check page, runs on the same origin. It keeps its test database in a storage pool of its own, and the service worker does not cache it.

## Content security policy

Both builds set their policy in a `<meta>` tag. The hosted build needs it because GitHub Pages cannot send custom response headers. The single-file build needs it because a page opened from disk has no response headers. The exact text is in `build/cspPolicies.ts`.

The hosted policy runs scripts and workers only from the app's own origin. Inline scripts and `eval` are blocked. Fetches from the page's scripts go only to the app's origin. Plugins, a `<base>` element and form submissions are blocked.

The single-file policy loads nothing from any address by default. The app script is inlined, so the policy allows every inline script, inline event handlers included. It gives no protection against a script injected into the app page. It also allows compiling any WASM, any worker the page starts from in-memory code, and fetches of `data:` URLs, which is how the app reads its inlined WASM. `eval` stays blocked. Plugins, a `<base>` element and form submissions are blocked as in the hosted build.

Both policies allow images from any `http` or `https` address and inline styles. The reader shows a message in a `srcdoc` frame, and such a frame inherits the page's policy. A frame's own policy can only narrow the inherited one, so the page has to allow what a message may need once the user allows its remote images. The sanitizer guards a message, and the frame's own policy is a second layer behind it. The page's policy would not stop an image or inline style injected into the app page itself.

## Limits of the content security policy

A policy set in a `<meta>` tag has three limits.

- It cannot set `frame-ancestors`. Another site can show the hosted app in a frame. It could hide the frame or lay its own content over it, so that a user clicks something in the app without meaning to.
- A worker takes its policy from the headers of its own script. The page's policy does not cover the hosted app worker or the service worker, and GitHub Pages serves both without one. No policy stops a request from either worker. `tests/e2e/privacy.spec.ts` sees the app worker's requests in Chromium, Firefox and WebKit. Outside Chromium it does not see service worker requests, and it sees no WebSocket a worker opens. It covers indexing, a search and reading messages, so a request on another path would go unnoticed. The single-file build starts its worker from inlined code, and that worker inherits the page's policy.
- It covers only what comes after the tag. Both builds put it first in the head, and a test checks that.

For the hosted build, a host that sends response headers would close the first two gaps. Moving there would orphan every stored index and remembered folder, so the app stays on GitHub Pages.

## Message frame

The reader renders the HTML of a message in a frame.

- The frame is sandboxed without scripts and without same-origin access. Mail cannot run code in it or reach the app's storage.
- The frame carries its own policy. It allows inline styles and images and fonts from `data:` URLs, and nothing else.
- Remote images stay blocked until the user allows them for that message. Then the sanitizer lets them through and the frame's policy adds `http` and `https` images. The servers that host those images then learn the reader's network address and that the message was opened. Remote stylesheets and fonts stay blocked.
- The frame switches DNS prefetch off where the browser offers that control. Prefetching the host names of links would tell a DNS resolver that the mail was opened.
- Links keep only absolute `http`, `https`, `mailto` and `tel` addresses. They open in a new browsing context without a referrer.

## Plain-text messages in the app page

The reader shows a plain-text message in the app page as text, never as HTML.

- Its web and mail addresses become links by the rule of the message frame, and they open the same way.
- The app page switches DNS prefetch off where the browser offers that control.

## What the tests check

- `tests/e2e/privacy.spec.ts` checks in Chromium, Firefox and WebKit that no request from the page or the app worker leaves the origin while the hosted app indexes an archive, searches it and shows two messages. The worker limit above says what it does not see.
- The same file checks that the archive folder's entries and bytes stay as they were through indexing, reading, re-indexing and removing the archive. It runs in Chromium over http, where the app gets folder handles it could write through. Chromium from disk also offers the folder picker and is not covered. A worker write that puts back identical bytes would not show.
- `tests/e2e/pwaBuild.spec.ts` and `tests/e2e/singleFile.spec.ts` check that each built page carries its policy exactly as shipped, first in the head.

The CI workflow pins every GitHub Action to a commit.
