# MiliSync Build Manager channel

This is the dedicated build-recipe channel, not an application release branch. Keep main, develop and the exact application candidate commit unchanged.

The local Build Manager v1 fetches build-manager/plan.json from the resolved commit of this branch. It checks the pinned candidate version, complete Git tree, tracked file count, source blob pins, signing identity and worker SHA-256 before a build. The initial worker is bundled with the one-time local manager package. Future worker updates may specify worker.source = "channel", worker.path = "build-manager/workers/NAME.ps1" and the exact SHA-256 of that script. The worker must retain the manager job interface. The recipe and worker are pinned to the same channel commit. Explicit confirmation is required before executing the build.

The first recipe targets the 0.3.1 update trial. Native regression fixtures remain in the owner's local manager directory; never commit the private fixture files or signing secrets. A successful candidate is not authorization to publish or install it. The owner still needs to perform the real signed update test from 0.3.0.

Manager v1 provides immutable per-job recipe snapshots, reusable local build caches, local signing with opt-in Credential Manager, validation progress, retry, and final packaging recovery for a completed signed stage. Recovery requires an unchanged recipe/worker and original verified gate records and signed bytes. It is not a general compilation checkpoint resume. The initial GUI and combined worker need Windows acceptance testing. No application source or installed project is changed by this channel.
