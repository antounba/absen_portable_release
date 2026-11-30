// Update GitHub Page (Admin Only) — Channel Release (Public) & Full Master (Private)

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

  const runCheck = async (channel = "all", force = false) => {
    isChecking = true;
    draw();
    try {
      const res = await apiFetch(`/api/update/check?channel=${encodeURIComponent(channel)}${force ? "&force=1" : ""}`);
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
      showToast("Pemeriksaan update GitHub selesai.", "success");
    } catch (err) {
      showToast(err.message || "Gagal memeriksa GitHub.", "error");
    } finally {
      isChecking = false;
      draw();
    }
  };

  const runApply = async (channel) => {
    const label = channel === "release" ? "Release Terbaru (Publik)" : "Full Branch Master (Privat)";
    const ok = await confirmDialog({
      title: `Terapkan Update dari ${label}?`,
      message:
        "Sistem akan otomatis membuat backup database 'pre_update' terlebih dahulu, lalu memperbarui file aplikasi tanpa menimpa folder data/ (absen.db, konfigurasi) dan backups/.",
      confirmText: "Ya, Mulai Update",
    });
    if (!ok) return;

    isApplying = true;
    applyResult = null;
    draw();
    try {
      const res = await apiFetch("/api/update/apply", {
        method: "POST",
        body: JSON.stringify({ channel }),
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
      message: "Server akan berhenti sesaat (±3 detik) untuk memuat versi kode terbaru lalu halaman dimuat ulang otomatis.",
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
              showToast("Server belum merespons. Muat ulang halaman manual.", "warning");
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
    const cfg = statusData.config || {};
    const st = statusData.state || {};
    const rel = checkData?.release || null;
    const mst = checkData?.master || null;

    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">${icons.refresh} Update Aplikasi via GitHub</h1>
          <p class="page-subtitle">Perbarui aplikasi langsung dari repo <strong>Release (Publik)</strong> atau <strong>Full Master (Privat)</strong> tanpa kehilangan database SQLite.</p>
        </div>
        <div class="row">
          <button type="button" class="btn btn-primary" id="btn-check-all" ${isChecking || isApplying ? "disabled" : ""}>
            ${icons.refresh} ${isChecking ? "Mengecek GitHub..." : "Cek Update Sekarang"}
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
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Channel Terakhir</div>
          <div class="kpi-val" style="font-size:18px;text-transform:uppercase">
            ${escapeHtml(st.installed_channel || "Lokal")}
            ${st.installed_ref ? `<span class="badge badge-orange" style="margin-left:6px">${escapeHtml(st.installed_ref)}</span>` : ""}
          </div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Terakhir Diperbarui</div>
          <div class="kpi-val" style="font-size:15px">
            ${st.updated_at ? escapeHtml(st.updated_at) : "Belum pernah update"}
            ${st.installed_commit ? `<div style="font-size:11.5px;color:var(--text-muted);font-family:monospace">Commit: ${escapeHtml(st.installed_commit.slice(0, 7))}</div>` : ""}
          </div>
        </div>
      </div>

      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(310px,1fr));gap:16px;margin-bottom:16px">
        <!-- Channel 1: Public Release -->
        <div class="card card-pad stack">
          <div class="row" style="justify-content:space-between">
            <h3 class="card-title">Channel Release (Stabil)</h3>
            <span class="badge badge-emerald">Publik</span>
          </div>
          <div style="font-size:12.5px;color:var(--text-muted);word-break:break-all">
            Repo: <code>${escapeHtml(cfg.release_repo || "")}</code>
          </div>

          ${rel ? (rel.ok ? `
            <div class="card card-pad" style="padding:12px;background:var(--surface-2);gap:6px">
              <div class="row" style="justify-content:space-between">
                <strong>${escapeHtml(rel.title || rel.tag_name)}</strong>
                <span class="badge ${rel.update_available ? "badge-orange" : "badge-emerald"}">
                  ${rel.update_available ? "Tersedia Update" : "Sudah Terbaru"}
                </span>
              </div>
              <div style="font-size:12px;color:var(--text-muted)">
                Tag / Versi: <strong>${escapeHtml(rel.latest_version)}</strong>
                ${rel.published_at ? ` · ${formatDateIndo(rel.published_at)}` : ""}
              </div>
              ${rel.notes ? `
                <pre style="margin:6px 0 0;white-space:pre-wrap;font-family:inherit;font-size:12px;max-height:110px;overflow-y:auto;padding:8px;border-radius:8px;background:var(--surface);border:1px solid var(--border)">${escapeHtml(rel.notes)}</pre>
              ` : ""}
            </div>
          ` : `
            <div class="badge badge-rose" style="white-space:normal;padding:8px 10px;border-radius:10px">
              ${escapeHtml(rel.error)}
            </div>
          `) : `
            <div style="font-size:12.5px;color:var(--text-muted)">Klik <strong>Cek Update Sekarang</strong> untuk melihat rilis terbaru dari GitHub.</div>
          `}

          <button type="button" class="btn btn-primary" id="btn-apply-release" ${isApplying || isChecking ? "disabled" : ""} style="margin-top:auto">
            ${icons.download} ${isApplying ? "Mengunduh & Memasang..." : "Update dari Release Terbaru"}
          </button>
        </div>

        <!-- Channel 2: Private Full Master -->
        <div class="card card-pad stack">
          <div class="row" style="justify-content:space-between">
            <h3 class="card-title">Channel Full Master</h3>
            <span class="badge badge-amber">Privat</span>
          </div>
          <div style="font-size:12.5px;color:var(--text-muted);word-break:break-all">
            Repo: <code>${escapeHtml(cfg.master_repo || "")}</code> · Branch: <code>${escapeHtml(cfg.master_branch || "main")}</code>
          </div>

          ${!cfg.has_token ? `
            <div class="badge badge-amber" style="white-space:normal;padding:8px 10px;border-radius:10px">
              Repo master bersifat privat. Masukkan <strong>GitHub Token (PAT)</strong> di formulir pengaturan bawah terlebih dahulu.
            </div>
          ` : ""}

          ${mst ? (mst.ok ? `
            <div class="card card-pad" style="padding:12px;background:var(--surface-2);gap:6px">
              <div class="row" style="justify-content:space-between">
                <strong style="font-family:monospace">Commit ${escapeHtml(mst.short_sha)}</strong>
                <span class="badge ${mst.update_available ? "badge-orange" : "badge-emerald"}">
                  ${mst.update_available ? "Commit Baru" : "Sama dengan Lokal"}
                </span>
              </div>
              <div style="font-size:12.5px;font-weight:600">${escapeHtml(mst.commit_message || "-")}</div>
              <div style="font-size:11.5px;color:var(--text-muted)">
                Branch: <strong>${escapeHtml(mst.branch)}</strong> · ${escapeHtml(mst.author || "GitHub")} ${mst.commit_date ? `· ${formatDateIndo(mst.commit_date)}` : ""}
              </div>
            </div>
          ` : `
            <div class="badge badge-rose" style="white-space:normal;padding:8px 10px;border-radius:10px">
              ${escapeHtml(mst.error)}
            </div>
          `) : `
            <div style="font-size:12.5px;color:var(--text-muted)">Mengunduh kode penuh terbaru langsung dari branch master/main privat Anda.</div>
          `}

          <button type="button" class="btn btn-dark" id="btn-apply-master" ${isApplying || isChecking ? "disabled" : ""} style="margin-top:auto">
            ${icons.download} ${isApplying ? "Mengunduh & Memasang..." : "Update Full Branch (Master)"}
          </button>
        </div>
      </div>

      <!-- Configuration Card -->
      <div class="card card-pad">
        <h3 class="card-title" style="margin-bottom:14px">Pengaturan Repository &amp; Token GitHub</h3>
        <form id="update-cfg-form" class="stack">
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px">
            <div class="field">
              <label class="field-label">URL Repo Release (Publik)</label>
              <input type="text" class="input" id="cfg-rel-repo" value="${escapeHtml(cfg.release_repo || "")}" required />
            </div>
            <div class="field">
              <label class="field-label">URL Repo Master (Privat)</label>
              <input type="text" class="input" id="cfg-mst-repo" value="${escapeHtml(cfg.master_repo || "")}" required />
            </div>
            <div class="field">
              <label class="field-label">Nama Branch Master</label>
              <input type="text" class="input" id="cfg-mst-branch" value="${escapeHtml(cfg.master_branch || "main")}" placeholder="main atau master" required />
            </div>
            <div class="field">
              <label class="field-label">
                GitHub Token (PAT) — Untuk Repo Privat
                ${cfg.has_token ? `<span class="badge badge-emerald" style="margin-left:6px">Tersimpan (${escapeHtml(cfg.token_masked)})</span>` : ""}
              </label>
              <input type="password" class="input" id="cfg-token" placeholder="${cfg.has_token ? "Biarkan kosong untuk tetap pakai token tersimpan" : "github_pat_... atau ghp_..."}" autocomplete="off" />
            </div>
          </div>
          <div style="font-size:12px;color:var(--text-muted)">
            Catatan: Untuk repo privat, buat <strong>Fine-grained Personal Access Token</strong> di GitHub Settings → Developer Settings dengan izin <code>Contents: Read-only</code>. Token disimpan aman di <code>data/update_config.json</code> dan tidak pernah dikirim ulang ke browser.
          </div>
          <div class="row" style="justify-content:flex-end">
            ${cfg.has_token ? `<button type="button" class="btn btn-ghost" id="btn-clear-token" style="color:var(--rose)">Hapus Token</button>` : ""}
            <button type="submit" class="btn btn-primary">Simpan Pengaturan</button>
          </div>
        </form>
      </div>
    `;

    document.getElementById("btn-check-all")?.addEventListener("click", () => runCheck("all", true));
    document.getElementById("btn-apply-release")?.addEventListener("click", () => runApply("release"));
    document.getElementById("btn-apply-master")?.addEventListener("click", () => runApply("master"));
    document.getElementById("btn-restart-srv")?.addEventListener("click", runRestart);
    document.getElementById("btn-restart-after-upd")?.addEventListener("click", runRestart);

    document.getElementById("btn-clear-token")?.addEventListener("click", async () => {
      try {
        const res = await apiFetch("/api/update/config", {
          method: "POST",
          body: JSON.stringify({ clear_token: true }),
        });
        statusData.config = res.config;
        showToast("Token GitHub dihapus.", "success");
        draw();
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    document.getElementById("update-cfg-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const payload = {
        release_repo: document.getElementById("cfg-rel-repo").value.trim(),
        master_repo: document.getElementById("cfg-mst-repo").value.trim(),
        master_branch: document.getElementById("cfg-mst-branch").value.trim(),
        github_token: document.getElementById("cfg-token").value.trim(),
      };
      try {
        const res = await apiFetch("/api/update/config", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        statusData.config = res.config;
        showToast(res.message || "Pengaturan disimpan.", "success");
        draw();
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  };

  await loadStatus();
}
