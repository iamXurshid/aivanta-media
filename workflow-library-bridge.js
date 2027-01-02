/* Content Operations Center 2.0 — Media Library & Post Handoff Bridge for workflow.html */
(() => {
  "use strict";
  const CO = window.AIVANTA_CO;
  if (!CO) return;

  function applyMediaToWorkflow(asset) {
    // Store in workflow's localStorage state or display active media banner
    const bannerId = "wfLibraryHandoffBanner";
    let banner = document.getElementById(bannerId);
    const app = document.getElementById("app");
    if (!banner && app) {
      banner = document.createElement("div");
      banner.id = bannerId;
      banner.style.cssText = "padding:10px 14px;margin:10px 0;border-radius:10px;background:rgba(124,92,255,0.16);border:1px solid rgba(167,139,250,0.45);font-size:13px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap";
      app.prepend(banner);
    }
    if (banner) {
      banner.innerHTML = `<span>📎 Media Library asset attached: <b>${CO.esc(asset.title || asset.id)}</b> (${CO.esc(asset.mime_type || asset.media_kind || "media")})</span><a href="/media-library.html" style="color:#c4b5fd;font-size:12px">Open Media Library</a>`;
    }
    window.__AIVANTA_SELECTED_LIBRARY_MEDIA__ = asset;
    window.dispatchEvent(new CustomEvent("aivanta:library-media-selected", { detail: asset }));
  }

  // workflow.js loads the post itself (?post_id=...) and only needs its brand.
  function applyPostHandoff(post) {
    window.__AIVANTA_HANDOFF_POST__ = post;
  }

  async function openLibraryPickerModal() {
    let modal = document.getElementById("wfMediaPickerModal");
    if (!modal) {
      modal = document.createElement("div");
      modal.id = "wfMediaPickerModal";
      modal.style.cssText = "position:fixed;inset:0;z-index:95;background:rgba(4,4,10,0.8);display:flex;align-items:center;justify-content:center;padding:16px";
      modal.innerHTML = `
        <div style="width:100%;max-width:680px;max-height:85vh;overflow:auto;background:#0e1020;border:1px solid rgba(167,139,250,0.4);border-radius:14px;padding:18px;color:#f3f4ff">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
            <h2 style="margin:0;font-size:17px">Pick from Media Library</h2>
            <button type="button" id="wfPickerClose" style="background:#14172b;color:#fff;border:1px solid rgba(167,139,250,0.35);border-radius:8px;padding:5px 10px;cursor:pointer">✕</button>
          </div>
          <div id="wfPickerGrid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:10px">Loading...</div>
        </div>`;
      document.body.appendChild(modal);
      modal.querySelector("#wfPickerClose").onclick = () => { modal.style.display = "none"; };
      document.addEventListener("keydown", event => { if (event.key === "Escape") modal.style.display = "none"; });
    }
    modal.style.display = "flex";
    const grid = modal.querySelector("#wfPickerGrid");
    // Show the library of the brand selected in this workflow.
    const selectedClientId = document.getElementById("client")?.value || "";
    const ctx = selectedClientId ? { clientId: selectedClientId } : await CO.resolveClientContext();
    if (!ctx.clientId) {
      grid.innerHTML = '<div style="color:#9ca3c7;font-size:13px">Select a workspace first.</div>';
      return;
    }
    try {
      const data = await CO.apiRequest(`/.netlify/functions/media-library?client_id=${encodeURIComponent(ctx.clientId)}`);
      // A post can only carry an image or a video.
      const assets = (data.assets || []).filter(a => /^(image|video)\//.test(String(a.mime_type || "")));
      if (!assets.length) {
        grid.innerHTML = '<div style="color:#9ca3c7;font-size:13px">No assets in Media Library yet.</div>';
        return;
      }
      grid.innerHTML = assets.slice(0, 24).map(a => `
        <button type="button" data-pick-asset="${CO.esc(a.id)}" ${a.file_missing ? "disabled" : ""} style="text-align:left;background:#14172b;border:1px solid rgba(167,139,250,0.25);border-radius:10px;padding:8px;color:#f3f4ff;cursor:pointer">
          <div style="height:90px;background:#07070f;border-radius:6px;display:flex;align-items:center;justify-content:center;overflow:hidden;margin-bottom:6px">
            ${a.preview_url && String(a.mime_type || "").startsWith("video/") ? `<video src="${CO.esc(a.preview_url)}" muted playsinline preload="metadata" style="width:100%;height:100%;object-fit:cover"></video>` : a.preview_url && !String(a.mime_type || "").startsWith("audio/") ? `<img src="${CO.esc(a.preview_url)}" alt="" style="width:100%;height:100%;object-fit:cover">` : a.file_missing ? '<small style="padding:6px;text-align:center">File is missing. Upload it again.</small>' : "📎"}
          </div>
          <div style="font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${CO.esc(a.title)}</div>
        </button>`).join("");
      grid.querySelectorAll("[data-pick-asset]").forEach(btn => {
        btn.onclick = async () => {
          const asset = assets.find(x => x.id === btn.getAttribute("data-pick-asset"));
          if (!asset) return;
          await CO.apiRequest("/.netlify/functions/media-library", {
            method: "POST",
            body: JSON.stringify({ client_id: ctx.clientId, action: "update_meta", asset_id: asset.id, mark_used: true })
          }).catch(() => null);
          applyMediaToWorkflow(asset);
          modal.style.display = "none";
        };
      });
    } catch (err) {
      grid.innerHTML = `<div style="color:#fda4af">${CO.esc(err.message)}</div>`;
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    // Inject "Pick from Media Library" button in workflow header meta bar
    const metaBar = document.querySelector(".wf-meta-bar");
    if (metaBar && !document.getElementById("wfPickLibraryBtn")) {
      const btn = document.createElement("button");
      btn.id = "wfPickLibraryBtn";
      btn.type = "button";
      btn.className = "wf-btn";
      btn.textContent = "Pick from Media Library";
      btn.onclick = openLibraryPickerModal;
      metaBar.prepend(btn);
    }

    // Consume handoffs from Media Library / Content Manager / Calendar
    try {
      const rawMedia = sessionStorage.getItem("aivanta_workflow_handoff_media");
      if (rawMedia) {
        applyMediaToWorkflow(JSON.parse(rawMedia));
        sessionStorage.removeItem("aivanta_workflow_handoff_media");
      }
      const rawPost = sessionStorage.getItem("aivanta_workflow_handoff_post");
      if (rawPost) {
        applyPostHandoff(JSON.parse(rawPost));
        sessionStorage.removeItem("aivanta_workflow_handoff_post");
      }
    } catch {}
  });
})();
