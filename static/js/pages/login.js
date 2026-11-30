// Login Page — PIN (Default + Keypad) & Email/Password (Public Registration Removed)

import { apiFetch, escapeHtml, icons, showToast } from "../api.js";

export async function renderLogin(root, onSuccess) {
  let tab = "pin"; // "pin" | "email"
  let pinVal = "";
  let showPass = false;

  const draw = () => {
    const isPin = tab === "pin";
    root.innerHTML = `
      <div class="auth-page">
        <div class="auth-card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px">
            <div class="brand">
              <span class="brand-mark">${icons.check}</span>
              <div class="brand-text">
                <span class="brand-title" style="color:var(--text)">ABSENAPP</span>
                <span class="brand-sub">Portable SQLite Edition</span>
              </div>
            </div>
            <span class="badge badge-emerald" id="api-pill">Server Siap</span>
          </div>

          <h1 style="margin:0 0 4px;font-size:21px;font-weight:800">Masuk ke Aplikasi</h1>
          <p style="margin:0 0 16px;font-size:13px;color:var(--text-muted)">
            Gunakan PIN cepat atau akun email yang didaftarkan Admin.
          </p>

          <div class="tabs-bar" style="width:100%;margin-bottom:16px">
            <button type="button" class="tab-btn ${isPin ? "active" : ""}" data-auth-tab="pin" style="flex:1;justify-content:center">
              ${icons.key} Login PIN
            </button>
            <button type="button" class="tab-btn ${!isPin ? "active" : ""}" data-auth-tab="email" style="flex:1;justify-content:center">
              Email &amp; Password
            </button>
          </div>

          ${isPin ? `
            <form id="pin-form" class="stack">
              <div class="field">
                <label class="field-label">Masukkan PIN (4–8 Digit)</label>
                <input
                  type="password"
                  class="input pin-input-box"
                  id="auth-pin"
                  inputmode="numeric"
                  pattern="[0-9]*"
                  maxlength="8"
                  value="${escapeHtml(pinVal)}"
                  placeholder="••••••"
                  autocomplete="off"
                  required
                />
              </div>

              <div class="pin-pad" aria-label="Keypad PIN">
                ${["1", "2", "3", "4", "5", "6", "7", "8", "9", "C", "0", "⌫"].map((k) => `
                  <button type="button" class="pin-key ${k === "C" || k === "⌫" ? "muted" : ""}" data-pin-key="${k}">${k}</button>
                `).join("")}
              </div>

              <label class="row" style="font-size:13px;color:var(--text-muted);cursor:pointer">
                <input type="checkbox" id="auth-remember" checked />
                <span>Tetap masuk selama 7 hari (Cookie aman)</span>
              </label>

              <button type="submit" class="btn btn-primary" id="auth-submit" style="width:100%">
                Masuk dengan PIN
              </button>
            </form>
          ` : `
            <form id="auth-form" class="stack">
              <div class="field">
                <label class="field-label">Alamat Email</label>
                <input type="email" class="input" id="auth-email" required placeholder="admin@admin.com" autocomplete="email" />
              </div>

              <div class="field">
                <label class="field-label">Password</label>
                <div style="position:relative;display:flex;align-items:center">
                  <input type="${showPass ? "text" : "password"}" class="input" id="auth-pass" required minlength="5" placeholder="••••••••" style="padding-right:44px" autocomplete="current-password" />
                  <button type="button" id="toggle-pass" class="icon-btn" style="position:absolute;right:4px;border:0;background:transparent" title="Tampilkan Password">${icons.eye}</button>
                </div>
              </div>

              <label class="row" style="font-size:13px;color:var(--text-muted);cursor:pointer">
                <input type="checkbox" id="auth-remember" checked />
                <span>Tetap masuk selama 7 hari (Cookie aman)</span>
              </label>

              <button type="submit" class="btn btn-primary" id="auth-submit" style="width:100%;margin-top:4px">
                Masuk Aplikasi
              </button>
            </form>
          `}

          <div style="margin-top:16px;text-align:center;font-size:12px;color:var(--text-muted)">
            Akun baru hanya dibuat oleh Admin melalui menu <strong>Manajemen User</strong>.
          </div>
        </div>
      </div>
    `;

    apiFetch("/api/health").then(() => {
      const pill = document.getElementById("api-pill");
      if (pill) {
        pill.className = "badge badge-emerald";
        pill.textContent = "SQLite Online";
      }
    }).catch(() => {
      const pill = document.getElementById("api-pill");
      if (pill) {
        pill.className = "badge badge-rose";
        pill.textContent = "Server Offline";
      }
    });

    root.querySelectorAll("[data-auth-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        tab = btn.getAttribute("data-auth-tab");
        draw();
      });
    });

    if (isPin) {
      const pinInp = document.getElementById("auth-pin");
      pinInp?.focus();
      pinInp?.addEventListener("input", () => {
        pinVal = pinInp.value.replace(/\D/g, "").slice(0, 8);
        pinInp.value = pinVal;
      });

      root.querySelectorAll("[data-pin-key]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const k = btn.getAttribute("data-pin-key");
          if (k === "C") {
            pinVal = "";
          } else if (k === "⌫") {
            pinVal = pinVal.slice(0, -1);
          } else if (pinVal.length < 8) {
            pinVal += k;
          }
          if (pinInp) {
            pinInp.value = pinVal;
            pinInp.focus();
          }
        });
      });

      document.getElementById("pin-form")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const btn = document.getElementById("auth-submit");
        if (pinVal.length < 4 || pinVal.length > 8) {
          showToast("Masukkan 4–8 digit angka PIN.", "warning");
          return;
        }
        const remember = document.getElementById("auth-remember")?.checked || false;
        btn.disabled = true;
        try {
          const res = await apiFetch("/api/auth/login-pin", {
            method: "POST",
            body: JSON.stringify({ pin: pinVal, remember }),
          });
          showToast(`Selamat datang, ${res.user.nama}!`, "success");
          await onSuccess(res.user);
        } catch (err) {
          showToast(err.message || "PIN salah.", "error");
          pinVal = "";
          if (pinInp) pinInp.value = "";
          btn.disabled = false;
        }
      });
    } else {
      document.getElementById("auth-email")?.focus();
      document.getElementById("toggle-pass")?.addEventListener("click", () => {
        showPass = !showPass;
        const inp = document.getElementById("auth-pass");
        if (inp) inp.type = showPass ? "text" : "password";
      });

      document.getElementById("auth-form")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const btn = document.getElementById("auth-submit");
        const email = document.getElementById("auth-email").value.trim();
        const password = document.getElementById("auth-pass").value;
        const remember = document.getElementById("auth-remember")?.checked || false;

        btn.disabled = true;
        try {
          const res = await apiFetch("/api/auth/login", {
            method: "POST",
            body: JSON.stringify({ email, password, remember }),
          });
          showToast(`Selamat datang, ${res.user.nama}!`, "success");
          await onSuccess(res.user);
        } catch (err) {
          showToast(err.message || "Gagal masuk aplikasi.", "error");
          btn.disabled = false;
        }
      });
    }
  };

  draw();
}
