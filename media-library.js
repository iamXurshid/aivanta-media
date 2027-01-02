(() => {
  "use strict";
  const CO = window.AIVANTA_CO;
  const $ = id => document.getElementById(id);

  const state = {
    clientId: "",
    assets: [],
    folders: [],
    selectedIds: new Set(),
    viewMode: "grid",
    folderId: "",
    tag: "",
    favOnly: false,
    recentOnly: false,
    activeAsset: null,
    visibleCount: 48
  };
  // Perf: render media cards in pages ("Load more" button + infinite scroll)
  // instead of building the whole library DOM and loading every preview at once.
  const PAGE_SIZE = 48;
  let loadSeq = 0;
  let moreObserver = null;

  function renderSkeleton() {
    $("mlContainer").innerHTML = '<div class="co-skeleton-grid">' +
      Array.from({ length: 6 }, () => '<div class="co-skeleton"></div>').join("") +
      "</div>";
  }

  function renderFolders() {
    const list = $("mlFolderList");
    const items = [
      { id: "", name: "All files" },
      { id: "unfiled", name: "Unfiled" },
      ...state.folders
    ];
    list.innerHTML = items.map(f => `
      <button type="button" class="co-folder-btn ${state.folderId === f.id ? "is-active" : ""}" data-folder="${CO.esc(f.id)}">
        <span>📁 ${CO.esc(f.name)}</span>
        ${f.id && f.id !== "unfiled" ? `<span data-del-folder="${CO.esc(f.id)}" title="Delete folder" style="opacity:0.65">✕</span>` : ""}
      </button>
    `).join("");

    list.querySelectorAll("[data-folder]").forEach(btn => {
      btn.addEventListener("click", async e => {
        const delId = e.target?.getAttribute?.("data-del-folder");
        if (delId) {
          e.stopPropagation();
          const ok = await CO.confirmAction("Delete folder?", "Assets inside will remain in Media Library as Unfiled.", "Delete folder");
          if (!ok) return;
          await CO.apiRequest("/.netlify/functions/media-library", {
            method: "POST",
            body: JSON.stringify({ client_id: state.clientId, action: "delete_folder", folder_id: delId })
          });
          if (state.folderId === delId) state.folderId = "";
          loadLibrary();
          return;
        }
        state.folderId = btn.getAttribute("data-folder") || "";
        loadLibrary();
      });
    });

    // Tags cloud
    const tagSet = new Set();
    state.assets.forEach(a => (a.tags || []).forEach(t => tagSet.add(t)));
    const cloud = $("mlTagCloud");
    cloud.innerHTML = tagSet.size
      ? [...tagSet].slice(0, 20).map(t => `<button type="button" class="co-btn co-btn-sm ${state.tag === t ? "is-active" : ""}" data-tag="${CO.esc(t)}">#${CO.esc(t)}</button>`).join("")
      : '<span style="font-size:12px;color:var(--co-muted)">No tags yet</span>';
    cloud.querySelectorAll("[data-tag]").forEach(b => {
      b.onclick = () => {
        const t = b.getAttribute("data-tag");
        state.tag = state.tag === t ? "" : t;
        loadLibrary();
      };
    });
  }

  function syncBulkBar() {
    const count = state.selectedIds.size;
    $("mlSelectedCount").textContent = `${count} selected`;
    $("mlBulkBar").classList.toggle("is-visible", count > 0);
  }

  function renderAssets() {
    const container = $("mlContainer");
    if (!state.assets.length) {
      container.innerHTML = `
        <div class="co-empty">
          <h3>No media files found</h3>
          <p>Upload images, videos, or audio files, or generate assets in Creative Studio / Workflow.</p>
        </div>`;
      return;
    }

    const visibleAssets = state.assets.slice(0, state.visibleCount);
    const remaining = state.assets.length - visibleAssets.length;
    container.innerHTML = `<div class="co-media-grid ${state.viewMode === "list" ? "is-list" : ""}">${visibleAssets.map(a => {
      const checked = state.selectedIds.has(a.id);
      const isVid = String(a.mime_type || "").startsWith("video/") || a.media_kind.includes("video");
      const isAud = String(a.mime_type || "").startsWith("audio/") || a.media_kind === "audio";
      const thumbHtml = a.preview_url && !isAud
        ? (isVid ? `<video src="${CO.esc(a.preview_url)}" muted playsinline preload="metadata" width="320" height="200"></video>` : `<img src="${CO.esc(a.preview_url)}" alt="${CO.esc(a.title)}" loading="lazy" decoding="async" width="320" height="200">`)
        : a.file_missing
          ? `<div class="co-media-missing" role="note"><span aria-hidden="true">⚠️</span><small>File is missing. Upload it again.</small></div>`
          : `<div style="font-size:28px">${isAud ? "🎵" : isVid ? "🎬" : "🖼️"}</div>`;
      const dims = a.width && a.height ? `${a.width}×${a.height}` : "";
      const dur = a.duration_seconds ? CO.formatDuration(a.duration_seconds) : "";
      return `
        <article class="co-media-card ${checked ? "is-selected" : ""}" data-asset-id="${CO.esc(a.id)}">
          <div class="co-media-thumb" data-open-preview="${CO.esc(a.id)}">
            ${thumbHtml}
            <input type="checkbox" class="co-media-check" data-select-id="${CO.esc(a.id)}" ${checked ? "checked" : ""} aria-label="${CO.esc(CO.t("Select {title}", { title: a.title }))}">
            <button type="button" class="co-media-fav ${a.is_favorite ? "is-fav" : ""}" data-fav-id="${CO.esc(a.id)}" title="Favorite">★</button>
          </div>
          <div class="co-media-body">
            <div class="co-media-title" title="${CO.esc(a.title)}">${CO.esc(a.title)}</div>
            <div class="co-media-meta">
              <span class="co-plat">${CO.esc(a.media_kind.replace("_", " "))}</span>
              <span>${CO.formatBytes(a.file_size_bytes)}</span>
              ${dims ? `<span>${dims}</span>` : ""}
              ${dur ? `<span>⏱ ${dur}</span>` : ""}
              <span>${String(a.created_at || "").slice(0, 10)}</span>
            </div>
            <div class="co-media-actions">
              <button type="button" class="co-btn co-btn-sm" data-open-preview="${CO.esc(a.id)}">Preview</button>
              <button type="button" class="co-btn co-btn-sm co-btn-primary" data-reuse-create="${CO.esc(a.id)}">Use in Create</button>
              <button type="button" class="co-btn co-btn-sm" data-reuse-edit="${CO.esc(a.id)}">Edit</button>
            </div>
          </div>
        </article>`;
    }).join("")}</div>` +
      (remaining > 0 ? `<div id="mlLoadMoreWrap" style="text-align:center;margin-top:14px"><button type="button" class="co-btn" id="mlLoadMoreBtn">Load more (${remaining} remaining)</button></div>` : "");

    const moreBtn = $("mlLoadMoreBtn");
    if (moreBtn) {
      moreBtn.onclick = () => showMore();
      if (moreObserver) moreObserver.disconnect();
      if ("IntersectionObserver" in window) {
        moreObserver = new IntersectionObserver(entries => {
          if (entries.some(en => en.isIntersecting) && $("mlLoadMoreBtn")) showMore();
        }, { rootMargin: "400px 0px" });
        moreObserver.observe(moreBtn);
      }
    } else if (moreObserver) {
      moreObserver.disconnect();
      moreObserver = null;
    }

    container.querySelectorAll("[data-select-id]").forEach(cb => {
      cb.addEventListener("click", e => e.stopPropagation());
      cb.addEventListener("change", () => {
        const id = cb.getAttribute("data-select-id");
        if (cb.checked) state.selectedIds.add(id); else state.selectedIds.delete(id);
        cb.closest(".co-media-card")?.classList.toggle("is-selected", cb.checked);
        syncBulkBar();
      });
    });

    container.querySelectorAll("[data-fav-id]").forEach(btn => {
      btn.addEventListener("click", async e => {
        e.stopPropagation();
        const id = btn.getAttribute("data-fav-id");
        const asset = state.assets.find(x => x.id === id);
        if (!asset) return;
        const nextFav = !asset.is_favorite;
        await CO.apiRequest("/.netlify/functions/media-library", {
          method: "POST",
          body: JSON.stringify({ client_id: state.clientId, action: "update_meta", asset_id: id, is_favorite: nextFav })
        });
        asset.is_favorite = nextFav;
        renderAssets();
      });
    });

    container.querySelectorAll("[data-open-preview]").forEach(el => {
      el.addEventListener("click", () => {
        const asset = state.assets.find(x => x.id === el.getAttribute("data-open-preview"));
        if (asset) openPreview(asset);
      });
    });

    container.querySelectorAll("[data-reuse-create]").forEach(btn => {
      btn.addEventListener("click", () => reuseAsset(btn.getAttribute("data-reuse-create"), "create"));
    });
    container.querySelectorAll("[data-reuse-edit]").forEach(btn => {
      btn.addEventListener("click", () => reuseAsset(btn.getAttribute("data-reuse-edit"), "edit"));
    });
  }

  function showMore() {
    if (state.visibleCount >= state.assets.length) return;
    state.visibleCount += PAGE_SIZE;
    renderAssets();
  }

  async function reuseAsset(assetId, step) {
    const asset = state.assets.find(x => x.id === assetId);
    if (!asset) return;
    await CO.apiRequest("/.netlify/functions/media-library", {
      method: "POST",
      body: JSON.stringify({ client_id: state.clientId, action: "update_meta", asset_id: asset.id, mark_used: true })
    }).catch(() => null);
    CO.handoffMediaToWorkflow(asset, step);
  }

  function openPreview(asset) {
    state.activeAsset = asset;
    $("mlPreviewTitle").textContent = asset.title || "Media Preview";
    const isVid = String(asset.mime_type || "").startsWith("video/") || asset.media_kind.includes("video");
    const isAud = String(asset.mime_type || "").startsWith("audio/") || asset.media_kind === "audio";
    const box = $("mlPreviewMedia");
    if (asset.preview_url) {
      if (isVid) box.innerHTML = `<video src="${CO.esc(asset.preview_url)}" controls style="max-width:100%;max-height:360px"></video>`;
      else if (isAud) box.innerHTML = `<audio src="${CO.esc(asset.preview_url)}" controls style="width:90%"></audio>`;
      else box.innerHTML = `<img src="${CO.esc(asset.preview_url)}" alt="${CO.esc(asset.title)}" style="max-width:100%;max-height:360px;object-fit:contain">`;
    } else {
      box.innerHTML = '<div style="color:var(--co-muted);padding:32px">' + (asset.file_missing ? "File is missing. Upload it again." : "No preview available") + '</div>';
    }
    $("mlPreviewMeta").innerHTML = `
      <span class="co-plat">${CO.esc(asset.media_kind.replace("_", " "))}</span>
      <span><span>File type</span>: ${CO.esc(asset.mime_type || "—")}</span>
      <span><span>Size</span>: ${CO.formatBytes(asset.file_size_bytes)}</span>
      <span><span>Dimensions</span>: ${asset.width && asset.height ? asset.width + "×" + asset.height : "—"}</span>
      <span><span>Duration</span>: ${asset.duration_seconds ? CO.formatDuration(asset.duration_seconds) : "—"}</span>
      <span><span>Uploaded</span>: ${String(asset.created_at || "").slice(0, 10)}</span>
    `;
    $("mlRenameInput").value = asset.title || "";
    $("mlTagsInput").value = (asset.tags || []).join(", ");
    $("mlFolderSelect").innerHTML = '<option value="">Unfiled</option>' +
      state.folders.map(f => `<option value="${CO.esc(f.id)}" ${asset.folder_id === f.id ? "selected" : ""}>${CO.esc(f.name)}</option>`).join("");
    $("mlPreviewModal").classList.add("is-open");
    const panel = $("mlPreviewModal").querySelector?.(".co-modal");
    if (panel) panel.scrollTop = 0;
  }

  async function loadLibrary() {
    if (!state.clientId) {
      CO.showBanner($("mlBanner"), "Sign in and select a workspace to manage your Media Library.", "info");
      return;
    }
    const seq = ++loadSeq;
    renderSkeleton();
    try {
      const qs = new URLSearchParams({
        client_id: state.clientId,
        q: $("mlSearch").value.trim(),
        type: $("mlTypeFilter").value,
        folder_id: state.folderId,
        tag: state.tag,
        favorite: state.favOnly ? "true" : "",
        recent: state.recentOnly ? "true" : "",
        date_from: $("mlDateFrom").value,
        date_to: $("mlDateTo").value
      });
      const data = await CO.apiRequest("/.netlify/functions/media-library?" + qs.toString());
      if (seq !== loadSeq) return; // ignore stale responses (e.g. fast typing in search)
      state.assets = data.assets || [];
      state.visibleCount = PAGE_SIZE;
      state.folders = data.folders || [];
      $("mlTotalCount").textContent = String(data.summary?.total_assets ?? state.assets.length);
      $("mlFilteredCount").textContent = String(data.summary?.filtered_count ?? state.assets.length);
      $("mlTotalBytes").textContent = CO.formatBytes(data.summary?.total_bytes ?? 0);
      $("mlFolderCount").textContent = String(state.folders.length);
      renderFolders();
      renderAssets();
      syncBulkBar();
    } catch (err) {
      if (seq !== loadSeq) return;
      CO.showBanner($("mlBanner"), err.message, "error");
      $("mlContainer").innerHTML = '<div class="co-empty"><h3>Could not load the Media Library</h3><p>' + CO.esc(err.message) + '</p><button type="button" class="co-btn co-btn-sm" id="mlRetryBtn">Retry</button></div>';
      const retry = $("mlRetryBtn");
      if (retry) retry.onclick = () => loadLibrary();
    }
  }

  function extractMediaMeta(file) {
    return new Promise(resolve => {
      if (file.type.startsWith("image/")) {
        const img = new Image();
        const url = URL.createObjectURL(file);
        img.onload = () => { URL.revokeObjectURL(url); resolve({ width: img.naturalWidth, height: img.naturalHeight, duration: null }); };
        img.onerror = () => { URL.revokeObjectURL(url); resolve({ width: null, height: null, duration: null }); };
        img.src = url;
      } else if (file.type.startsWith("video/") || file.type.startsWith("audio/")) {
        const el = document.createElement(file.type.startsWith("video/") ? "video" : "audio");
        const url = URL.createObjectURL(file);
        el.preload = "metadata";
        el.onloadedmetadata = () => {
          URL.revokeObjectURL(url);
          resolve({ width: el.videoWidth || null, height: el.videoHeight || null, duration: Number.isFinite(el.duration) ? Number(el.duration.toFixed(2)) : null });
        };
        el.onerror = () => { URL.revokeObjectURL(url); resolve({ width: null, height: null, duration: null }); };
        el.src = url;
      } else {
        resolve({ width: null, height: null, duration: null });
      }
    });
  }

  async function handleUpload(files) {
    if (!files?.length || !state.clientId) return;
    const sb = CO.getSupabaseClient();
    if (!sb) {
      CO.showBanner($("mlBanner"), "Media storage is not configured. No upload record was created.", "error");
      return;
    }
    CO.showBanner($("mlBanner"), `Uploading ${files.length} file(s)...`, "info");
    let uploaded = 0, waiting = 0;
    for (const file of files) {
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
      const storagePath = `${state.clientId}/uploads/${Date.now()}-${safeName}`;
      const meta = await extractMediaMeta(file);
      if (sb) {
        const { error } = await sb.storage.from("aivanta-creative-assets").upload(storagePath, file, { contentType: file.type, upsert: false });
        if (error) {
          CO.showBanner($("mlBanner"), CO.t("Could not upload {name}.", { name: file.name }) + " " + CO.t(error.message), "error");
          continue;
        }
      }
      const registered = await CO.apiRequest("/.netlify/functions/media-library", {
        method: "POST",
        body: JSON.stringify({
          client_id: state.clientId,
          action: "register_upload",
          storage_path: storagePath,
          title: file.name,
          mime_type: file.type,
          file_size_bytes: file.size,
          width: meta.width,
          height: meta.height,
          duration_seconds: meta.duration,
          folder_id: state.folderId && state.folderId !== "unfiled" ? state.folderId : null
        })
      });
      uploaded++;
      if (registered?.asset?.status === "review") waiting++;
    }
    CO.showBanner($("mlBanner"), waiting
      ? CO.t("Uploaded {n} file(s). Approve them before using them in a post.", { n: uploaded })
      : `Uploaded ${uploaded} file(s) successfully.`, "success");
    loadLibrary();
  }

  async function init() {
    const ctx = await CO.resolveClientContext();
    state.clientId = ctx.clientId;

    $("mlFileInput").addEventListener("change", e => handleUpload(e.target.files));
    let searchTimer = null;
    $("mlSearch").addEventListener("input", () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => loadLibrary(), 250);
    });
    $("mlTypeFilter").addEventListener("change", () => loadLibrary());
    $("mlDateFrom").addEventListener("change", () => loadLibrary());
    $("mlDateTo").addEventListener("change", () => loadLibrary());

    $("mlFavFilterBtn").onclick = () => {
      state.favOnly = !state.favOnly;
      $("mlFavFilterBtn").classList.toggle("is-active", state.favOnly);
      loadLibrary();
    };
    $("mlRecentFilterBtn").onclick = () => {
      state.recentOnly = !state.recentOnly;
      $("mlRecentFilterBtn").classList.toggle("is-active", state.recentOnly);
      loadLibrary();
    };
    $("mlGridBtn").onclick = () => {
      state.viewMode = "grid";
      $("mlGridBtn").classList.add("is-active");
      $("mlListBtn").classList.remove("is-active");
      renderAssets();
    };
    $("mlListBtn").onclick = () => {
      state.viewMode = "list";
      $("mlListBtn").classList.add("is-active");
      $("mlGridBtn").classList.remove("is-active");
      renderAssets();
    };

    const newFolderModal = $("mlNewFolderModal");
    const newFolderInput = $("mlNewFolderName");
    const newFolderError = $("mlNewFolderError");
    const closeNewFolder = () => {
      newFolderModal.classList.remove("is-open");
      newFolderModal.setAttribute("aria-hidden", "true");
      $("mlNewFolderCreate").disabled = false;
      $("mlNewFolderCreate").textContent = "Create folder";
      $("mlNewFolderBtn").focus();
    };
    const openNewFolder = () => {
      newFolderError.textContent = "";
      newFolderError.style.display = "none";
      newFolderInput.value = "";
      newFolderModal.classList.add("is-open");
      newFolderModal.setAttribute("aria-hidden", "false");
      newFolderInput.focus();
    };
    $("mlNewFolderBtn").onclick = openNewFolder;
    $("mlNewFolderClose").onclick = closeNewFolder;
    $("mlNewFolderCancel").onclick = closeNewFolder;
    newFolderModal.addEventListener("click", event => {
      if (event.target === newFolderModal) closeNewFolder();
    });
    $("mlNewFolderForm").onsubmit = async event => {
      event.preventDefault();
      const name = newFolderInput.value.trim();
      if (!name) {
        newFolderError.textContent = "Enter a folder name.";
        newFolderError.style.display = "block";
        newFolderInput.focus();
        return;
      }
      const createButton = $("mlNewFolderCreate");
      createButton.disabled = true;
      createButton.textContent = "Creating…";
      newFolderError.textContent = "";
      newFolderError.style.display = "none";
      try {
        await CO.apiRequest("/.netlify/functions/media-library", {
          method: "POST",
          body: JSON.stringify({ client_id: state.clientId, action: "create_folder", name })
        });
        closeNewFolder();
        CO.showBanner($("mlBanner"), "Folder created.", "success");
        await loadLibrary();
      } catch (error) {
        newFolderError.textContent = error?.message || "Could not create folder. Please try again.";
        newFolderError.style.display = "block";
        createButton.disabled = false;
        createButton.textContent = "Create folder";
      }
    };

    $("mlSelectAllBtn").onclick = () => {
      state.assets.forEach(a => state.selectedIds.add(a.id));
      renderAssets();
      syncBulkBar();
    };
    $("mlClearSelBtn").onclick = () => {
      state.selectedIds.clear();
      renderAssets();
      syncBulkBar();
    };
    $("mlBulkDeleteBtn").onclick = async () => {
      const ids = [...state.selectedIds];
      const ok = await CO.confirmAction("Delete selected media?", `This will permanently delete ${ids.length} asset(s).`, "Delete all");
      if (!ok) return;
      await CO.apiRequest("/.netlify/functions/media-library", {
        method: "POST",
        body: JSON.stringify({ client_id: state.clientId, action: "bulk_delete", asset_ids: ids })
      });
      state.selectedIds.clear();
      CO.showBanner($("mlBanner"), `Deleted ${ids.length} asset(s).`, "success");
      loadLibrary();
    };
    $("mlBulkDownloadBtn").onclick = async () => {
      const ids = [...state.selectedIds];
      const res = await CO.apiRequest("/.netlify/functions/media-library", {
        method: "POST",
        body: JSON.stringify({ client_id: state.clientId, action: "bulk_download", asset_ids: ids })
      });
      (res.downloads || []).forEach(d => window.open(d.url, "_blank", "noopener"));
      CO.showBanner($("mlBanner"), `Prepared ${(res.downloads || []).length} download link(s).`, "success");
    };

    // Preview modal actions
    const closePreview = () => {
      $("mlPreviewModal").classList.remove("is-open");
      // Stop playback when the preview is dismissed.
      $("mlPreviewMedia").querySelectorAll("video, audio").forEach(media => {
        media.pause();
        media.removeAttribute("src");
        media.load();
      });
    };
    $("mlPreviewClose").onclick = closePreview;
    document.addEventListener("keydown", event => {
      if (event.key !== "Escape") return;
      if (newFolderModal.classList.contains("is-open")) closeNewFolder();
      else if ($("mlPreviewModal").classList.contains("is-open")) closePreview();
    });
    $("mlUseCreateBtn").onclick = () => state.activeAsset && reuseAsset(state.activeAsset.id, "create");
    $("mlUseEditBtn").onclick = () => state.activeAsset && reuseAsset(state.activeAsset.id, "edit");
    $("mlDuplicateBtn").onclick = async () => {
      if (!state.activeAsset) return;
      await CO.apiRequest("/.netlify/functions/media-library", {
        method: "POST",
        body: JSON.stringify({ client_id: state.clientId, action: "duplicate", asset_id: state.activeAsset.id })
      });
      $("mlPreviewModal").classList.remove("is-open");
      CO.showBanner($("mlBanner"), "Asset duplicated.", "success");
      loadLibrary();
    };
    $("mlDownloadBtn").onclick = async () => {
      if (!state.activeAsset) return;
      const res = await CO.apiRequest("/.netlify/functions/media-library", {
        method: "POST",
        body: JSON.stringify({ client_id: state.clientId, action: "bulk_download", asset_ids: [state.activeAsset.id] })
      });
      if (res.downloads?.[0]?.url) window.open(res.downloads[0].url, "_blank", "noopener");
    };
    $("mlDeleteOneBtn").onclick = async () => {
      if (!state.activeAsset) return;
      const ok = await CO.confirmAction("Delete asset?", CO.t("Permanently delete “{name}”?", { name: state.activeAsset.title }), "Delete");
      if (!ok) return;
      await CO.apiRequest("/.netlify/functions/media-library", {
        method: "POST",
        body: JSON.stringify({ client_id: state.clientId, action: "delete", asset_id: state.activeAsset.id })
      });
      $("mlPreviewModal").classList.remove("is-open");
      CO.showBanner($("mlBanner"), "Asset deleted.", "success");
      loadLibrary();
    };
    $("mlSaveMetaBtn").onclick = async () => {
      if (!state.activeAsset) return;
      const newTitle = $("mlRenameInput").value.trim();
      const folderId = $("mlFolderSelect").value || null;
      const tags = $("mlTagsInput").value.split(",").map(s => s.trim()).filter(Boolean);
      if (newTitle && newTitle !== state.activeAsset.title) {
        await CO.apiRequest("/.netlify/functions/media-library", {
          method: "POST",
          body: JSON.stringify({ client_id: state.clientId, action: "rename", asset_id: state.activeAsset.id, title: newTitle })
        });
      }
      await CO.apiRequest("/.netlify/functions/media-library", {
        method: "POST",
        body: JSON.stringify({ client_id: state.clientId, action: "update_meta", asset_id: state.activeAsset.id, folder_id: folderId, tags })
      });
      $("mlPreviewModal").classList.remove("is-open");
      CO.showBanner($("mlBanner"), "Asset updated.", "success");
      loadLibrary();
    };

    loadLibrary();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
