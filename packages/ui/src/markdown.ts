import DOMPurify from "dompurify";
import { marked } from "marked";
import { safeHttpsUrl } from "./utils";

let hookRegistered = false;

function ensurePurifyHook() {
  if (hookRegistered) return;
  hookRegistered = true;
  DOMPurify.addHook("afterSanitizeAttributes", (node) => {
    if (node.tagName === "A") {
      const rawHref = node.getAttribute("href") ?? "";
      const safe = safeHttpsUrl(rawHref);
      if (safe) {
        node.setAttribute("href", safe);
        node.setAttribute("target", "_blank");
        node.setAttribute("rel", "noopener noreferrer");
      } else {
        node.removeAttribute("href");
        node.removeAttribute("target");
        node.removeAttribute("rel");
      }
    }
  });
}

/** Renders Markdown release notes to strictly XSS-sanitized HTML allowing only https:// links. */
export function renderSafeMarkdown(md: string): string {
  if (!md.trim()) return "";
  ensurePurifyHook();
  const rawHtml = marked.parse(md, { async: false, gfm: true, breaks: true }) as string;
  return DOMPurify.sanitize(rawHtml, {
    ALLOWED_TAGS: [
      "p",
      "br",
      "strong",
      "em",
      "code",
      "pre",
      "blockquote",
      "ul",
      "ol",
      "li",
      "h1",
      "h2",
      "h3",
      "h4",
      "a",
      "hr",
    ],
    ALLOWED_ATTR: ["href", "target", "rel"],
  });
}
