export interface RangeControlProps {
    readonly label: string;
    readonly description?: string;
    readonly value: number;
    readonly min: number;
    readonly max: number;
    readonly step: number;
    readonly unit: string;
    readonly disabled?: boolean;
    readonly reason?: string;
    /** Changes when the owning session changes, resetting the range even with a command in flight. */
    readonly resetKey?: unknown;
    /** Resolves true when the command was accepted; a refused value snaps back to `value`. */
    readonly onCommit: (value: number) => Promise<boolean> | boolean;
}
/**
 * Range input with one command per gesture: intermediate `input` events only move the thumb;
 * the DOM `change` or `pointerup` that ends the gesture commits once, and each navigation key
 * commits once per key press. A refused command snaps the thumb back to the session value.
 */
export declare function RangeControl({ label, description, value, min, max, step, unit, disabled, reason, resetKey, onCommit }: RangeControlProps): import("react").JSX.Element;
