// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from 'zod';

// No eval: zod would otherwise probe `new Function` to compile fast validators, which our
// Content-Security-Policy refuses (deploy/csp.mjs). Imported first by every entry.
z.config({ jitless: true });
