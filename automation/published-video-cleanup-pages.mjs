export async function* iteratePublishedVideoPages(request, cutoff, pageSize = 500) {
  if (typeof request !== "function") throw new TypeError("A Supabase request function is required.");
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 1000) {
    throw new RangeError("Published video page size must be between 1 and 1000.");
  }
  const base = "video_publications?platform=eq.youtube&status=eq.published&published_at=lte." +
    encodeURIComponent(cutoff) +
    "&select=job_id,published_at,external_id,permalink&order=published_at.asc,id.asc";
  for (let offset = 0; ; offset += pageSize) {
    const page = await request(base + "&limit=" + pageSize + "&offset=" + offset);
    if (!Array.isArray(page)) throw new Error("Published video page response must be an array.");
    for (const publication of page) yield publication;
    if (page.length < pageSize) break;
  }
}
