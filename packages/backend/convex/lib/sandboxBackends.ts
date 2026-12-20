import { API_KEY_BACKENDS, SANDBOX_BACKENDS } from "@multibox/shared/sandbox-backends";
import { v } from "convex/values";

const [boat, sail, boxcompute, bruny] = SANDBOX_BACKENDS;
export const sandboxBackendValidator = v.union(v.literal(boat), v.literal(sail), v.literal(boxcompute), v.literal(bruny));

const [sailKey, boxcomputeKey, brunyKey] = API_KEY_BACKENDS;
export const apiKeyBackendValidator = v.union(v.literal(sailKey), v.literal(boxcomputeKey), v.literal(brunyKey));
