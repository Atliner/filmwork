'use strict';
const path = require('path');
const fs = require('fs/promises');

// Passenger/cPanel observes the file on the next request. A different process
// supervisor, or a second separately launched app, is not controlled by it.
async function requestPassengerRestart(backendDir) {
  const restartDir = path.join(backendDir, 'tmp');
  await fs.mkdir(restartDir, { recursive: true });
  const marker = path.join(restartDir, 'restart.txt');
  await fs.writeFile(marker, `${Date.now()}\n`);
  return marker;
}

/**
 * Ask Passenger to recycle the app *after* the current response has been sent.
 *
 * Writing `tmp/restart.txt` while a request is still open makes Passenger pass
 * the answer through its own restart path, so the browser receives a platform
 * 502 with no JSON body — the deploy then looks broken even though every file
 * was written. The marker is therefore deferred to the response's `finish`
 * event (or `close`, when the client disconnects first), and only one timer is
 * scheduled per process so a burst of deploys cannot thrash the app.
 *
 * Returns `true` when a restart was scheduled, `false` when one was already
 * pending. It never throws: a restart is a convenience, not a deploy result.
 */
let restartPending = false;

function deployRestartAfterResponse(res, backendDir, { delayMs = 400 } = {}) {
  if (typeof res?.once !== 'function') return false;
  // One restart per process is enough: Passenger re-reads the marker on the next
  // request, so a burst of deploys must not queue several restarts.
  if (restartPending) return false;
  restartPending = true;

  const schedule = () => {
    const timer = setTimeout(async () => {
      try {
        await requestPassengerRestart(backendDir);
      } catch {
        // A restart is a convenience, never a deploy result.
      } finally {
        // Let a much later deploy request another restart if this one never
        // took effect (for example, the app is not running under Passenger).
        restartPending = false;
      }
    }, Math.max(0, delayMs));
    // Never hold the process (or a test runner) open just to touch a marker.
    if (typeof timer.unref === 'function') timer.unref();
  };
  const onDone = () => {
    res.removeListener('finish', onDone);
    res.removeListener('close', onDone);
    schedule();
  };
  res.once('finish', onDone);
  res.once('close', onDone);
  return true;
}

module.exports = { requestPassengerRestart, deployRestartAfterResponse };
