// Newsroom endpoint paused while AIVANTA focuses on the AI Marketing OS.
// The implementation can be restored when the editorial product is resumed.
exports.handler = async function() {
  return {
    statusCode: 410,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    body: JSON.stringify({ error: "This endpoint is currently unavailable. AIVANTA is focused on marketing automation." })
  };
};
