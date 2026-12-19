import { defaultUrlTransform, type UrlTransform } from "streamdown";

const GITHUB_IMAGE_HOST = /^(?:github\.com|(?:[a-z0-9-]+\.)*githubusercontent\.com)$/;

function isAllowedImage(src: string) {
  if (/^(?:data:image\/|blob:)/i.test(src)) return true;
  if (src.startsWith("/") && !src.startsWith("//")) return true;
  const url = URL.parse(src);
  return url?.protocol === "https:" && GITHUB_IMAGE_HOST.test(url.hostname);
}

export const markdownUrlTransform: UrlTransform = (url, key, node) => {
  if (key === "src" && node.tagName === "img") return isAllowedImage(url) ? url : null;
  return defaultUrlTransform(url, key, node);
};
