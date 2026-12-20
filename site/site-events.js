// Outbound-link, file-download and form-submission events for the self-hosted
// Umami (stats.mahoje.dk). Umami has no queue before its script has loaded, so
// every call goes through send(), which waits up to 15 s for window.umami and
// never throws. The names and prop keys are the ones the previous statistics script
// used, because that history is imported under the same names:
//   "Outbound Link: Click" {url}   a link to another host
//   "File Download" {url}          a link to a file type below (query removed)
//   "Form: Submission"             a valid form being submitted
(function () {
  "use strict";

  var FILE_EXTENSIONS = ["pdf", "xlsx", "docx", "txt", "rtf", "csv", "exe", "key", "pps", "ppt", "pptx", "7z", "pkg",
    "rar", "gz", "zip", "avi", "mov", "mp4", "mpeg", "wmv", "midi", "mp3", "wav", "wma", "dmg"];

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

  document.addEventListener("click", onClick, true);
  document.addEventListener("auxclick", onClick, true);
  document.addEventListener("submit", onSubmit, true);
})();
