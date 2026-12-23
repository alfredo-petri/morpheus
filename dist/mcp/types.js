export class DesignToolRegistrationError extends Error {
    name = "DesignToolRegistrationError";
    code = "editor.config-invalid";
    reason = { reason: "missing-discovery-filter" };
    constructor() {
        super("registerToolDiscoveryFilter is required when hideDisabled is true");
    }
}
