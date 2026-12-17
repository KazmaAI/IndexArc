import type { Dispatch, RefObject, SetStateAction } from "react";
import { Shield, Lock, LockOpen, Eye, EyeOff } from "lucide-react";
import * as Dialog from "@radix-ui/react-dialog";
import type { TranslationDict } from "../../utils/i18n";

export interface ProtectModalProps {
  protectConfirmInput: string;
  protectError: string;
  protectInputRef: RefObject<HTMLInputElement | null>;
  protectModal: { mode: "on" | "off"; tabId: string; } | null;
  protectShowInput: boolean;
  setProtectConfirmInput: Dispatch<SetStateAction<string>>;
  setProtectError: Dispatch<SetStateAction<string>>;
  setProtectModal: Dispatch<SetStateAction<{ mode: "on" | "off"; tabId: string; } | null>>;
  setProtectShowInput: Dispatch<SetStateAction<boolean>>;
  submitProtect: () => Promise<void>;
  t: (key: keyof TranslationDict) => string;
}

export function ProtectModal({ protectConfirmInput, protectError, protectInputRef, protectModal, protectShowInput, setProtectConfirmInput, setProtectError, setProtectModal, setProtectShowInput, submitProtect, t }: ProtectModalProps) {
  const close = () => { setProtectModal(null); setProtectError(""); };
  return (
    <Dialog.Root open={!!protectModal} onOpenChange={(open) => { if (!open) close(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="lab-overlay" />
        <Dialog.Content
          className="lab-dialog p-5 space-y-3"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          {protectModal?.mode === "on" ? (
            <>
              <Dialog.Title className="text-sm font-bold flex items-center gap-2" style={{ color: "var(--text)" }}>
                <Shield className="w-4 h-4" strokeWidth={1.75} /> {t("protect_confirm_title")}
              </Dialog.Title>
              <Dialog.Description className="text-xs leading-relaxed" style={{ color: "var(--text-dim)" }}>
                {t("protect_confirm_msg")}
              </Dialog.Description>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={close}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium"
                  style={{ background: "var(--bg-input)", border: "1px solid var(--border-input)", color: "var(--text)" }}
                >
                  {t("identify_cancel_btn") || "Cancel"}
                </button>
                <button
                  type="button"
                  onClick={submitProtect}
                  className="px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5"
                  style={{ background: "rgba(248,113,113,0.15)", border: "1px solid rgba(248,113,113,0.4)", color: "#f87171" }}
                >
                  <Lock className="w-3.5 h-3.5" strokeWidth={1.75} /> {t("protect_enable")}
                </button>
              </div>
            </>
          ) : protectModal ? (
            <>
              <Dialog.Title className="text-sm font-bold flex items-center gap-2" style={{ color: "var(--text)" }}>
                <LockOpen className="w-4 h-4" strokeWidth={1.75} /> {t("protect_remove_title")}
              </Dialog.Title>
              <Dialog.Description className="text-xs leading-relaxed" style={{ color: "var(--text-dim)" }}>
                {t("protect_remove_msg")}
              </Dialog.Description>
              <div className="flex items-center gap-2">
                <input
                  ref={protectInputRef}
                  type={protectShowInput ? "text" : "password"}
                  value={protectConfirmInput}
                  onChange={(e) => { setProtectConfirmInput(e.target.value); setProtectError(""); }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void submitProtect();
                  }}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="UNPROTECT"
                  aria-label={t("protect_remove_title")}
                  className="flex-1 rounded-lg px-3 py-2 text-sm outline-none"
                  style={{
                    background: "var(--bg-input)",
                    border: "1px solid var(--border-glow)",
                    color: "var(--text)",
                    fontFamily: "var(--font-mono)",
                    cursor: "text",
                    caretColor: "var(--accent-bright)",
                  }}
                />
                <button
                  type="button"
                  onClick={() => setProtectShowInput((v) => !v)}
                  className="px-2 py-2 rounded-lg text-xs"
                  title={protectShowInput ? t("hide") : t("protect_show")}
                  aria-label={protectShowInput ? t("hide") : t("protect_show")}
                  style={{ background: "var(--bg-input)", border: "1px solid var(--border-input)", color: "var(--text-muted)" }}
                >
                  {protectShowInput ? <EyeOff className="w-3.5 h-3.5" strokeWidth={1.75} /> : <Eye className="w-3.5 h-3.5" strokeWidth={1.75} />}
                </button>
              </div>
              {protectError && (
                <p className="text-xs" style={{ color: "#f87171" }}>{protectError}</p>
              )}
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={close}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium"
                  style={{ background: "var(--bg-input)", border: "1px solid var(--border-input)", color: "var(--text)" }}
                >
                  {t("identify_cancel_btn") || "Cancel"}
                </button>
                <button
                  type="button"
                  onClick={submitProtect}
                  disabled={!protectConfirmInput.trim()}
                  className="px-3 py-1.5 rounded-lg text-xs font-bold disabled:opacity-50"
                  style={{ background: "var(--accent-bg)", border: "1px solid var(--border-glow)", color: "var(--accent-bright)" }}
                >
                  {t("protect_remove_btn")}
                </button>
              </div>
            </>
          ) : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
