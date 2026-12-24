import test from "node:test";
import assert from "node:assert/strict";
import {
  canonicalizeArticleUrl, normalizeArticleTitle, articleSlug,
  createArticleIdentityIndex, isDuplicateArticle, addArticleToIdentityIndex
} from "./newsroom-dedupe.mjs";

test("canonical URL removes fragments and known tracking parameters only", () => {
  assert.equal(
    canonicalizeArticleUrl("https://WWW.Example.com/story/?utm_source=x&id=7#top"),
    "https://example.com/story?id=7"
  );
  assert.equal(
    canonicalizeArticleUrl("https://example.com/story?id=7&edition=uk"),
    "https://example.com/story?edition=uk&id=7"
  );
  assert.equal(canonicalizeArticleUrl("javascript:alert(1)"), "");
});

test("title normalization handles markup, entities, Unicode and punctuation", () => {
  assert.equal(normalizeArticleTitle("<b>AI&nbsp;Update</b>: What’s New!"), "ai update what's new");
});

test("slug generation stays compatible with existing ASCII slug format", () => {
  assert.equal(articleSlug("New AI: Launch & Growth"), "new-ai-launch-growth");
});

test("duplicate index detects canonical source URL, normalized title and slug", () => {
  const index = createArticleIdentityIndex([{
    slug: "ai-market-update", title: "AI Market: Update",
    source_urls: ["https://www.example.com/news?utm_medium=rss"]
  }]);
  assert.equal(isDuplicateArticle({
    title: "Another title", source_urls: ["https://example.com/news#latest"]
  }, index), true);
  assert.equal(isDuplicateArticle({ title: " ai market update " }, index), true);
  assert.equal(isDuplicateArticle({ slug: "ai-market-update", title: "Different" }, index), true);
  assert.equal(isDuplicateArticle({
    title: "Different story", slug: "different-story",
    source_urls: ["https://example.com/other?id=2"]
  }, index), false);
});

test("newly accepted articles are added to the in-run identity index", () => {
  const index = createArticleIdentityIndex();
  const article = { title: "Fresh Story", slug: "fresh-story", source_urls: ["https://example.com/fresh"] };
  addArticleToIdentityIndex(article, index);
  assert.equal(isDuplicateArticle(article, index), true);
});
