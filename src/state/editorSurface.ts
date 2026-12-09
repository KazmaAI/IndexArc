import { create } from "zustand";
import type { EditorPanelProps } from "../components/scratchpad/EditorPanel";

type Keys = keyof EditorPanelProps;

export type DocumentSurfaceData = Pick<EditorPanelProps,
  | "active" | "activeCharCount" | "activeId" | "activeReadingTime" | "activeWordCount"
  | "bidiMode" | "detectedDir" | "highlightColor" | "noteFontSize" | "onContextMenu" | "onKeyDown"
  | "scrollEditor" | "setContent" | "settings" | "shellRef" | "spellRects" | "statusMsg" | "t" | "tabs" | "tiptap"
>;

export type WorkspaceUiData = Pick<EditorPanelProps,
  | "appPicker" | "analyze" | "b" | "canScrollDown" | "canScrollUp" | "contextMenu" | "copied"
  | "enablePredictions" | "formatBar" | "ghostCompletion" | "handleAddToDictionary" | "handleApplySuggestion"
  | "handleCopy" | "handleIgnoreWord" | "handleOpenRevisions" | "handleProofread" | "handleRephrase"
  | "handleSaveNote" | "handleSaveSecret" | "handleSaveToApp" | "handleSmartSplitParagraphs" | "handleUndoRephrase"
  | "hasSecret" | "noteOverflows" | "onStatus" | "openCompare" | "openRescue" | "recordSnapshot" | "rephraseUndo"
  | "setContextMenu" | "setGhostCompletion" | "setSlashOpen" | "setStyle" | "slashOpen" | "style"
  | "togglePredictions" | "triggerAutocomplete"
> & { openNote?: (id: string) => void };

export type VaultTrustData = Pick<EditorPanelProps,
  | "activeIsPinned" | "activeIsProtected" | "setProtectConfirmInput" | "setProtectError" | "setProtectModal" | "togglePin"
>;

type Slice<T> = {
  data: T | null;
  publish: (data: T) => void;
  clear: () => void;
};

function slice<T>() {
  return create<Slice<T>>((set) => ({
    data: null,
    publish: (data) => set({ data }),
    clear: () => set({ data: null }),
  }));
}

export const useDocumentSurfaceStore = slice<DocumentSurfaceData>();
export const useWorkspaceUiStore = slice<WorkspaceUiData>();
export const useVaultTrustStore = slice<VaultTrustData>();

/** Compile-time check that the three slices cover every EditorPanel field. */
type Covered = keyof DocumentSurfaceData | keyof WorkspaceUiData | keyof VaultTrustData;
type Missing = Exclude<Keys, Covered>;
const _missing: Missing extends never ? true : Missing = true;
void _missing;
