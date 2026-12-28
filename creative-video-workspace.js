(function () {
  function tr(key, vars) {
    return window.AIVANTA_I18N ? window.AIVANTA_I18N.t(key, vars) : key;
  }

  document.addEventListener("DOMContentLoaded", function () {
    const stage = document.getElementById("av-video-stage");
    const ratioSel = document.getElementById("av-video-ratio");
    const trimIn = document.getElementById("av-video-trim-in");
    const trimOut = document.getElementById("av-video-trim-out");
    const subInput = document.getElementById("av-video-subtitle");
    const subLang = document.getElementById("av-video-sub-lang");
    const subPreview = document.getElementById("av-video-sub-preview");
    const durBadge = document.getElementById("av-video-duration-badge");
    const queueBtn = document.getElementById("av-video-queue-btn");
    const queueStatus = document.getElementById("av-video-queue-status");
    if (!stage || !ratioSel) return;

    let userEditedSubtitle = false;
    const defaultSubKey = "Accelerate your content 10x with AIVANTA";

    function syncPreview() {
      const ratio = ratioSel.value || "9:16";
      stage.classList.remove("ratio-9-16", "ratio-1-1");
      if (ratio === "9:16") stage.classList.add("ratio-9-16");
      else if (ratio === "1:1") stage.classList.add("ratio-1-1");

      const startSec = Math.max(0, Number(trimIn && trimIn.value || 0));
      const endSec = Math.max(startSec + 1, Number(trimOut && trimOut.value || 30));
      const dur = endSec - startSec;
      const secUnit = tr("sec_short");
      const unit = secUnit === "sec_short" ? "s" : secUnit;
      if (durBadge) durBadge.textContent = ratio + " · " + dur + unit + " (" + startSec + unit + " – " + endSec + unit + ")";
      if (subInput && !userEditedSubtitle) {
        subInput.value = tr(defaultSubKey);
      }
      if (subPreview) {
        const lang = (subLang && subLang.value || "UZ").toUpperCase();
        subPreview.textContent = "[" + lang + "] " + ((subInput && subInput.value) || tr("AIVANTA Video Subtitle Preview"));
      }
    }

    if (subInput) {
      subInput.addEventListener("input", function () {
        userEditedSubtitle = true;
        syncPreview();
      });
    }

    [ratioSel, trimIn, trimOut, subLang].forEach(function (el) {
      if (el) el.addEventListener("input", syncPreview);
    });

    if (queueBtn && queueStatus) {
      queueBtn.addEventListener("click", function () {
        const ratio = ratioSel.value || "9:16";
        const dur = Math.max(1, Number(trimOut.value || 30) - Number(trimIn.value || 0));
        const title = tr("Render project queued ({ratio}, {dur}s)", { ratio: ratio, dur: dur });
        const detail = tr("Timeline and subtitles saved. Real MP4 export runs on the AIVANTA video render worker once connected.");
        queueStatus.innerHTML = window.AivantaUIStates
          ? window.AivantaUIStates.success(title, detail)
          : title;
      });
    }

    window.addEventListener("aivanta:languagechange", syncPreview);
    syncPreview();
  });
})();
