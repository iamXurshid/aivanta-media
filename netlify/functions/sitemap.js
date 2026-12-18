// Product sitemap: the public site is the AIVANTA Marketing OS landing page.
// Editorial/news routes are intentionally excluded while the newsroom is paused.
exports.handler = async function(event) {
  const host = event.headers?.host || event.headers?.Host || "";
  if (!host || !/^[a-z0-9.-]+(?::\\d+)?$/i.test(host)) return { statusCode: 400, body: "Invalid host" };
  const origin = "https://" + host;
  const xml = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n" +
    "<urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\">" +
    "<url><loc>" + origin + "/</loc></url>" +
    "<url><loc>" + origin + "/brand-strategy.html</loc></url>" +\n    "<url><loc>" + origin + "/marketing-connections.html</loc></url>" +
    "<url><loc>" + origin + "/marketing-studio.html</loc></url>" +
    "</urlset>";
  return {
    statusCode: 200,
    headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff" },
    body: xml
  };
};
