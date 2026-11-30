// Dashboard Page: Live Clock, KPI Summary, Employee Progress & Full Cashflow History

import { apiFetch, escapeHtml, formatRupiah, icons, NAMA_BULAN, showToast } from "../api.js";

export async function renderDashboard(root, { user }) {
  const now = new Date();
  let bulan = now.getMonth() + 1;
  let tahun = now.getFullYear();
  let showAllBulan = false;
  let expandedYears = {};
  let data = null;

  const updateClock = () => {
    const t = new Date();
    const dateEl = document.getElementById("dash-date");
    const timeEl = document.getElementById("dash-time");
    if (dateEl) {
      dateEl.textContent = t.toLocaleDateString("id-ID", {
        weekday: "long", day: "numeric", month: "long", year: "numeric",
      });
    }
    if (timeEl) {
      timeEl.textContent = t.toLocaleTimeString("id-ID");
    }
  };

  const clockTimer = setInterval(updateClock, 1000);

  const loadData = async () => {
    try {
      data = await apiFetch(`/api/dashboard?bulan=${bulan}&tahun=${tahun}`);
      draw();
    } catch (err) {
      showToast(err.message || "Gagal memuat dashboard.", "error");
    }
  };

  const draw = () => {
    if (!data) return;
    const { stats, finansial, karyawan_status: list, rekap_periodik: periodik, tarif, tarif_source } = data;
    const sisaGlobal = finansial.sisa_tanggungan;
    const bulanan = periodik.bulanan || [];
    const tahunan = periodik.tahunan || [];
    const activeMonthRows = bulanan.filter((b) => b.bulan === bulan && b.tahun === tahun);

    root.innerHTML = `
      <div class="banner">
        <div>
          <h2>Halo, ${escapeHtml(user.nama)}</h2>
          <p>Ringkasan kehadiran &amp; status gaji periode <strong>${NAMA_BULAN[bulan]} ${tahun}</strong>.</p>
          <div class="row" style="margin-top:12px">
            <select class="select" id="dash-bulan" style="width:auto;min-height:36px;background:rgba(15,23,42,.28);color:#fff;border-color:rgba(255,255,255,.28)">
              ${NAMA_BULAN.map((n, i) => `<option value="${i + 1}" ${bulan === i + 1 ? "selected" : ""} style="color:#000">${n}</option>`).join("")}
            </select>
            <input type="number" class="input" id="dash-tahun" value="${tahun}" style="width:92px;min-height:36px;background:rgba(15,23,42,.28);color:#fff;border-color:rgba(255,255,255,.28)" />
          </div>
        </div>
        <div class="banner-clock">
          <div class="banner-date" id="dash-date"></div>
          <div class="banner-time" id="dash-time"></div>
        </div>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-top">
            <span class="kpi-icon orange">${icons.users}</span>
            <span class="badge badge-orange">Aktif</span>
          </div>
          <div class="kpi-label">Total Karyawan</div>
          <div class="kpi-val num">${stats.total_karyawan}</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-top">
            <span class="kpi-icon emerald">${icons.check}</span>
            <span class="badge badge-emerald">Hari Ini</span>
          </div>
          <div class="kpi-label">Sudah Absen</div>
          <div class="kpi-val num">${stats.absen_hari_ini}</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-top">
            <span class="kpi-icon blue">${icons.money}</span>
            <span class="badge badge-blue">${NAMA_BULAN[bulan]}</span>
          </div>
          <div class="kpi-label">Total Hak Gaji</div>
          <div class="kpi-val num">Rp ${formatRupiah(finansial.total_hak_gaji)}</div>
          ${finansial.total_potongan > 0 ? `<div style="font-size:11.5px;color:var(--rose);font-weight:600">Potongan: -Rp ${formatRupiah(finansial.total_potongan)}</div>` : ""}
        </div>

        <div class="kpi-card">
          <div class="kpi-top">
            <span class="kpi-icon rose">${icons.shield}</span>
            <span class="badge ${sisaGlobal <= 0 ? "badge-emerald" : "badge-rose"}">${sisaGlobal <= 0 ? "Lunas" : "Tanggungan"}</span>
          </div>
          <div class="kpi-label">Sisa Tanggungan</div>
          <div class="kpi-val num" style="color:${sisaGlobal <= 0 ? "var(--emerald)" : "var(--rose)"}">
            Rp ${formatRupiah(sisaGlobal)}
          </div>
        </div>
      </div>

      <div class="grid-2-1">
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Status Keuangan Karyawan (${NAMA_BULAN[bulan]} ${tahun})</h3>
            <span class="badge ${tarif_source === "exact" ? "badge-emerald" : "badge-amber"}">
              Tarif V: Rp ${formatRupiah(tarif.V)}${tarif_source === "inherited" ? " (warisan)" : tarif_source === "default" ? " (default)" : ""}
            </span>
          </div>

          <div class="table-wrap desktop-table">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Karyawan</th>
                  <th style="text-align:center">Hadir (V/J/T)</th>
                  <th>Hak Gaji</th>
                  <th>Terbayar</th>
                  <th>Sisa Status</th>
                  <th style="text-align:right">Aksi</th>
                </tr>
              </thead>
              <tbody>
                ${list.length ? list.map((k) => {
                  const pct = k.hak_gaji > 0 ? Math.min(100, Math.round((k.telah_dibayar / k.hak_gaji) * 100)) : (k.telah_dibayar > 0 ? 100 : 0);
                  return `
                    <tr>
                      <td>
                        <div style="font-weight:700">${escapeHtml(k.nama)}</div>
                        <div class="progress-track" style="margin-top:6px"><div class="progress-bar" style="width:${pct}%"></div></div>
                      </td>
                      <td style="text-align:center" class="num">${k.v} / ${k.j} / ${k.t}</td>
                      <td class="num">
                        Rp ${formatRupiah(k.hak_gaji)}
                        ${k.total_potongan > 0 ? `<div style="font-size:11px;color:var(--rose);font-weight:600">-Rp ${formatRupiah(k.total_potongan)} pot.</div>` : ""}
                      </td>
                      <td class="num" style="color:var(--emerald);font-weight:700">Rp ${formatRupiah(k.telah_dibayar)}</td>
                      <td>
                        ${k.sisa <= 0
                          ? `<span class="badge badge-emerald">Lunas</span>`
                          : `<span class="badge badge-orange">Sisa Rp ${formatRupiah(k.sisa)}</span>`}
                      </td>
                      <td style="text-align:right">
                        <a href="#/absen" class="btn btn-ghost btn-sm" data-pick-emp="${k.id}">Input Absen</a>
                      </td>
                    </tr>
                  `;
                }).join("") : `<tr><td colspan="6" style="text-align:center;color:var(--text-muted);padding:26px">Belum ada karyawan aktif.</td></tr>`}
              </tbody>
            </table>
          </div>

          <div class="card-pad mobile-cards">
            ${list.length ? list.map((k) => {
              const pct = k.hak_gaji > 0 ? Math.min(100, Math.round((k.telah_dibayar / k.hak_gaji) * 100)) : 0;
              return `
                <div class="mobile-card-item">
                  <div class="row" style="justify-content:space-between">
                    <strong>${escapeHtml(k.nama)}</strong>
                    ${k.sisa <= 0
                      ? `<span class="badge badge-emerald">Lunas</span>`
                      : `<span class="badge badge-orange">Sisa Rp ${formatRupiah(k.sisa)}</span>`}
                  </div>
                  <div class="progress-track"><div class="progress-bar" style="width:${pct}%"></div></div>
                  <div class="row" style="justify-content:space-between;font-size:12.5px;color:var(--text-muted)">
                    <span>Hak: <strong style="color:var(--text)">Rp ${formatRupiah(k.hak_gaji)}</strong>${k.total_potongan > 0 ? ` <span style="color:var(--rose)">(-${formatRupiah(k.total_potongan)})</span>` : ""}</span>
                    <span>Bayar: <strong style="color:var(--emerald)">Rp ${formatRupiah(k.telah_dibayar)}</strong></span>
                  </div>
                </div>
              `;
            }).join("") : `<p style="text-align:center;color:var(--text-muted)">Belum ada karyawan aktif.</p>`}
          </div>
        </div>

        <div class="card card-pad stack">
          <div class="row" style="justify-content:space-between">
            <h3 class="card-title">Tren Pengeluaran Kas</h3>
            ${bulanan.length > 0 ? `
              <button type="button" class="btn btn-ghost btn-sm" id="btn-toggle-bulan">
                ${showAllBulan ? "Bulan Ini" : "Lihat Semua"}
              </button>
            ` : ""}
          </div>

          <div class="stack" style="gap:8px">
            <div class="field-label">Riwayat Bulanan</div>
            ${showAllBulan
              ? (bulanan.length ? bulanan.map((b) => `
                  <div class="row" style="justify-content:space-between;padding:9px 12px;border-radius:10px;background:var(--surface-2);border:1px solid var(--border)">
                    <span style="font-weight:600">${escapeHtml(b.nama_bulan)} ${b.tahun}</span>
                    <strong class="num">Rp ${formatRupiah(b.total_dana)}</strong>
                  </div>
                `).join("") : `<div style="color:var(--text-muted);font-size:12.5px">Belum ada transaksi pembayaran.</div>`)
              : (activeMonthRows.length ? activeMonthRows.map((b) => `
                  <div class="row" style="justify-content:space-between;padding:11px 12px;border-radius:10px;background:var(--primary-soft);border:1px solid var(--primary-border)">
                    <span style="font-weight:700">${escapeHtml(b.nama_bulan)} ${b.tahun}</span>
                    <strong class="num" style="color:var(--primary)">Rp ${formatRupiah(b.total_dana)}</strong>
                  </div>
                `).join("") : `<div style="padding:12px;border:1px dashed var(--border-strong);border-radius:10px;font-size:12.5px;color:var(--text-muted)">Belum ada pembayaran pada ${NAMA_BULAN[bulan]} ${tahun}.</div>`)
            }
          </div>

          <hr style="border:0;border-top:1px solid var(--border);margin:4px 0" />

          <div class="stack" style="gap:8px">
            <div class="field-label">Riwayat Tahunan</div>
            ${tahunan.length ? tahunan.map((t) => {
              const isOpen = !!expandedYears[t.tahun];
              const subMonths = bulanan.filter((b) => b.tahun === t.tahun);
              return `
                <div class="accordion-item">
                  <button type="button" class="accordion-head" data-acc-year="${t.tahun}">
                    <span style="color:#fdba74">Tahun ${t.tahun}</span>
                    <span class="row" style="gap:8px">
                      <span style="color:#34d399" class="num">Rp ${formatRupiah(t.total_dana)}</span>
                      ${icons.chevronDown}
                    </span>
                  </button>
                  ${isOpen ? `
                    <div class="accordion-body">
                      ${subMonths.map((sb) => `
                        <div class="row" style="justify-content:space-between;font-size:12.5px">
                          <span>${escapeHtml(sb.nama_bulan)}</span>
                          <strong class="num">Rp ${formatRupiah(sb.total_dana)}</strong>
                        </div>
                      `).join("")}
                    </div>
                  ` : ""}
                </div>
              `;
            }).join("") : `<div style="color:var(--text-muted);font-size:12.5px">Belum ada riwayat tahunan.</div>`}
          </div>
        </div>
      </div>
    `;

    updateClock();

    document.getElementById("dash-bulan")?.addEventListener("change", (e) => {
      bulan = Number(e.target.value);
      loadData();
    });
    document.getElementById("dash-tahun")?.addEventListener("change", (e) => {
      const y = Number(e.target.value);
      if (y >= 2000 && y <= 2100) {
        tahun = y;
        loadData();
      }
    });
    document.getElementById("btn-toggle-bulan")?.addEventListener("click", () => {
      showAllBulan = !showAllBulan;
      draw();
    });
    root.querySelectorAll("[data-acc-year]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const y = btn.getAttribute("data-acc-year");
        expandedYears[y] = !expandedYears[y];
        draw();
      });
    });
    root.querySelectorAll("[data-pick-emp]").forEach((link) => {
      link.addEventListener("click", () => {
        sessionStorage.setItem("absen_selected_emp", link.getAttribute("data-pick-emp"));
        sessionStorage.setItem("absen_selected_bulan", String(bulan));
        sessionStorage.setItem("absen_selected_tahun", String(tahun));
      });
    });
  };

  await loadData();
  return () => clearInterval(clockTimer);
}
