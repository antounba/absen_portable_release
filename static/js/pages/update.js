// Update Aplikasi Page (Admin Only) — Clean Release-Only UI (Config Locked to .env)

import { apiFetch, confirmDialog, escapeHtml, formatDateIndo, icons, showToast } from "../api.js";

export async function renderUpdate(root) {
  let statusData = null;
  let checkData = null;
  let isChecking = false;
  let isApplying = false;
  let applyResult = null;
  let isRestarting = false;

  const loadStatus = async () => {
    try {
      statusData = await apiFetch("/api/update/status");
      draw();
    } catch (err) {
      showToast(err.message || "Gagal memuat status update.", "error");
    }
  };

  const runCheck = async (force = false, silent = false) => {
    isChecking = true;
    draw();
    try {
      const res = await apiFetch(`/api/update/check?channel=release${force ? "&force=1" : ""}`);
      checkData = res;
      statusData = {
        ...statusData,
        local_version: res.local_version,
        state: res.state,
        config: res.config,
      };
      window.dispatchEvent(new CustomEvent("absen:update-status", {
        detail: { has_update: Boolean(res.has_update), update_label: res.update_label || "" },
      }));
      if (!silent) {
        showToast("Pemeriksaan update Release selesai.", "success");
      }
    } catch (err) {
      if (!silent) {
        showToast(err.message || "Gagal memeriksa update Release.", "error");
      }
    } finally {
      isChecking = false;
      draw();
    }
  };

  const runApply = async () => {
    const ok = await confirmDialog({
      title: "Update Aplikasi ke Release Terbaru?",
      message:
        "Sistem akan membuat backup database 'pre_update' secara otomatis, lalu memperbarui file aplikasi tanpa menimpa data/, backups/, maupun file .env.",
      confirmText: "Ya, Update Sekarang",
    });
    if (!ok) return;

    isApplying = true;
    applyResult = null;
    draw();
    try {
      const res = await apiFetch("/api/update/apply", {
        method: "POST",
        body: JSON.stringify({ channel: "release" }),
      });
      applyResult = res;
      statusData = {
        ...statusData,
        local_version: res.new_version,
        state: res.state,
      };
      window.dispatchEvent(new CustomEvent("absen:update-status", {
        detail: { has_update: false, update_label: "" },
      }));
      showToast(res.message || "Update berhasil diterapkan.", "success");
    } catch (err) {
      showToast(err.message || "Gagal menerapkan update.", "error");
    } finally {
      isApplying = false;
      draw();
    }
  };

  const runRestart = async () => {
    const ok = await confirmDialog({
      title: "Restart Server Sekarang?",
      message: "Server akan berhenti sesaat (±3 detik) untuk memuat versi terbaru, lalu halaman akan dimuat ulang otomatis.",
      confirmText: "Ya, Restart",
    });
    if (!ok) return;

    isRestarting = true;
    draw();
    try {
      const res = await apiFetch("/api/update/restart", { method: "POST" });
      showToast(res.message || "Server sedang restart...", "info");
      if (res.restarting) {
        let attempts = 0;
        const poll = setInterval(async () => {
          attempts += 1;
          try {
            await fetch("/api/health", { cache: "no-store" });
            clearInterval(poll);
            window.location.reload();
          } catch {
            if (attempts > 30) {
              clearInterval(poll);
              isRestarting = false;
              draw();
              showToast("Server belum merespons. Muat ulang halaman secara manual.", "warning");
            }
          }
        }, 1200);
      } else {
        isRestarting = false;
        draw();
      }
    } catch (err) {
      isRestarting = false;
      draw();
      showToast(err.message || "Gagal memulai restart.", "error");
    }
  };

  const draw = () => {
    if (!statusData) return;
    const st = statusData.state || {};
    const rel = checkData?.release || null;

    let latestDisplay = "-";
    if (isChecking && !rel) {
      latestDisplay = "...";
    } else if (rel?.ok) {
      const rawLatest = String(rel.latest_version || "").trim();
      if (!rawLatest) {
        latestDisplay = "-";
      } else if (/^\d+(?:\.\d+){1,3}$/.test(rawLatest)) {
        latestDisplay = `v${rawLatest}`;
      } else {
        latestDisplay = rawLatest;
      }
    }

    let statusBadgeClass = "badge-muted";
    let statusBadgeText = isChecking ? "Mengecek..." : "Menunggu Cek";
    if (rel) {
      if (!rel.ok) {
        statusBadgeClass = "badge-rose";
        statusBadgeText = "Gagal Cek";
      } else if (rel.update_available) {
        statusBadgeClass = "badge-orange";
        statusBadgeText = "Update Tersedia";
      } else {
        statusBadgeClass = "badge-emerald";
        statusBadgeText = "Sudah Terbaru";
      }
    }

    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">${icons.refresh} Update Aplikasi</h1>
          <p class="page-subtitle">Periksa dan pasang pembaruan stabil dari GitHub Release tanpa menyentuh database SQLite.</p>
        </div>
        <div class="row">
          <button type="button" class="btn btn-primary" id="btn-check-release" ${isChecking || isApplying ? "disabled" : ""}>
            ${icons.refresh} ${isChecking ? "Mengecek..." : "Cek Update"}
          </button>
          <button type="button" class="btn btn-ghost" id="btn-restart-srv" ${isRestarting || isApplying ? "disabled" : ""}>
            ${isRestarting ? "Merestart..." : "Restart Server"}
          </button>
        </div>
      </div>

      ${applyResult ? `
        <div class="card card-pad" style="margin-bottom:16px;border-color:rgba(5,150,105,.45);background:var(--emerald-soft)">
          <div class="row" style="justify-content:space-between">
            <div>
              <strong style="color:var(--emerald)">Update Berhasil Diterapkan!</strong>
              <div style="font-size:12.5px;margin-top:3px">
                ${escapeHtml(applyResult.message)} · Versi baru: <strong>v${escapeHtml(applyResult.new_version)}</strong> · Cadangan DB: <code>${escapeHtml(applyResult.safety_backup)}</code>
              </div>
            </div>
            <button type="button" class="btn btn-emerald" id="btn-restart-after-upd" ${isRestarting ? "disabled" : ""}>
              ${icons.refresh} ${isRestarting ? "Merestart..." : "Restart Aplikasi Sekarang"}
            </button>
          </div>
        </div>
      ` : ""}

      <div class="kpi-grid" style="grid-template-columns:repeat(3,minmax(0,1fr))">
        <div class="kpi-card">
          <div class="kpi-label">Versi Terpasang</div>
          <div class="kpi-val num">v${escapeHtml(statusData.local_version || "2.0.0")}</div>
          ${st.installed_commit ? `<div style="font-size:11.5px;color:var(--text-muted);font-family:monospace;margin-top:2px">Build: ${escapeHtml(st.installed_commit.slice(0, 7))}</div>` : ""}
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Versi Rilis Terbaru</div>
          <div class="kpi-val num" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <span>${escapeHtml(latestDisplay)}</span>
            ${rel?.ok ? `<span class="badge ${rel.update_available ? "badge-orange" : "badge-emerald"}">${rel.update_available ? "Update Tersedia" : "Sudah Terbaru"}</span>` : ""}
          </div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Terakhir Diperbarui</div>
          <div class="kpi-val" style="font-size:15px">
            ${st.updated_at ? escapeHtml(st.updated_at) : "Belum pernah update"}
            ${st.installed_ref || st.installed_commit ? `
              <div style="font-size:11.5px;color:var(--text-muted);font-family:monospace">
                ${escapeHtml(st.installed_ref || "")}${st.installed_ref && st.installed_commit ? " · " : ""}${st.installed_commit ? escapeHtml(st.installed_commit.slice(0, 7)) : ""}
              </div>
            ` : ""}
          </div>
        </div>
      </div>

      <div class="card card-pad stack">
        <div class="row" style="justify-content:space-between">
          <h3 class="card-title">Pembaruan Release</h3>
          <span class="badge ${statusBadgeClass}">${statusBadgeText}</span>
        </div>

        ${rel ? (rel.ok ? `
          <div class="card card-pad" style="padding:14px;background:var(--surface-2);gap:6px">
            <div class="row" style="justify-content:space-between">
              <strong>${escapeHtml(rel.title || rel.tag_name || "Release Terbaru")}</strong>
              <span style="font-size:12px;color:var(--text-muted)">
                ${escapeHtml(rel.latest_version || "")}${rel.published_at ? ` · ${formatDateIndo(rel.published_at)}` : ""}
              </span>
            </div>
            ${rel.notes ? `
              <pre style="margin:6px 0 0;white-space:pre-wrap;font-family:inherit;font-size:12px;max-height:140px;overflow-y:auto;padding:8px 10px;border-radius:8px;background:var(--surface);border:1px solid var(--border)">${escapeHtml(rel.notes)}</pre>
            ` : ""}
          </div>
        ` : `
          <div class="badge badge-rose" style="white-space:normal;padding:10px 12px;border-radius:10px">
            ${escapeHtml(rel.error || "Gagal memeriksa rilis dari GitHub.")}
          </div>
        `) : `
          <div style="font-size:13px;color:var(--text-muted)">
            ${isChecking ? "Sedang memeriksa rilis terbaru dari GitHub..." : "Klik <strong>Cek Update</strong> untuk memeriksa rilis terbaru."}
          </div>
        `}

        <div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:12px;padding-top:4px">
          <span style="font-size:12px;color:var(--text-muted)">
            Backup otomatis <code>pre_update</code> dibuat sebelum update; folder <code>data/</code>, <code>backups/</code>, dan <code>.env</code> tetap aman.
          </span>
          <button type="button" class="btn btn-primary" id="btn-apply-release" ${isApplying || isChecking ? "disabled" : ""}>
            ${icons.download} ${isApplying ? "Mengunduh & Memasang..." : "Update Sekarang"}
          </button>
        </div>
      </div>
    `;

    document.getElementById("btn-check-release")?.addEventListener("click", () => runCheck(true, false));
    document.getElementById("btn-apply-release")?.addEventListener("click", runApply);
    document.getElementById("btn-restart-srv")?.addEventListener("click", runRestart);
    document.getElementById("btn-restart-after-upd")?.addEventListener("click", runRestart);
  };

  await loadStatus();
  await runCheck(false, true);
}
