import type { ComponentType, ReactNode } from "react";
import type { EditorSession, LeaveRequest, LeaveResult, PublishedSnapshot } from "../../editor/index.ts";
import type { EditorPreviewBinding, PreviewError } from "../../preview/index.ts";
import type { PreviewFrameOptions, PreviewHost, PreviewHostCallbacks } from "../../preview/client.ts";
export type { EditorPreviewBinding, PreviewFrameOptions, PreviewHostCallbacks, PreviewHost };
/** Typed slots the host may replace; native accessible primitives are used when absent. */
export interface EditorSlotOption {
    readonly value: string;
    readonly label: string;
    readonly disabled?: boolean;
    readonly reason?: string;
}
export interface EditorSlotProps {
    readonly label?: string;
    readonly description?: string;
    readonly disabled?: boolean;
    readonly value?: string;
    readonly options?: readonly EditorSlotOption[];
    readonly open?: boolean;
    readonly onValueChange?: (value: string) => void;
    readonly onAction?: () => void;
    readonly onOpenChange?: (open: boolean) => void;
    readonly children?: ReactNode;
}
export interface DesignEditorComponents {
    readonly button?: ComponentType<EditorSlotProps>;
    readonly dialog?: ComponentType<EditorSlotProps>;
    readonly radioGroup?: ComponentType<EditorSlotProps>;
    readonly select?: ComponentType<EditorSlotProps>;
}
export interface DesignEditorChromeApi {
    readonly requestLeave: (request: LeaveRequest) => Promise<LeaveResult>;
    /** Read-only published snapshot of the admin surface; never follows the draft. */
    readonly published: PublishedSnapshot | null;
}
export interface DesignEditorProps {
    readonly session: EditorSession;
    readonly preview: EditorPreviewBinding;
    readonly onWidthChange?: (width: number) => void;
    readonly chrome?: (api: DesignEditorChromeApi) => ReactNode;
    readonly components?: DesignEditorComponents;
}
/** Working getters required by `createPreviewHost`; `DesignEditor` reads them from its session. */
export interface PreviewWorkingGetters {
    readonly getWorkingConfig: () => unknown;
    readonly getWorkingLocale: () => string;
    readonly getWorkingTheme: () => "light" | "dark" | "system";
    readonly getWorkingMotion: () => "full" | "reduced";
}
export interface PreviewFrameProps {
    readonly options: PreviewFrameOptions;
    readonly working?: PreviewWorkingGetters;
    readonly onHost?: (host: PreviewHost | null) => void;
}
export interface PreviewErrorState {
    readonly error: PreviewError;
}
