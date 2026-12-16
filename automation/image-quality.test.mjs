import test from "node:test";
import assert from "node:assert/strict";
import { isUsableArticleImage, chooseArticleImage } from "./image-quality.mjs";

test("rejects Google News and generic placeholder images", () => {
  assert.equal(isUsableArticleImage("https://example.com/google-news-logo.png"), false);
  assert.equal(isUsableArticleImage("https://example.com/assets/placeholder.jpg"), false);
  assert.equal(isUsableArticleImage("https://example.com/favicon.ico"), false);
});

test("accepts plausible editorial image URLs", () => {
  assert.equal(isUsableArticleImage("https://cdn.example.com/photos/company-factory.webp"), true);
  assert.equal(isUsableArticleImage("https://images.example.com/abc123?width=1200"), true);
});

test("uses discovered source image when primary image is a placeholder", () => {
  assert.equal(
    chooseArticleImage("https://example.com/google-news-logo.png", "https://cdn.example.com/article-photo.jpg"),
    "https://cdn.example.com/article-photo.jpg"
  );
});

test("returns null when neither image is usable", () => {
  assert.equal(chooseArticleImage("https://example.com/favicon.ico", null), null);
});
