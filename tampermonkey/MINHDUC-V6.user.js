// ==UserScript==
// @name         MINHDUC LIVE REPORT PRO V6.0.1
// @namespace    https://minhduc.example/
// @version      6.0.1
// @description  Evidence review panel: manually submit visible public text and selected screenshots for AI review.
// @match        https://www.tiktok.com/*
// @run-at       document-idle
// @grant        GM_xmlhttpRequest
// @connect      *
// ==/UserScript==

(() => {
  "use strict";

  const API_BASE = "https://YOUR-RENDER-SERVICE.onrender.com";
  // WARNING: a token embedded in a userscript can be read by anyone who can
  // access the script. Use only for private testing; use per-user auth before
  // distributing this script publicly.
  const APP_TOKEN = "REPLACE_WITH_APP_TOKEN";
  const ROOT_ID = "md-v6-root";

  if (document.getElementById(ROOT_ID)) return;

  const style = document.createElement("style");
  style.textContent = `
    #${ROOT_ID}{position:fixed;z-index:2147483647;right:14px;top:70px;width:350px;
      max-height:82vh;overflow:auto;background:#081323;color:#eef5ff;border:1px solid #268cff;
      border-radius:14px;padding:14px;box-shadow:0 12px 40px #000b;font:13px Arial,sans-serif}
    #${ROOT_ID} *{box-sizing:border-box}
    #${ROOT_ID} h2{margin:0;color:#42a5ff;font-size:22px}
    #${ROOT_ID} input,#${ROOT_ID} textarea,#${ROOT_ID} select{width:100%;margin:5px 0;padding:9px;
      border:1px solid #355477;border-radius:7px;background:#102039;color:#fff}
    #${ROOT_ID} textarea{min-height:100px}
    #${ROOT_ID} button{border:0;border-radius:7px;padding:9px;margin:3px;background:#1479e5;
      color:#fff;font-weight:bold;cursor:pointer}
    #${ROOT_ID} .card{background:#12243b;border:1px solid #294766;border-radius:9px;padding:10px;margin:9px 0}
    #${ROOT_ID} .muted{color:#9bb1ca;font-size:11px;overflow-wrap:anywhere}
    #${ROOT_ID} pre{white-space:pre-wrap;overflow-wrap:anywhere}
  `;
  document.head.appendChild(style);

  const panel = document.createElement("section");
  panel.id = ROOT_ID;
  panel.innerHTML = `
    <header style="display:flex;justify-content:space-between;align-items:start">
      <div><h2>MINHDUC</h2><b>LIVE REPORT PRO V6.0</b>
      <div class="muted">AI CLOUD · EVIDENCE REVIEW</div></div>
      <button id="md-close">×</button>
    </header>
    <div class="card"><b id="md-status">Ready — manual review mode</b></div>
    <div class="card">
      <b>ACCOUNT / SOURCE</b>
      <input id="md-user" placeholder="@username">
      <input id="md-account" placeholder="Public account ID (optional)">
      <select id="md-role">
        <option value="UNKNOWN">Role unknown</option>
        <option value="HOST">Host (verify source first)</option>
        <option value="VIEWER">Viewer (verify source first)</option>
        <option value="MODERATOR">Moderator (verify source first)</option>
      </select>
      <div class="muted">Role is a claim unless the source visibly verifies it.</div>
    </div>
    <div class="card">
      <b>TEXT REVIEW</b>
      <textarea id="md-text" placeholder="Paste selected public LIVE text or comments here. Avoid collecting unrelated personal data."></textarea>
      <button id="md-analyze-text">ANALYZE TEXT</button>
    </div>
    <div class="card">
      <b>IMAGE REVIEW</b>
      <input id="md-file" type="file" accept="image/png,image/jpeg,image/webp">
      <textarea id="md-notes" placeholder="Optional context about the screenshot"></textarea>
      <button id="md-analyze-image">ANALYZE & SAVE ORIGINAL</button>
      <div id="md-hash" class="muted"></div>
    </div>
    <div class="card">
      <b>RESULT</b><pre id="md-result" class="muted">No analysis yet.</pre>
    </div>
    <div class="card">
      <b>EVIDENCE HISTORY</b>
      <button id="md-history">LOAD HISTORY</button>
      <div id="md-records"></div>
    </div>
    <div class="muted">AI findings are preliminary. Review source evidence yourself; this tool does not submit reports or take action against accounts.</div>
  `;
  document.body.appendChild(panel);

  const $ = id => document.getElementById(id);
  const status = message => $("md-status").textContent = message;
  const metadata = () => ({
    username: $("md-user").value.trim(),
    accountId: $("md-account").value.trim(),
    roleClaim: $("md-role").value,
    sourceUrl: location.href
  });

  function api(path, body, method = "GET", responseType = "json") {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method,
        url: API_BASE + path,
        headers: {
          Authorization: "Bearer " + APP_TOKEN,
          ...(body ? { "Content-Type": "application/json" } : {})
        },
        data: body ? JSON.stringify(body) : undefined,
        responseType,
        timeout: 120000,
        onload: response => {
          if (response.status < 200 || response.status >= 300) {
            let message = "API request failed";
            try { message = JSON.parse(response.responseText).error || message; } catch {}
            reject(new Error(message));
            return;
          }
          if (responseType === "blob") resolve(response.response);
          else {
            try { resolve(JSON.parse(response.responseText)); }
            catch { reject(new Error("Invalid API response")); }
          }
        },
        onerror: () => reject(new Error("Cannot connect to API server")),
        ontimeout: () => reject(new Error("API request timed out"))
      });
    });
  }

  function renderResult(data) {
    $("md-result").textContent = JSON.stringify(data, null, 2);
  }

  $("md-close").onclick = () => {
    panel.remove();
    style.remove();
  };

  $("md-analyze-text").onclick = async () => {
    const text = $("md-text").value.trim();
    if (!text) return status("Paste text before analysis.");
    status("Sending selected text to AI...");
    try {
      const result = await api("/api/analyze/text", { ...metadata(), text }, "POST");
      renderResult(result);
      status("Text review complete. Evidence ID: " + result.evidenceId);
    } catch (error) { status("Error: " + error.message); }
  };

  $("md-analyze-image").onclick = async () => {
    const file = $("md-file").files[0];
    if (!file) return status("Choose an image first.");
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      return status("Only PNG, JPEG, and WEBP are supported.");
    }
    if (file.size > 10 * 1024 * 1024) return status("Image must be 10MB or smaller.");

    status("Uploading original image and requesting AI review...");
    try {
      const imageDataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error("Could not read image"));
        reader.readAsDataURL(file);
      });
      const result = await api("/api/analyze/image", {
        ...metadata(),
        imageDataUrl,
        notes: $("md-notes").value.trim()
      }, "POST");
      renderResult(result);
      $("md-hash").textContent = "Original saved · SHA-256: " + result.sha256;
      status("Image review complete. Evidence ID: " + result.evidenceId);
    } catch (error) { status("Error: " + error.message); }
  };

  $("md-history").onclick = async () => {
    status("Loading evidence history...");
    try {
      const result = await api("/api/evidence");
      const target = $("md-records");
      target.replaceChildren();
      for (const record of result.records) {
        const item = document.createElement("div");
        item.className = "card";
        const title = document.createElement("b");
        title.textContent = `${record.type} · ${record.username || "UNKNOWN"}`;
        const detail = document.createElement("div");
        detail.className = "muted";
        detail.textContent = `${record.created_at} · ${record.analysis?.classification || "REVIEW_REQUIRED"}`;
        item.append(title, detail);
        if (record.type === "IMAGE") {
          const button = document.createElement("button");
          button.textContent = "DOWNLOAD ORIGINAL";
          button.onclick = async () => {
            try {
              const blob = await api(`/api/evidence/${encodeURIComponent(record.id)}/image`, null, "GET", "blob");
              const url = URL.createObjectURL(blob);
              const a = document.createElement("a");
              a.href = url;
              a.download = `${record.id}-original`;
              a.click();
              setTimeout(() => URL.revokeObjectURL(url), 5000);
            } catch (error) { status(error.message); }
          };
          item.append(button);
        }
        target.append(item);
      }
      status(`Loaded ${result.count} records.`);
    } catch (error) { status("History error: " + error.message); }
  };

  const match = location.pathname.match(/@([^/]+)/);
  if (match) $("md-user").value = "@" + decodeURIComponent(match[1]);
})();
