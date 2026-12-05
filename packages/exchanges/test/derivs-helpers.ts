// SPDX-License-Identifier: AGPL-3.0-or-later

import { silentLogger } from '../src/transport.ts';
import { FakeRuntime, fakeHttp, fakeSockets } from './fakes.ts';

export { FakeRuntime, fakeHttp, fakeSockets };

/** Runtime, quiet logger and an unused socket factory for adapters under test. */
export function silent(runtime: FakeRuntime = new FakeRuntime()) {
  return { runtime, logger: silentLogger, socket: fakeSockets().factory };
}
