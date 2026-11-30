// Manajemen User Page (Admin Only)

import { apiFetch, closeModal, confirmDialog, escapeHtml, icons, openModal, showToast } from "../api.js";

export async function renderUsers(root, { user: currentUser }) {
  let users = [];

  const loadUsers = async () => {
    try {
      const res = await apiFetch("/api/users");
      users = res.data || [];
      draw();
    } catch (err) {
      showToast(err.message || "Gagal memuat data user.", "error");
    }
  };

  const openAddModal = () => {
    openModal({
      title: "Tambah User Baru",
      bodyHtml: `
        <form id="user-add-form" class="stack">
          <div class="field">
            <label class="field-label">Nama Lengkap</label>
            <input type="text" class="input" id="u-add-nama" required />
          </div>
          <div class="field">
            <label class="field-label">Email</label>
            <input type="email" class="input" id="u-add-email" required />
          </div>
          <div class="field">
            <label class="field-label">Password (Default: 123456)</label>
            <input type="password" class="input" id="u-add-pass" placeholder="Kosongkan untuk default 123456" />
          </div>
          <div class="field">
            <label class="field-label">PIN Login (Opsional · 4–8 Digit Angka)</label>
            <input type="password" class="input" id="u-add-pin" inputmode="numeric" maxlength="8" placeholder="Contoh: 246810" />
          </div>
          <div class="field">
            <label class="field-label">Role Akses</label>
            <select class="select" id="u-add-role">
              <option value="user">User</option>
              <option value="admin">Admin</option>
            </select>
          </div>
        </form>
      `,
      footerHtml: `
        <button type="button" class="btn btn-ghost" id="u-add-cancel">Batal</button>
        <button type="submit" form="user-add-form" class="btn btn-primary">Daftarkan User</button>
      `,
      onMount: () => {
        document.getElementById("u-add-nama")?.focus();
        const pinInp = document.getElementById("u-add-pin");
        pinInp?.addEventListener("input", () => {
          pinInp.value = pinInp.value.replace(/\D/g, "").slice(0, 8);
        });
        document.getElementById("u-add-cancel")?.addEventListener("click", closeModal);
        document.getElementById("user-add-form")?.addEventListener("submit", async (e) => {
          e.preventDefault();
          const payload = {
            nama: document.getElementById("u-add-nama").value.trim(),
            email: document.getElementById("u-add-email").value.trim(),
            password: document.getElementById("u-add-pass").value,
            pin: pinInp ? pinInp.value.trim() : "",
            role: document.getElementById("u-add-role").value,
          };
          try {
            const res = await apiFetch("/api/users", { method: "POST", body: JSON.stringify(payload) });
            closeModal();
            showToast(res.message, "success");
            loadUsers();
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      },
    });
  };

  const openEditModal = (u) => {
    openModal({
      title: `Edit User — ${u.nama}`,
      bodyHtml: `
        <form id="user-edit-form" class="stack">
          <div class="field">
            <label class="field-label">Nama Lengkap</label>
            <input type="text" class="input" id="u-edit-nama" value="${escapeHtml(u.nama)}" required />
          </div>
          <div class="field">
            <label class="field-label">Email (Dikunci)</label>
            <input type="email" class="input" value="${escapeHtml(u.email)}" disabled />
          </div>
          <div class="field">
            <label class="field-label">Password Baru (Opsional)</label>
            <input type="password" class="input" id="u-edit-pass" placeholder="Kosongkan jika tidak diubah" />
          </div>
          <div class="field">
            <label class="field-label">PIN Baru (Opsional · 4–8 Digit Angka)</label>
            <input type="password" class="input" id="u-edit-pin" inputmode="numeric" maxlength="8" placeholder="${u.has_pin ? "PIN aktif — isi untuk ganti PIN" : "Kosongkan atau isi 4–8 angka"}" />
          </div>
          ${u.has_pin ? `
            <label class="row" style="font-size:12.5px;color:var(--rose);cursor:pointer">
              <input type="checkbox" id="u-edit-clear-pin" />
              <span>Hapus PIN user ini</span>
            </label>
          ` : ""}
          <div class="field">
            <label class="field-label">Role Akses</label>
            <select class="select" id="u-edit-role">
              <option value="user" ${u.role === "user" ? "selected" : ""}>User</option>
              <option value="admin" ${u.role === "admin" ? "selected" : ""}>Admin</option>
            </select>
          </div>
        </form>
      `,
      footerHtml: `
        <button type="button" class="btn btn-ghost" id="u-edit-cancel">Batal</button>
        <button type="submit" form="user-edit-form" class="btn btn-primary">Simpan Perubahan</button>
      `,
      onMount: () => {
        document.getElementById("u-edit-nama")?.focus();
        const pinInp = document.getElementById("u-edit-pin");
        pinInp?.addEventListener("input", () => {
          pinInp.value = pinInp.value.replace(/\D/g, "").slice(0, 8);
        });
        document.getElementById("u-edit-cancel")?.addEventListener("click", closeModal);
        document.getElementById("user-edit-form")?.addEventListener("submit", async (e) => {
          e.preventDefault();
          const payload = {
            nama: document.getElementById("u-edit-nama").value.trim(),
            password: document.getElementById("u-edit-pass").value,
            pin: pinInp ? pinInp.value.trim() : "",
            clear_pin: document.getElementById("u-edit-clear-pin")?.checked || false,
            role: document.getElementById("u-edit-role").value,
          };
          try {
            const res = await apiFetch(`/api/users/${u.id}`, { method: "PUT", body: JSON.stringify(payload) });
            closeModal();
            showToast(res.message, "success");
            loadUsers();
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      },
    });
  };

  const draw = () => {
    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">${icons.shield} Manajemen User</h1>
          <p class="page-subtitle">Kelola akun operator dan administrator sistem.</p>
        </div>
        <button type="button" class="btn btn-primary" id="btn-add-user">${icons.plus} Tambah User</button>
      </div>

      <div class="card">
        <div class="table-wrap desktop-table">
          <table class="data-table">
            <thead>
              <tr>
                <th>Nama</th>
                <th>Email</th>
                <th>PIN</th>
                <th>Role</th>
                <th style="text-align:right">Aksi</th>
              </tr>
            </thead>
            <tbody>
              ${users.map((u) => `
                <tr>
                  <td style="font-weight:700">${escapeHtml(u.nama)} ${Number(u.id) === Number(currentUser.id) ? `<span class="badge badge-muted">Anda</span>` : ""}</td>
                  <td style="color:var(--text-muted)">${escapeHtml(u.email)}</td>
                  <td><span class="badge ${u.has_pin ? "badge-emerald" : "badge-muted"}">${u.has_pin ? "PIN Aktif" : "Tanpa PIN"}</span></td>
                  <td><span class="badge ${u.role === "admin" ? "badge-orange" : "badge-blue"}">${escapeHtml(u.role)}</span></td>
                  <td style="text-align:right">
                    <div class="row" style="justify-content:flex-end;gap:6px">
                      <button type="button" class="btn btn-ghost btn-sm" data-u-edit="${u.id}">${icons.edit} Edit</button>
                      <button type="button" class="btn btn-ghost btn-sm" data-u-reset="${u.id}">${icons.key} Reset (123456)</button>
                      ${Number(u.id) !== Number(currentUser.id) ? `
                        <button type="button" class="btn btn-ghost btn-sm" style="color:var(--rose)" data-u-del="${u.id}">${icons.trash}</button>
                      ` : ""}
                    </div>
                  </td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>

        <div class="card-pad mobile-cards">
          ${users.map((u) => `
            <div class="mobile-card-item">
              <div class="row" style="justify-content:space-between">
                <strong>${escapeHtml(u.nama)}</strong>
                <div class="row" style="gap:6px">
                  <span class="badge ${u.has_pin ? "badge-emerald" : "badge-muted"}">${u.has_pin ? "PIN" : "No PIN"}</span>
                  <span class="badge ${u.role === "admin" ? "badge-orange" : "badge-blue"}">${escapeHtml(u.role)}</span>
                </div>
              </div>
              <div style="font-size:12.5px;color:var(--text-muted)">${escapeHtml(u.email)}</div>
              <div class="row" style="justify-content:flex-end">
                <button type="button" class="btn btn-ghost btn-sm" data-u-edit="${u.id}">${icons.edit} Edit</button>
                <button type="button" class="btn btn-ghost btn-sm" data-u-reset="${u.id}">${icons.key} Reset</button>
                ${Number(u.id) !== Number(currentUser.id) ? `
                  <button type="button" class="btn btn-ghost btn-sm" style="color:var(--rose)" data-u-del="${u.id}">${icons.trash}</button>
                ` : ""}
              </div>
            </div>
          `).join("")}
        </div>
      </div>
    `;

    document.getElementById("btn-add-user")?.addEventListener("click", openAddModal);

    root.querySelectorAll("[data-u-edit]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const u = users.find((x) => Number(x.id) === Number(btn.getAttribute("data-u-edit")));
        if (u) openEditModal(u);
      });
    });

    root.querySelectorAll("[data-u-reset]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const u = users.find((x) => Number(x.id) === Number(btn.getAttribute("data-u-reset")));
        if (!u) return;
        const ok = await confirmDialog({
          title: "Reset Password User?",
          message: `Password untuk "${u.nama}" akan dikembalikan ke default: 123456`,
          confirmText: "Ya, Reset Password",
        });
        if (!ok) return;
        try {
          const res = await apiFetch(`/api/users/${u.id}/reset-password`, {
            method: "POST",
            body: JSON.stringify({ password: "123456" }),
          });
          showToast(res.message, "success");
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });

    root.querySelectorAll("[data-u-del]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const u = users.find((x) => Number(x.id) === Number(btn.getAttribute("data-u-del")));
        if (!u) return;
        const ok = await confirmDialog({
          title: "Hapus User?",
          message: `Akun "${u.nama}" (${u.email}) akan dihapus permanen.`,
          confirmText: "Ya, Hapus",
          danger: true,
        });
        if (!ok) return;
        try {
          const res = await apiFetch(`/api/users/${u.id}`, { method: "DELETE" });
          showToast(res.message, "success");
          loadUsers();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });
  };

  await loadUsers();
}
