import React, { useState } from "react";
import { Lock, Unlock, ShieldAlert, LifeBuoy } from "lucide-react";
import { Settings } from "../types";
import { getTranslation } from "../utils/i18n";
import { PasswordField } from "./common/PasswordField";
import { PasswordStrength, usePasswordCheck } from "./common/PasswordStrength";
import { focusOnMount } from "../lib/focusOnMount";

interface LockScreenProps {
  settings: Settings | null;
  onUnlockSuccess: () => void;
}

export const LockScreen: React.FC<LockScreenProps> = ({ settings, onUnlockSuccess }) => {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  // Forgot-password flow: recovery code + new password.
  const [recovering, setRecovering] = useState(false);
  const [code, setCode] = useState("");
  const [newPw, setNewPw] = useState("");
  const [newPw2, setNewPw2] = useState("");

  const t = (key: Parameters<typeof getTranslation>[1]) => getTranslation(settings, key);

  const handleUnlock = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!password) return;

    setLoading(true);
    setError("");

    try {
      const res = await fetch("/api/vault/unlock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });

      const data = await res.json();
      if (res.ok) {
        onUnlockSuccess();
      } else {
        setError(data.error || t("sec_error_incorrect"));
      }
    } catch (err: any) {
      setError(err.message || t("connection_failed"));
    } finally {
      setLoading(false);
    }
  };

  const newCheck = usePasswordCheck(newPw);

  const handleRecover = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!newCheck?.ok) return setError(newCheck?.problem === "too_short" || !newCheck ? t("pw_too_short") : newCheck.problem === "common" ? t("pw_problem_common") : t("pw_problem_weak"));
    if (newPw !== newPw2) return setError(t("pw_mismatch"));
    setLoading(true);
    try {
      const res = await fetch("/api/vault/recover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recovery_code: code, new_password: newPw }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setCode("");
        setNewPw("");
        setNewPw2("");
        onUnlockSuccess();
      } else {
        setError(data.error || t("failed_generic"));
      }
    } catch (err: any) {
      setError(err.message || t("connection_failed"));
    } finally {
      setLoading(false);
    }
  };

  const fieldStyle = {
    background: "var(--bg-input)",
    border: "1px solid var(--border-input)",
    color: "var(--text)",
    fontFamily: "var(--font-mono)",
  } as const;

  return (
    <div
      className="fixed inset-0 flex items-center justify-center p-4 z-50 select-none"
      style={{ background: "var(--bg-base)" }}
    >
      <div className="absolute inset-0" style={{ background: "var(--gradient-radial)" }} />
      
      <div
        className="w-full max-w-md p-8 relative z-10 flex flex-col items-center"
        style={{
          background: "var(--bg-surface)",
          border: "1px solid var(--border)",
          borderRadius: "var(--radius-lg)",
          backdropFilter: "blur(10px)",
          boxShadow: "0 0 40px rgba(0,0,0,0.3)",
        }}
      >
        <div className="flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-mono mb-4" style={{ background: "var(--accent-bg)", color: "var(--accent-bright)", border: "1px solid var(--border-glow)" }}>
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
          <span>AES-256 GCM ENCRYPTED</span>
        </div>

        <div
          className="w-16 h-16 rounded-2xl flex items-center justify-center mb-4"
          style={{ background: "var(--accent-bg)", border: "1px solid var(--border-glow)", color: "var(--accent-bright)", boxShadow: "0 0 24px var(--accent-glow)" }}
        >
          <Lock className="w-8 h-8" />
        </div>

        <h2 className="text-xl font-bold tracking-tight mb-2 text-center" style={{ color: "var(--text)" }}>
          {t("sec_locked_title")}
        </h2>
        <p className="text-sm text-center mb-6 max-w-xs leading-relaxed" style={{ color: "var(--text-dim)" }}>
          {t("sec_locked_subtitle")}
        </p>

        {recovering ? (
          <form onSubmit={handleRecover} className="w-full space-y-3" aria-labelledby="recover-title">
            <h3 id="recover-title" className="text-sm font-semibold flex items-center gap-1.5" style={{ color: "var(--text)" }}>
              <LifeBuoy className="w-4 h-4" /> {t("rk_recover_title")}
            </h3>
            <label className="block text-xs font-semibold uppercase tracking-wider" style={{ color: "var(--text-dim)" }}>
              {t("rk_code_label")}
              <textarea
                value={code}
                onChange={(e) => setCode(e.target.value)}
                rows={3}
                ref={focusOnMount}
                spellCheck={false}
                disabled={loading}
                className="mt-2 w-full rounded-xl px-4 py-3 text-sm focus:outline-none normal-case tracking-normal font-normal"
                style={fieldStyle}
              />
            </label>
            <PasswordField showLabel={t("pw_show")} hideLabel={t("pw_hide")} autoComplete="new-password" value={newPw} onChange={(e) => setNewPw(e.target.value)} placeholder={t("pw_new")} aria-label={t("pw_new")} disabled={loading} className="w-full rounded-xl px-4 py-3 text-sm focus:outline-none" style={fieldStyle} />
            <PasswordStrength check={newCheck} t={t} />
            <PasswordField showLabel={t("pw_show")} hideLabel={t("pw_hide")} autoComplete="new-password" value={newPw2} onChange={(e) => setNewPw2(e.target.value)} placeholder={t("pw_confirm")} aria-label={t("pw_confirm")} disabled={loading} className="w-full rounded-xl px-4 py-3 text-sm focus:outline-none" style={fieldStyle} />
            {error && (
              <div role="alert" className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs" style={{ color: "var(--danger)", background: "var(--danger-bg)", border: "1px solid rgba(248, 113, 113, 0.2)" }}>
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}
            <button
              type="submit"
              disabled={loading || !code || !newPw || !newPw2}
              className="w-full disabled:opacity-40 font-semibold text-sm py-3 rounded-xl flex items-center justify-center gap-2 cursor-pointer text-white"
              style={{ background: "linear-gradient(135deg, var(--accent), #1d4ed8)" }}
            >
              {loading ? <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" /> : t("rk_recover_btn")}
            </button>
            <button type="button" onClick={() => { setRecovering(false); setError(""); }} className="w-full text-xs underline" style={{ color: "var(--text-dim)" }}>
              {t("rk_back")}
            </button>
          </form>
        ) : (
        <form onSubmit={handleUnlock} className="w-full space-y-4">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider mb-2" style={{ color: "var(--text-dim)" }}>
              {t("sec_password_label")}
            </label>
            <PasswordField
              showLabel={t("pw_show")}
              hideLabel={t("pw_hide")}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={t("sec_password_placeholder")}
              aria-label={t("sec_password_label")}
              disabled={loading}
              autoFocus
              className="w-full rounded-xl px-4 py-3 text-sm transition-all focus:outline-none"
              style={{
                background: "var(--bg-input)",
                border: "1px solid var(--border-input)",
                color: "var(--text)",
                fontFamily: "var(--font-mono)",
              }}
              onFocus={(e) => {
                e.currentTarget.style.borderColor = "var(--border-glow)";
                e.currentTarget.style.boxShadow = "0 0 0 3px rgba(37, 99, 235, 0.15)";
              }}
              onBlur={(e) => {
                e.currentTarget.style.borderColor = "var(--border-input)";
                e.currentTarget.style.boxShadow = "none";
              }}
            />
          </div>

          {error && (
            <div
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs"
              style={{ color: "var(--danger)", background: "var(--danger-bg)", border: "1px solid rgba(248, 113, 113, 0.2)" }}
            >
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={loading || !password}
            className="w-full disabled:opacity-40 font-semibold text-sm py-3 rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer text-white"
            style={{ background: "linear-gradient(135deg, var(--accent), #1d4ed8)", boxShadow: "0 0 20px var(--accent-glow)" }}
          >
            {loading ? (
              <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
            ) : (
              <>
                <Unlock className="w-4 h-4" />
                <span>{t("sec_unlock_btn")}</span>
              </>
            )}
          </button>
          <button type="button" onClick={() => { setRecovering(true); setError(""); }} className="w-full text-xs underline" style={{ color: "var(--text-dim)" }}>
            {t("rk_forgot")}
          </button>
        </form>
        )}
      </div>
    </div>
  );
};
