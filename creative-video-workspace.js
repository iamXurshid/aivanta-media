/* AIVANTA Wave 2: Video Editing Workspace (Aspect Ratio, Trim, UZ/RU/EN Subtitles, Render Queue) */
(function () {
  "use strict";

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

    function syncPreview() {
      const ratio = ratioSel.value || "9:16";
      stage.classList.remove("ratio-9-16", "ratio-1-1");
      if (ratio === "9:16") stage.classList.add("ratio-9-16");
      else if (ratio === "1:1") stage.classList.add("ratio-1-1");

      const startSec = Math.max(0, Number(trimIn && trimIn.value || 0));
      const endSec = Math.max(startSec + 1, Number(trimOut && trimOut.value || 30));
      const dur = endSec - startSec;
      if (durBadge) durBadge.textContent = ratio + " · " + dur + "s (" + startSec + "s – " + endSec + "s)";
      if (subPreview) {
        const lang = (subLang && subLang.value || "UZ").toUpperCase();
        subPreview.textContent = "[" + lang + "] " + ((subInput && subInput.value) || "AIVANTA Video Subtitle Preview");
      }
    }

    [ratioSel, trimIn, trimOut, subInput, subLang].forEach(function (el) {
      if (el) el.addEventListener("input", syncPreview);
    });

    if (queueBtn && queueStatus) {
      queueBtn.addEventListener("click", function () {
        const ratio = ratioSel.value || "9:16";
        const dur = Math.max(1, Number(trimOut.value || 30) - Number(trimIn.value || 0));
        queueStatus.innerHTML = window.AivantaUIStates
          ? window.AivantaUIStates.success(
              "Render loyihasi navbatga tayyorlandi (" + ratio + ", " + dur + "s)",
              "Client-side timeline va subtitrlar saqlandi. Tashqi FFmpeg/Runway/ElevenLabs video render provayderi API kaliti ulanganda real MP4 eksport faollashadi."
            )
          : "Queued (" + ratio + ", " + dur + "s)";
      });
    }

    syncPreview();
  });
})();
