// Outbound-link, file-download and form-submission events for the self-hosted
// Umami (stats.mahoje.dk). Umami has no queue before its script has loaded, so
// every call goes through send(), which waits up to 15 s for window.umami and
// never throws. The names and prop keys are the ones the previous statistics script
// used, because that history is imported under the same names:
//   "Outbound Link: Click" {url}   a link to another host
//   "File Download" {url}          a link to a file type below (query removed)
//   "Form: Submission"             a valid form being submitted
//   "checkout-klik" {product, source, page}   a buy button (a buy.stripe.com link)
//
// Buy links also carry where the visitor came from. The utm_* tags of the first
// tagged page in this tab are kept in sessionStorage and added to every
// buy.stripe.com link, with client_reference_id = transmute_<page>_<utm_source>.
(function () {
  "use strict";

  var FILE_EXTENSIONS = ["pdf", "xlsx", "docx", "txt", "rtf", "csv", "exe", "key", "pps", "ppt", "pptx", "7z", "pkg",
    "rar", "gz", "zip", "avi", "mov", "mp4", "mpeg", "wmv", "midi", "mp3", "wav", "wma", "dmg"];

  var UTM = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"];
  var STORE = "transmute-utm";
  var campaign = readCampaign();

  function readCampaign() {
    var found = {};
    try {
      var saved = JSON.parse(sessionStorage.getItem(STORE) || "null");
      if (saved && typeof saved === "object") return saved;
    } catch (e) { /* storage may be blocked; this page's own tags still count */ }
    try {
      var query = new URLSearchParams(location.search);
      UTM.forEach(function (key) { if (query.get(key)) found[key] = query.get(key).slice(0, 150); });
      if (Object.keys(found).length) sessionStorage.setItem(STORE, JSON.stringify(found));
    } catch (e) { /* see above */ }
    return found;
  }

  function pageName() {
    return location.pathname.replace(/^\/+|\/+$/g, "").replace(/\//g, "-") || "home";
  }

  function isCheckout(a) {
    return a.host === "buy.stripe.com";
  }

  function source() {
    return campaign.utm_source || "direct";
  }

  // Stripe drops a client_reference_id with any other character, or over 200 of them.
  function tagCheckout(a) {
    var url = new URL(a.href);
    UTM.forEach(function (key) { if (campaign[key]) url.searchParams.set(key, campaign[key]); });
    url.searchParams.set("client_reference_id",
      ["transmute", pageName(), source()].join("_").replace(/[^A-Za-z0-9_-]+/g, "-").slice(0, 200));
    a.href = url.href;
  }

  function send(name, data) {
    var started = Date.now();
    (function attempt() {
      try {
        if (window.umami && typeof window.umami.track === "function") {
          if (data) window.umami.track(name, data);
          else window.umami.track(name);
          return;
        }
        if (Date.now() - started < 15000) setTimeout(attempt, 500);
      } catch (e) { /* statistics must never break the page */ }
    })();
  }

  function enclosingLink(node) {
    while (node && !(node.tagName && node.tagName.toLowerCase() === "a" && node.href)) node = node.parentNode;
    return node || null;
  }

  function onClick(event) {
    try {
      if (event.type === "auxclick" && event.button !== 1) return;
      var a = enclosingLink(event.target);
      if (!a || typeof a.href !== "string") return;
      if (isCheckout(a)) {
        send("checkout-klik", { product: a.getAttribute("data-product"), source: source(), page: pageName() });
        // Without the query, so the outbound report still counts one link as one link.
        send("Outbound Link: Click", { url: a.href.split("?")[0] });
        return;
      }
      if (a.host && a.host !== location.host) {
        send("Outbound Link: Click", { url: a.href });
        return;
      }
      var url = a.href.split("?")[0];
      if (FILE_EXTENSIONS.indexOf(url.split(".").pop()) !== -1) send("File Download", { url: url });
    } catch (e) { /* see send() */ }
  }

  function onSubmit(event) {
    try {
      var form = event.target;
      if (form && (form.hasAttribute("novalidate") || form.checkValidity())) send("Form: Submission");
    } catch (e) { /* see send() */ }
  }

  // On load and not on click, so a copied link or one opened in a new tab is tagged too.
  try {
    Array.prototype.forEach.call(document.querySelectorAll('a[href^="https://buy.stripe.com/"]'), tagCheckout);
  } catch (e) { /* an untagged link still sells */ }

  document.addEventListener("click", onClick, true);
  document.addEventListener("auxclick", onClick, true);
  document.addEventListener("submit", onSubmit, true);
})();
