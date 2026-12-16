import test from "node:test";
import assert from "node:assert/strict";
import {
  canonicalizeSourceUrl,
  normalizeStoryTitle,
  buildKnownStoryIndex,
  isKnownStory,
  rememberStory,
} from "./news-dedupe.mjs";

test("canonicalizes URLs and removes tracking parameters", () => {
  assert.equal(
    canonicalizeSourceUrl("https://www.Example.com/story/?utm_source=newsletter&b=2&a=1#top"),
    "https://example.com/story?a=1&b=2"
  );
});

test("rejects invalid and non-http source URLs", () => {
  assert.equal(canonicalizeSourceUrl("javascript:alert(1)"), null);
  assert.equal(canonicalizeSourceUrl("not a url"), null);
});

test("normalizes titles consistently", () => {
  assert.equal(normalizeStoryTitle("AI: A $5B Deal!"), "ai a 5b deal");
});

test("detects an existing story by canonical source URL or normalized title", () => {
  const index = buildKnownStoryIndex([{
    slug: "old-story",
    title: "Major AI deal announced",
    source_urls: ["https://www.example.com/news?id=2&utm_medium=rss"],
  }]);
  assert.equal(isKnownStory({ title: "A different headline", link: "https://example.com/news?id=2" }, index), true);
  assert.equal(isKnownStory({ title: "MAJOR AI deal announced!", link: "https://other.example/new" }, index), true);
});

test("remembers candidates to prevent duplicates within the same RSS batch", () => {
  const index = buildKnownStoryIndex([]);
  const item = { title: "Fresh report", link: "https://example.com/a?utm_source=rss" };
  assert.equal(isKnownStory(item, index), false);
  rememberStory(item, index);
  assert.equal(isKnownStory({ title: "Fresh report", link: "https://example.com/a" }, index), true);
});
