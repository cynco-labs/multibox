import { API_KEY_BACKENDS, SANDBOX_BACKENDS } from "@kael/shared/sandbox-backends";
import { v } from "convex/values";

export const sandboxBackendValidator = v.union(...SANDBOX_BACKENDS.map((backend) => v.literal(backend)));

export const apiKeyBackendValidator = v.union(...API_KEY_BACKENDS.map((backend) => v.literal(backend)));
