// Login Page — Clean Livin' Mobile Theme, Auto-PIN Login, & Fingerprint Biometric Auth

import { apiFetch, escapeHtml, icons, showToast } from "../api.js";

const BIO_TOKEN_KEY = "absen_web_bio_token";
const BIO_CRED_KEY = "absen_web_bio_cred_id";
const BIO_USER_KEY = "absen_web_bio_user";

function getAndroidBridge() {
  return typeof window !== "undefined" && window.AbsenAndroid ? window.AbsenAndroid : null;
}

function bytesToB64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64ToBytes(str) {
  const pad = "=".repeat((4 - (str.length % 4)) % 4);
  const bin = atob((str + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

async function isWebAuthnBiometricSupported() {
  try {
    return Boolean(
      window.isSecureContext &&
      window.PublicKeyCredential &&
      typeof window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === "function" &&
      await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()
    );
  } catch {
    return false;
  }
}

async function enrollDeviceBiometric(bioToken, user) {
  if (!bioToken) return;
  const bridge = getAndroidBridge();
  if (bridge && typeof bridge.saveBiometricToken === "function") {
    try {
      const avail = typeof bridge.isBiometricAvailable === "function" ? bridge.isBiometricAvailable() : true;
      if (avail) {
        bridge.saveBiometricToken(bioToken, String(user?.nama || ""));
      }
    } catch {
      // ignore bridge errors
    }
    return;
  }

  // Web browser fallback on HTTPS devices with built-in platform authenticator
  if (await isWebAuthnBiometricSupported()) {
    try {
      localStorage.setItem(BIO_TOKEN_KEY, bioToken);
      localStorage.setItem(BIO_USER_KEY, String(user?.nama || ""));
    } catch {
      // ignore storage errors
    }
  }
}

function hasEnrolledBiometric() {
  const bridge = getAndroidBridge();
  if (bridge && typeof bridge.hasBiometricCredential === "function") {
    try {
      return Boolean(bridge.hasBiometricCredential());
    } catch {
      return false;
    }
  }
  try {
    return Boolean(localStorage.getItem(BIO_TOKEN_KEY));
  } catch {
    return false;
  }
}

export async function renderLogin(root, onSuccess) {
  let tab = "pin"; // "pin" | "email"
  let pinVal = "";
  let showPass = false;
  let isSubmitting = false;
  let appVersion = "";
  let serverOnline = null; // null | true | false
  let pinProbeTimer = null;
  let pinProbeSeq = 0;

  const bridge = getAndroidBridge();
  const apkVersion = bridge && typeof bridge.getAppVersion === "function"
    ? String(bridge.getAppVersion() || "").trim()
    : "";

  const updateVersionFooter = () => {
    const el = document.getElementById("login-version-footer");
    if (!el) return;
    if (appVersion && apkVersion && apkVersion !== appVersion) {
      el.textContent = `Versi ${appVersion} · APK v${apkVersion}`;
    } else if (appVersion) {
      el.textContent = `Versi ${appVersion}`;
    } else if (apkVersion) {
      el.textContent = `Versi ${apkVersion}`;
    } else {
      el.textContent = "AbsenApp";
    }
  };

  const updateStatusChip = () => {
    const chip = document.getElementById("api-pill");
    if (!chip) return;
    if (serverOnline === true) {
      chip.className = "auth-status-chip";
      chip.innerHTML = `<span class="auth-status-dot"></span><span>Online</span>`;
    } else if (serverOnline === false) {
      chip.className = "auth-status-chip offline";
      chip.innerHTML = `<span class="auth-status-dot"></span><span>Offline</span>`;
    }
  };

  const refreshPinDots = (focused = null, shake = false) => {
    const box = document.getElementById("pin-dots-box");
    if (!box) return;
    const dotCount = Math.max(6, Math.min(8, pinVal.length));
    box.innerHTML = Array.from({ length: dotCount }, (_, i) =>
      `<span class="livin-pin-dot ${i < pinVal.length ? "filled" : ""}"></span>`
    ).join("");
    if (focused === true) box.classList.add("focused");
    if (focused === false) box.classList.remove("focused");
    if (shake) {
      box.classList.remove("shake");
      void box.offsetWidth;
      box.classList.add("shake");
    }
  };

  const completeLogin = async (res) => {
    if (res.biometric_token) {
      await enrollDeviceBiometric(res.biometric_token, res.user);
    }
    showToast(`Selamat datang, ${res.user.nama}!`, "success");
    await onSuccess(res.user);
  };

  const submitPinLogin = async ({ silent = false } = {}) => {
    if (isSubmitting) return;
    const candidate = pinVal;
    if (candidate.length < 4 || candidate.length > 8) {
      if (!silent) {
        refreshPinDots(null, true);
        showToast("Masukkan 4–8 digit PIN.", "warning");
      }
      return;
    }

    const mySeq = ++pinProbeSeq;
    const remember = document.getElementById("auth-remember")?.checked ?? true;
    const submitBtn = document.getElementById("auth-submit");
    const hintEl = document.getElementById("pin-auto-hint");

    if (!silent) {
      isSubmitting = true;
      if (submitBtn) submitBtn.disabled = true;
    } else if (hintEl) {
      hintEl.textContent = "Memverifikasi PIN...";
    }

    try {
      const res = await apiFetch("/api/auth/login-pin", {
        method: "POST",
        body: JSON.stringify({ pin: candidate, remember, enroll_biometric: true }),
      });
      if (mySeq !== pinProbeSeq && silent) return;
      isSubmitting = true;
      if (submitBtn) submitBtn.disabled = true;
      if (hintEl) hintEl.textContent = "";
      await completeLogin(res);
    } catch (err) {
      if (mySeq !== pinProbeSeq) return;
      if (hintEl) hintEl.textContent = "";

      const reachedMax = candidate.length >= 8;
      if (!silent || reachedMax) {
        showToast(err.message || "PIN salah.", "error");
        pinVal = "";
        const pinInp = document.getElementById("auth-pin");
        if (pinInp) pinInp.value = "";
        refreshPinDots(true, true);
      }
      isSubmitting = false;
      if (submitBtn) submitBtn.disabled = false;
    }
  };

  const performBiometricTokenLogin = async (bioToken) => {
    if (!bioToken || isSubmitting) return;
    isSubmitting = true;
    const submitBtn = document.getElementById("auth-submit");
    const bioBtn = document.getElementById("btn-biometric");
    if (submitBtn) submitBtn.disabled = true;
    if (bioBtn) bioBtn.disabled = true;

    try {
      const remember = document.getElementById("auth-remember")?.checked ?? true;
      const res = await apiFetch("/api/auth/biometric-login", {
        method: "POST",
        body: JSON.stringify({ biometric_token: bioToken, remember }),
      });
      await completeLogin(res);
    } catch (err) {
      showToast(err.message || "Login sidik jari gagal. Silakan gunakan PIN atau Email.", "error");
      if (bridge && typeof bridge.clearBiometricToken === "function") {
        try { bridge.clearBiometricToken(); } catch { /* ignore */ }
      }
      try { localStorage.removeItem(BIO_TOKEN_KEY); } catch { /* ignore */ }
      isSubmitting = false;
      if (submitBtn) submitBtn.disabled = false;
      if (bioBtn) {
        bioBtn.disabled = false;
        bioBtn.classList.remove("ready");
      }
    }
  };

  const triggerBiometricLogin = async () => {
    if (isSubmitting) return;

    // 1. Native Android APK BiometricPrompt flow
    if (bridge && typeof bridge.authenticateBiometric === "function") {
      const available = typeof bridge.isBiometricAvailable === "function" ? bridge.isBiometricAvailable() : false;
      if (!available) {
        showToast("Perangkat belum mengaktifkan sidik jari / biometrik.", "warning");
        return;
      }
      const enrolled = typeof bridge.hasBiometricCredential === "function" ? bridge.hasBiometricCredential() : false;
      if (!enrolled) {
        showToast("Login sekali dengan PIN atau Email untuk mengaktifkan Sidik Jari.", "info");
        return;
      }

      window.__onAbsenBiometricSuccess = (token) => {
        delete window.__onAbsenBiometricSuccess;
        delete window.__onAbsenBiometricError;
        performBiometricTokenLogin(String(token || ""));
      };
      window.__onAbsenBiometricError = (msg) => {
        delete window.__onAbsenBiometricSuccess;
        delete window.__onAbsenBiometricError;
        if (msg) showToast(String(msg), "warning");
      };
      bridge.authenticateBiometric();
      return;
    }

    // 2. HTTPS Web Browser Biometric (WebAuthn platform authenticator)
    const webSupported = await isWebAuthnBiometricSupported();
    if (!webSupported) {
      showToast("Sidik jari tersedia di APK Android atau browser HP melalui HTTPS.", "info");
      return;
    }

    const storedToken = localStorage.getItem(BIO_TOKEN_KEY);
    if (!storedToken) {
      showToast("Login sekali dengan PIN atau Email untuk mengaktifkan Sidik Jari.", "info");
      return;
    }

    try {
      let credId = localStorage.getItem(BIO_CRED_KEY);
      if (!credId) {
        const challenge = crypto.getRandomValues(new Uint8Array(32));
        const userId = crypto.getRandomValues(new Uint8Array(16));
        const created = await navigator.credentials.create({
          publicKey: {
            challenge,
            rp: { name: "AbsenApp", id: window.location.hostname },
            user: {
              id: userId,
              name: localStorage.getItem(BIO_USER_KEY) || "absen-user",
              displayName: localStorage.getItem(BIO_USER_KEY) || "Pengguna AbsenApp",
            },
            pubKeyCredParams: [
              { type: "public-key", alg: -7 },
              { type: "public-key", alg: -257 },
            ],
            authenticatorSelection: {
              authenticatorAttachment: "platform",
              userVerification: "required",
            },
            timeout: 60000,
          },
        });
        if (!created) return;
        credId = bytesToB64(created.rawId);
        localStorage.setItem(BIO_CRED_KEY, credId);
      } else {
        const challenge = crypto.getRandomValues(new Uint8Array(32));
        const assertion = await navigator.credentials.get({
          publicKey: {
            challenge,
            rpId: window.location.hostname,
            allowCredentials: [{ type: "public-key", id: b64ToBytes(credId) }],
            userVerification: "required",
            timeout: 60000,
          },
        });
        if (!assertion) return;
      }
      await performBiometricTokenLogin(storedToken);
    } catch (err) {
      if (err?.name !== "AbortError" && err?.name !== "NotAllowedError") {
        showToast("Verifikasi sidik jari dibatalkan atau gagal.", "warning");
      }
    }
  };

  const draw = () => {
    const isPin = tab === "pin";
    const bioReady = hasEnrolledBiometric();

    root.innerHTML = `
      <div class="auth-page">
        <div class="auth-shell">
          <div class="auth-hero">
            <div class="auth-hero-brand">
              <span class="auth-hero-logo">${icons.check}</span>
              <div>
                <div class="auth-hero-title">AbsenApp</div>
                <div class="auth-hero-sub">Absensi &amp; Penggajian</div>
              </div>
            </div>
            <span class="auth-status-chip" id="api-pill">
              <span class="auth-status-dot"></span>
              <span>Online</span>
            </span>
          </div>

          <div class="auth-card">
            <div class="livin-tabs" role="tablist">
              <button type="button" class="livin-tab-btn ${isPin ? "active" : ""}" data-auth-tab="pin" role="tab" aria-selected="${isPin}">
                ${icons.key} PIN
              </button>
              <button type="button" class="livin-tab-btn ${!isPin ? "active" : ""}" data-auth-tab="email" role="tab" aria-selected="${!isPin}">
                Email
              </button>
            </div>

            ${isPin ? `
              <form id="pin-form" class="stack" style="gap:14px">
                <div class="livin-pin-wrap">
                  <label class="livin-pin-label" for="auth-pin">Masukkan PIN Anda</label>
                  <div style="position:relative;width:100%">
                    <div class="livin-pin-dots" id="pin-dots-box"></div>
                    <input
                      type="password"
                      class="livin-pin-hidden"
                      id="auth-pin"
                      inputmode="numeric"
                      pattern="[0-9]*"
                      maxlength="8"
                      value="${escapeHtml(pinVal)}"
                      autocomplete="one-time-code"
                      aria-label="PIN"
                    />
                  </div>
                  <div class="livin-pin-hint" id="pin-auto-hint"></div>
                </div>

                <label class="livin-remember">
                  <input type="checkbox" id="auth-remember" checked />
                  <span>Tetap masuk di perangkat ini</span>
                </label>

                <div class="livin-action-row">
                  <button type="submit" class="livin-login-btn" id="auth-submit">
                    Login
                  </button>
                  <button
                    type="button"
                    class="livin-bio-btn ${bioReady ? "ready" : ""}"
                    id="btn-biometric"
                    title="Login dengan Sidik Jari"
                    aria-label="Login dengan Sidik Jari"
                  >
                    ${icons.fingerprint}
                  </button>
                </div>
              </form>
            ` : `
              <form id="auth-form" class="stack" style="gap:14px">
                <div class="livin-field">
                  <label class="livin-field-label" for="auth-email">Email</label>
                  <input type="email" class="livin-input" id="auth-email" required placeholder="nama@email.com" autocomplete="email" />
                </div>

                <div class="livin-field">
                  <label class="livin-field-label" for="auth-pass">Password</label>
                  <div style="position:relative;display:flex;align-items:center">
                    <input type="${showPass ? "text" : "password"}" class="livin-input" id="auth-pass" required minlength="5" placeholder="••••••••" style="padding-right:44px" autocomplete="current-password" />
                    <button type="button" id="toggle-pass" class="icon-btn" style="position:absolute;right:6px;border:0;background:transparent;color:var(--livin-muted)" title="Tampilkan Password">${icons.eye}</button>
                  </div>
                </div>

                <label class="livin-remember">
                  <input type="checkbox" id="auth-remember" checked />
                  <span>Tetap masuk di perangkat ini</span>
                </label>

                <div class="livin-action-row">
                  <button type="submit" class="livin-login-btn" id="auth-submit">
                    Login
                  </button>
                  <button
                    type="button"
                    class="livin-bio-btn ${bioReady ? "ready" : ""}"
                    id="btn-biometric"
                    title="Login dengan Sidik Jari"
                    aria-label="Login dengan Sidik Jari"
                  >
                    ${icons.fingerprint}
                  </button>
                </div>
              </form>
            `}
          </div>

          <div class="auth-version-footer" id="login-version-footer"></div>
        </div>
      </div>
    `;

    updateStatusChip();
    updateVersionFooter();

    root.querySelectorAll("[data-auth-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (pinProbeTimer) clearTimeout(pinProbeTimer);
        tab = btn.getAttribute("data-auth-tab");
        draw();
      });
    });

    document.getElementById("btn-biometric")?.addEventListener("click", triggerBiometricLogin);

    if (isPin) {
      const pinInp = document.getElementById("auth-pin");
      const dotsBox = document.getElementById("pin-dots-box");
      refreshPinDots(true, false);
      pinInp?.focus();

      dotsBox?.addEventListener("click", () => pinInp?.focus());
      pinInp?.addEventListener("focus", () => refreshPinDots(true, false));
      pinInp?.addEventListener("blur", () => refreshPinDots(false, false));

      pinInp?.addEventListener("input", () => {
        pinVal = pinInp.value.replace(/\D/g, "").slice(0, 8);
        pinInp.value = pinVal;
        refreshPinDots(true, false);

        if (pinProbeTimer) clearTimeout(pinProbeTimer);
        const hintEl = document.getElementById("pin-auto-hint");
        if (hintEl) hintEl.textContent = "";

        if (pinVal.length >= 4 && !isSubmitting) {
          const delay = pinVal.length >= 6 ? 120 : 280;
          pinProbeTimer = setTimeout(() => {
            submitPinLogin({ silent: true });
          }, delay);
        }
      });

      document.getElementById("pin-form")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (pinProbeTimer) clearTimeout(pinProbeTimer);
        await submitPinLogin({ silent: false });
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
        if (isSubmitting) return;
        const btn = document.getElementById("auth-submit");
        const email = document.getElementById("auth-email").value.trim();
        const password = document.getElementById("auth-pass").value;
        const remember = document.getElementById("auth-remember")?.checked ?? true;

        isSubmitting = true;
        if (btn) btn.disabled = true;
        try {
          const res = await apiFetch("/api/auth/login", {
            method: "POST",
            body: JSON.stringify({ email, password, remember, enroll_biometric: true }),
          });
          await completeLogin(res);
        } catch (err) {
          showToast(err.message || "Email atau password salah.", "error");
          isSubmitting = false;
          if (btn) btn.disabled = false;
        }
      });
    }
  };

  draw();

  apiFetch("/api/health").then((health) => {
    serverOnline = true;
    if (health && health.version) {
      appVersion = String(health.version).trim();
    }
    updateStatusChip();
    updateVersionFooter();
  }).catch(() => {
    serverOnline = false;
    updateStatusChip();
    updateVersionFooter();
  });
}
