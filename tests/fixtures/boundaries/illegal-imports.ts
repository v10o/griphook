// Deliberately illegal fixture. The boundary guard must reject this file.
// It is excluded from typecheck and lint, and only scanned by the CI self-test.
import type { Engine } from "../../../src/main/engine/engine";
import { createClient } from "@opencode/sdk";

export type IllegalFixture = [Engine, typeof createClient];
